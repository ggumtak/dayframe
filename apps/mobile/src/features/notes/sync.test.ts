import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import {
  copyNote, dropCopy, editNote, newNote, NOTE_KEEP_MS, NOTE_LIMITS, noteKey, type NotePage, pickCopy, purgeNote, removeNote, restoreNote,
} from '../../../../../packages/shared/notes.ts';
import { recordKeys } from '../sync/records.ts';

import { notePage, notePrefix, noteValues, saveNote } from './state.ts';
import { account, device, type Device, type Exchange, owner, memoryDisks } from './testDevices.ts';

after(memoryDisks());
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const start = 1_800_000_000_000;
const first = newNote(id(1), id(100), start, { title: '제목', text: '처음' });
const key = noteKey(first.id);
const local = notePrefix(owner) + key;
const save = (d: Device, before: NotePage | undefined, next: NotePage) => d.accessNotes(owner, book => saveNote(book, before, next));
const get = async (d: Device, note = first.id) => notePage(await d.read(), note)!;

test('starting the app reads no note, and a device without notes pays nothing', async () => {
  const without = await device('control', { legacy: true });
  await without.sync(account().exchange);
  const d = await device('empty');
  assert.equal(d.notesSnapshot(owner), undefined);
  assert.equal(d.disk.scans.length, 0);
  await d.sync(account().exchange);
  assert.equal(d.notesSnapshot(owner)?.size, 0);
  assert.equal(d.disk.scans.length, without.disk.scans.length, 'shares the inventory of the first exchange');
  assert.ok(!recordKeys.includes(key));
});

test('a note edited while an exchange is on its way waits for its own turn; one left behind does not', async () => {
  const server = account();
  const d = await device('pace');
  await save(d, undefined, first);
  const typed = editNote(first, id(2), start + 5, { text: '처음부터 더' });
  const more = await d.exchangeRecords(owner, async (known, changes) => {
    const rows = await server.exchange(known, changes);
    await save(d, first, typed);
    return rows;
  });
  assert.equal(more, false, 'its edit has set the five second timer');
  assert.equal((await get(d)).text.value, '처음부터 더');
  await d.sync(server.exchange);
  assert.equal((server.rows.get(key)!.payload as unknown as NotePage).text.value, '처음부터 더');
  for (let n = 10; n < 40; n++) await save(d, undefined, newNote(id(n), id(200 + n), start, { text: '글 ' + n }));
  assert.equal(await d.exchangeRecords(owner, server.exchange), true, 'thirty notes do not fit in one request');
});

test('a copy that moves out joins a note already made from the same writing instead of being dropped', () => {
  const copies = Array.from({ length: NOTE_LIMITS.copies }, (_, n) => ({ op: id(300 + n), at: start + 50 + n, title: '', text: '다른 글 ' + n }));
  const mine = editNote(first, id(2), start + 5, { text: '이 기기의 긴 글' });
  const theirs = { ...editNote(first, id(3), start + 9, { text: '다른 기기의 글' }), copies };
  const there = newNote(id(2), id(2), start + 3, { text: '전에 나온 글' });
  const base = new Map([[key, { revision: 1, base: theirs }], [noteKey(there.id), { revision: 1, base: there }]]);
  const book = saveNote(base, first, mine);
  const words = noteValues(book).flatMap(page => [page.text.value, ...page.copies.map(c => c.text)]);
  for (const text of ['이 기기의 긴 글', '다른 기기의 글', '전에 나온 글', ...copies.map(c => c.text)]) assert.ok(words.includes(text), text);
});

test('two devices typing in the same note offline keep both writings and end up equal', async () => {
  const server = account();
  const a = await device('two-a'), b = await device('two-b');
  await save(a, undefined, first);
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  await save(a, first, editNote(first, id(2), start + 5, { text: '폰에서 쓴 글' }));
  await save(b, first, editNote(first, id(3), start + 9, { text: '태블릿에서 쓴 글' }));
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  await a.sync(server.exchange);
  const page = await get(a);
  assert.deepEqual(page, await get(b));
  assert.equal(page.text.value, '태블릿에서 쓴 글');
  assert.deepEqual(page.copies.map(c => c.text), ['폰에서 쓴 글']);
  let events = 0;
  const stop = a.onRecordChange(notePrefix(owner), () => { events++; });
  await a.sync(server.exchange);
  assert.equal(events, 0, 'an idle sync redraws nothing');
  stop();
});

test('typing on while the reply is lost, with the app killed in between, stays one writing', async () => {
  const server = account();
  let d = await device('lost');
  const sent = editNote(first, id(2), start + 5, { text: '가' });
  await save(d, undefined, sent);
  const more = editNote(sent, id(2), start + 6, { text: '가나' });
  await assert.rejects(d.sync(async (known, changes) => {
    await server.exchange(known, changes);
    await save(d, sent, more);
    throw Error('network');
  }));
  d = await device('lost');
  assert.equal((await get(d)).text.value, '가나');
  await d.sync(server.exchange);
  const page = server.rows.get(key)?.payload as NotePage;
  assert.equal(page.text.value, '가나');
  assert.deepEqual(page.copies, []);
});

test('switching accounts keeps unsent writing with its own account', async () => {
  const server = account();
  const d = await device('switch');
  await save(d, undefined, first);
  const late = d.accessNotes(owner, book => saveNote(book, first, editNote(first, id(2), start + 5, { text: '전환 직전' })));
  await late;
  await d.detachRecords(owner);
  await assert.rejects(d.accessNotes(owner), 'a late editor cannot write into the next account');
  await d.bindRecords('other', null);
  assert.equal((await d.accessNotes('other')).size, 0);
  await d.exchangeRecords('other', async (known, changes) => {
    assert.ok(!JSON.stringify([known, changes]).includes('전환 직전'));
    return [];
  });
  await d.detachRecords('other');
  await d.bindRecords(owner, null);
  await d.sync(server.exchange);
  assert.equal((server.rows.get(key)?.payload as NotePage).text.value, '전환 직전');
});

test('a full disk shows the failure, keeps the last durable note and lets the same text be saved again', async () => {
  const d = await device('full');
  await save(d, undefined, first);
  const next = editNote(first, id(2), start + 5, { text: '더 쓴 글' });
  for (const phase of ['before', 'after']) {
    d.disk.rows.set('fault', phase);
    await assert.rejects(save(d, first, next));
    assert.deepEqual(notePage(d.notesSnapshot(owner)!, first.id), first, 'nothing undurable is shown as saved');
    d.disk.rows.delete('fault');
    if (phase === 'after') assert.deepEqual(await get(d), next);
    await save(d, first, next);
    assert.deepEqual(await get(d), next);
    assert.deepEqual((await get(d)).copies, []);
    if (phase === 'before') await save(d, next, first);
  }
});

test('a full note syncs, and many long ones go in requests small enough for a slow line', async () => {
  const server = account();
  const d = await device('long');
  const long = Array.from({ length: 20 }, (_, n) => newNote(id(10 + n), id(500 + n), start, { text: '가'.repeat(NOTE_LIMITS.text) }));
  await d.accessNotes(owner, book => long.reduce((all, page) => saveNote(all, undefined, page), book));
  let largest = 0;
  await d.sync(async (known, changes) => {
    largest = Math.max(largest, JSON.stringify(changes).length);
    return server.exchange(known, changes);
  });
  assert.equal(server.rows.size, 20);
  assert.ok(largest < 420_000, String(largest));
  assert.ok([...d.disk.rows.values()].every(raw => raw.length < 600_000));
  const other = await device('long-other');
  await other.sync(server.exchange);
  assert.equal((await get(other, id(29))).text.value.length, NOTE_LIMITS.text);
});

test('an app from before 자유노트 leaves notes alone, and updating it finds everything', async () => {
  const server = account();
  const page = editNote(first, id(2), start + 5, { text: '새 앱에서' });
  server.rows.set(key, { record_key: key, revision: 3, payload: page });
  const old = await device('old', { legacy: true });
  await old.recordStorage.setItem('dayframe-insights-v1', '[]');
  await old.sync(async (known, changes) => {
    assert.ok(!changes.some(c => c.key === key));
    return server.exchange(known, changes);
  });
  assert.deepEqual(server.rows.get(key), { record_key: key, revision: 3, payload: page });
  const updated = await device('old');
  await updated.sync(server.exchange);
  assert.deepEqual(await get(updated), page);
  await save(updated, page, editNote(page, id(3), start + 9, { text: '업데이트 뒤' }));
  const downgraded = await device('old', { legacy: true });
  await downgraded.sync(server.exchange);
  assert.equal(server.rows.get(key)?.revision, 3);
  const again = await device('old');
  await again.sync(server.exchange);
  assert.equal((server.rows.get(key)?.payload as NotePage).text.value, '업데이트 뒤');
});

test('a note this version cannot read, here or on the server, sets only itself aside', async () => {
  const server = account();
  let d = await device('damage');
  await save(d, undefined, first);
  const other = newNote(id(5), id(101), start, { text: '멀쩡한 글' });
  await save(d, undefined, other);
  await d.sync(server.exchange);
  d.disk.rows.set(local, '{"broken');
  d = await device('damage');
  await d.sync(server.exchange);
  assert.deepEqual([...d.notesProtection(owner)!], [key]);
  assert.equal((await get(d, other.id)).text.value, '멀쩡한 글');
  await assert.rejects(save(d, undefined, first), 'never written over');
  assert.equal(d.disk.rows.get(local), '{"broken');
  const newer = { ...other, version: 2 };
  server.rows.set(noteKey(other.id), { record_key: noteKey(other.id), revision: 9, payload: newer as never });
  await d.sync(server.exchange);
  assert.ok(d.notesProtection(owner)!.has(noteKey(other.id)));
  await assert.rejects(save(d, other, editNote(other, id(9), start + 5, { text: '덮어쓰기' })));
  assert.deepEqual(server.rows.get(noteKey(other.id))?.payload, newer);
});

test('erasing this account from the device removes the notes with their parts', async () => {
  const d = await device('erase');
  await save(d, undefined, newNote(id(1), id(100), start, { text: '가'.repeat(NOTE_LIMITS.text) }));
  const page = await get(d);
  const copies = Array.from({ length: 5 }, (_, n) => ({ op: id(50 + n), at: start, title: '', text: String(n) + '나'.repeat(49_000) }));
  await save(d, page, { ...page, copies });
  assert.ok([...d.disk.rows.keys()].some(k => k.startsWith('record-parts/' + local)));
  await d.eraseNotes(owner);
  assert.ok(![...d.disk.rows.keys()].some(k => k.includes('notes-v1')));
});

// Two devices do everything a person can do with notes, in random order, over a line that loses requests and replies,
// with the app killed at random and the disk refusing at random. Every word is unique. In the end each word must still
// be somewhere, unless a person removed that very word while looking at it.
test('random edits on two devices never lose a word', async () => {
  let seed = Number(process.env.NOTES_SEED ?? 20261223);
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const chance = (p: number) => random() < p;
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)];
  const words = (page: NotePage) => [page.title.value, page.text.value, ...page.copies.flatMap(c => [c.title, c.text ?? ''])]
    .join(' ').match(/w\d+w/g) ?? [];
  for (let round = 0; round < Number(process.env.NOTES_ROUNDS ?? 25); round++) {
    const server = account();
    const names = ['fuzz-a-' + round, 'fuzz-b-' + round];
    const devices = [await device(names[0]), await device(names[1])];
    const typed = new Set<string>(), given = new Set<string>();
    let ids = 1, now = start;
    const uuid = () => id(1000 + ids++);
    // One writing session per device and note, as in the editor: what is on screen and what it was made from.
    const sessions = new Map<string, { op: string; base: NotePage | undefined; draft: NotePage }>();
    const flaky: Exchange = async (known, changes) => {
      if (chance(0.15)) throw Error('no line');
      const rows = await server.exchange(known, changes);
      if (chance(0.15)) throw Error('lost reply');
      return rows;
    };
    for (let step = 0; step < 90; step++) {
      now += Math.floor(random() * 5000);
      const n = chance(0.5) ? 0 : 1, d = devices[n];
      const clock = now + (n ? -40_000 : 0);
      const book = await d.read();
      const pages = noteValues(book).filter(p => !p.purged);
      const kind = random();
      // Anything a person removes counts only once it is really saved.
      const commit = async (before: NotePage | undefined, next: NotePage, removes: readonly string[] = []) => {
        if (chance(0.06)) d.disk.rows.set('fault', pick(['before', 'after']));
        try { await save(d, before, next); }
        catch (error) {
          assert.match(String(error), /disk full/);
          d.disk.rows.delete('fault');
          await save(d, before, next);
        }
        d.disk.rows.delete('fault');
        for (const word of removes) given.add(word);
      };
      if (kind < 0.5 || !pages.length) {
        const page = pages.length && !chance(0.15) ? pick(pages) : undefined;
        const at = n + '/' + (page?.id ?? '');
        let session = page && chance(0.7) ? sessions.get(at) : undefined;
        // Untouched text on screen takes over what arrived. That is a new writing.
        if (page && (!session || chance(0.3))) session = { op: uuid(), base: page, draft: page };
        const before = session?.base, current = session?.draft ?? newNote(uuid(), uuid(), clock);
        const word = 'w' + typed.size + 'w';
        typed.add(word);
        const shown = current.text.value.split(' ').filter(Boolean);
        const removes = shown.length && chance(0.25) ? [pick(shown)] : [];
        const text = [...shown.filter(w => !removes.includes(w)), word].join(' ');
        const next = page ? editNote(current, session!.op, clock, chance(0.8) ? { text } : { title: word }, page)
          : { ...current, text: { ...current.text, value: word } };
        if (next.text.value !== text) removes.length = 0;
        const lost = [...removes, ...(next.title.value === word ? current.title.value.split(' ') : [])];
        await commit(before, next, lost);
        const saved = notePage(await d.read(), next.id)!;
        const adopted = !session || saved.text !== next.text || saved.title !== next.title;
        sessions.set(n + '/' + next.id, { op: adopted ? uuid() : session!.op, base: saved, draft: saved });
        if (chance(0.5)) sessions.delete(n + '/' + next.id);
      } else if (kind < 0.62) {
        const page = pick(pages);
        await commit(page, page.removed.value === null ? removeNote(page, uuid(), clock) : restoreNote(page, uuid(), clock));
        sessions.delete(n + '/' + page.id);
      } else if (kind < 0.68) {
        const page = pages.find(p => p.removed.value !== null);
        if (page) await commit(page, purgeNote(page, uuid(), clock + NOTE_KEEP_MS * 2), words(page));
      } else if (kind < 0.74) {
        const page = pages.find(p => p.copies.length);
        if (page) {
          const copy = pick(page.copies);
          if (chance(0.5)) await commit(page, dropCopy(page, copy), words(copyNote(copy, null)));
          else await commit(page, pickCopy(page, copy, uuid(), clock));
          sessions.delete(n + '/' + page.id);
        }
      } else if (kind < 0.94) {
        try { await d.sync(flaky); } catch (error) { assert.match(String(error), /no line|lost reply/); }
      } else {
        devices[n] = await device(names[n]);
        for (const name of [...sessions.keys()]) if (name.startsWith(n + '/')) sessions.delete(name);
      }
    }
    for (let i = 0; i < 4; i++) for (const d of devices) await d.sync(server.exchange);
    const [a, b] = await Promise.all(devices.map(async d => new Map(noteValues(await d.read()).map(p => [p.id, p]))));
    assert.deepEqual(a, b, 'round ' + round + ': both devices show the same notes');
    assert.equal(a.size, server.rows.size);
    const kept = new Set([...a.values()].flatMap(words));
    const lost = [...typed].filter(word => !kept.has(word) && !given.has(word));
    assert.deepEqual(lost, [], 'round ' + round);
  }
});
