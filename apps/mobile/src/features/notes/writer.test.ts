import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';

import { editNote, newNote, NOTE_KEEP_MS, NOTE_LIMITS, type NotePage, purgeNote, removeNote, restoreNote } from '../../../../../packages/shared/notes.ts';

import { type NoteBook, notePage, noteValues, saveNote } from './state.ts';
import { account, device, type Device, type Exchange, memoryDisks, owner } from './testDevices.ts';
import { flushWriters, NoteWriter, noteWriter, releaseWriter, unsavedNotes } from './writer.ts';

after(memoryDisks());
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const start = 1_800_000_000_000;
let ids = 100;
const uuid = () => id(ids++);

function memoryStore(...pages: NotePage[]) {
  const store = {
    book: pages.reduce<NoteBook>((all, page) => saveNote(all, undefined, page), new Map()), writes: 0, broken: false, uuid, now: () => Date.now(),
    async access(change?: (book: NoteBook) => NoteBook) {
      await Promise.resolve();
      if (store.broken) throw new Error('disk full');
      const next = change ? change(store.book) : store.book;
      if (next !== store.book) store.writes++;
      store.book = next;
      return next;
    },
  };
  return store;
}
const text = (store: { book: NoteBook }, note = id(1)) => notePage(store.book, note)?.text.value;

test('typing is on disk at every pause, and every two seconds without one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  const store = memoryStore();
  const writer = new NoteWriter(store, id(1));
  let typed = '';
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  for (let ms = 0; ms < 6000; ms += 100) {
    typed += '가';
    writer.change({ text: typed });
    t.mock.timers.tick(100);
    await settle();
    // Killed now: at most the last two seconds are missing.
    assert.ok((text(store)?.length ?? 0) >= typed.length - 21, `${ms} ms`);
  }
  assert.ok(store.writes <= 4, 'and not at every letter');
  t.mock.timers.tick(300);
  await settle();
  assert.equal(text(store), typed);
  const { writes } = store;
  t.mock.timers.tick(600_000);
  await settle();
  assert.equal(store.writes, writes, 'nothing keeps running after that');
});

test('a new note exists only once something is written, and an emptied one can be recovered', async () => {
  const store = memoryStore();
  const none = new NoteWriter(store, id(1), undefined, { id: id(9), title: '책' });
  none.change({ text: '  \n' });
  assert.equal(await none.close(), true);
  assert.equal(store.book.size, 0);
  const typedAndCleared = new NoteWriter(store, id(1));
  typedAndCleared.change({ text: '잠깐' });
  await typedAndCleared.flush();
  typedAndCleared.change({ text: '' });
  await typedAndCleared.close();
  const cleared = notePage(store.book, id(1))!;
  assert.ok(cleared.removed.value !== null && !cleared.purged);
  assert.equal(cleared.text.value, '잠깐', 'what was saved once goes to the trash');

  const note = newNote(id(2), uuid(), start, { title: '제목', text: '본문' });
  const kept = memoryStore(note);
  const writer = new NoteWriter(kept, note.id, note);
  writer.change({ title: '', text: '' });
  await writer.close();
  const page = notePage(kept.book, note.id)!;
  assert.ok(page.removed.value);
  assert.deepEqual([page.title.value, page.text.value], ['제목', '본문']);
});

test('text that cannot be saved stays with the writer, also after leaving, until the disk takes it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = memoryStore();
  const writer = noteWriter(owner, store, id(1));
  writer.change({ text: '용량이 없을 때 쓴 글' });
  store.broken = true;
  assert.equal(await releaseWriter(owner, writer), false);
  assert.equal(writer.view.failed, true);
  assert.deepEqual(unsavedNotes(owner), [writer]);
  assert.equal(noteWriter(owner, store, id(1)), writer, 'opening it again shows the same text');
  store.broken = false;
  t.mock.timers.tick(10_000);
  await writer.flush();
  assert.equal(text(store), '용량이 없을 때 쓴 글');
  assert.equal(writer.view.failed, false);
  assert.deepEqual(unsavedNotes(owner), []);
  assert.notEqual(noteWriter(owner, store, id(1), notePage(store.book, id(1))), writer, 'and then it is gone');
});

test('text typed while the previous save is under way is saved after it', async () => {
  const store = memoryStore();
  const writer = new NoteWriter(store, id(1));
  writer.change({ text: '하나' });
  const saving = writer.flush();
  writer.change({ text: '하나 둘' });
  assert.equal(await saving, true);
  assert.equal(text(store), '하나 둘');
});

test('an idle editor shows what arrives; a field being typed in keeps her text and the other becomes a copy', async () => {
  const note = newNote(id(1), uuid(), start, { title: '제목', text: '본문' });
  const store = memoryStore(note);
  const writer = new NoteWriter(store, note.id, note);
  const arrive = (from: NotePage, fields: { title?: string; text?: string }) => {
    const page = editNote(from, uuid(), Date.now(), fields);
    store.book = saveNote(store.book, from, page);
    writer.receive(notePage(store.book, note.id));
    return page;
  };
  const one = arrive(note, { text: '다른 기기 1' });
  assert.deepEqual([writer.draft.text, writer.view.epoch, writer.unsaved], ['다른 기기 1', 1, false]);
  writer.change({ text: '다른 기기 1 이어서' });
  arrive(one, { title: '새 제목', text: '다른 기기 2' });
  assert.deepEqual([writer.draft.title, writer.draft.text], ['새 제목', '다른 기기 1 이어서']);
  assert.equal(await writer.flush(), true);
  const page = notePage(store.book, note.id)!;
  assert.deepEqual([page.title.value, page.text.value, page.copies.map(c => c.text)], ['새 제목', '다른 기기 1 이어서', ['다른 기기 2']]);
  assert.equal(writer.view.copies.length, 1);
});

test('a key pressed before the field shows an arriving text never replaces that text without a copy', async () => {
  for (const typed of ['본문.', '본문', '분문', '']) for (const focused of [true, false]) {
    const note = newNote(id(1), uuid(), start, { title: '제목', text: '본문' });
    const store = memoryStore(note);
    const writer = new NoteWriter(store, note.id, note);
    if (focused) writer.focus('text');
    const other = editNote(note, uuid(), Date.now(), { text: '다른 기기에서 쓴 긴 글' });
    store.book = saveNote(store.book, note, other);
    writer.receive(other);
    assert.equal(writer.draft.text, focused ? '본문' : '다른 기기에서 쓴 긴 글');
    // The field still showed the old text. No blur ever comes: the app is killed after this save.
    writer.change({ text: typed });
    await writer.flush();
    const page = notePage(store.book, note.id)!;
    const all = [page.text.value, ...page.copies.map(c => c.text)];
    assert.ok(all.includes('다른 기기에서 쓴 긴 글'), typed + focused);
    if (typed.length > 2) assert.ok(all.includes(typed), typed + focused);
  }
});

test('nor when that key happens to be the next letter of the arriving text', async () => {
  for (const [old, arrived, typed] of [['가나', '가나다라', '가나다'], ['나가', '나각시', '나각'], ['', '첫 문장', '첫']]) {
    const note = newNote(id(1), uuid(), start, { title: '제목', text: old });
    const store = memoryStore(note);
    const writer = new NoteWriter(store, note.id, note);
    const other = editNote(note, uuid(), Date.now(), { text: arrived });
    store.book = saveNote(store.book, note, other);
    writer.receive(other);
    writer.change({ text: typed });
    await writer.flush();
    const page = notePage(store.book, note.id)!;
    assert.deepEqual([page.text.value, page.copies.map(c => c.text)], [typed, [arrived]]);
  }
});

test('the field with the cursor takes an arriving text when the cursor leaves, also one that came during a save', async () => {
  const note = newNote(id(1), uuid(), start, { text: '본문' });
  const store = memoryStore(note);
  const writer = new NoteWriter(store, note.id, note);
  writer.focus('text');
  writer.change({ text: '본문 하나' });
  const saving = writer.flush();
  const other = editNote(note, uuid(), Date.now() + 60_000, { text: '다른 기기' });
  store.book = saveNote(store.book, note, other);
  writer.receive(notePage(store.book, note.id));
  await saving;
  assert.equal(writer.draft.text, '본문 하나');
  await writer.blur('text');
  const page = notePage(store.book, note.id)!;
  assert.equal(writer.draft.text, page.text.value);
  assert.deepEqual([page.text.value, ...page.copies.map(c => c.text)].sort(), ['다른 기기', '본문 하나']);
});

test('emptying a note puts what another device wrote meanwhile in the trash as well', async () => {
  for (const focused of [true, false]) for (const fresh of [true, false]) {
    const store = memoryStore();
    let note: NotePage | undefined;
    if (!fresh) store.book = saveNote(store.book, undefined, note = newNote(id(1), uuid(), start, { text: '처음' }));
    const writer = new NoteWriter(store, id(1), note);
    if (fresh) { writer.change({ text: '처음' }); await writer.flush(); }
    if (focused) writer.focus('text');
    const now = notePage(store.book, id(1))!;
    store.book = saveNote(store.book, now, editNote(now, uuid(), Date.now(), { text: '다른 기기에서 쓴 긴 글' }));
    writer.receive(notePage(store.book, id(1)));
    writer.change({ text: '' });
    await writer.close();
    const page = notePage(store.book, id(1))!;
    assert.ok(!page.purged);
    const all = [page.text.value, ...page.copies.map(c => c.text)];
    assert.ok(all.includes('다른 기기에서 쓴 긴 글'), JSON.stringify([focused, fresh, all]));
  }
});

test('a short text from another device goes to the trash too, beside the longer one it replaced', async () => {
  const note = newNote(id(1), uuid(), start, { title: '제목', text: '이 기기에서 길게 쓴 글' });
  const store = memoryStore(note);
  const writer = new NoteWriter(store, note.id, note);
  let last = note;
  for (const text of ['짧은 글', '더']) {
    last = editNote(last, uuid(), Date.now(), { text });
    store.book = saveNote(store.book, notePage(store.book, note.id), last);
    writer.receive(last);
  }
  writer.change({ title: '', text: '' });
  await writer.close();
  const page = notePage(store.book, note.id)!;
  assert.ok(page.removed.value !== null && !page.purged);
  const all = [page.text.value, ...page.copies.map(c => c.text)];
  for (const text of ['이 기기에서 길게 쓴 글', '짧은 글', '더']) assert.ok(all.includes(text), text);
});

test('emptying a note keeps its newest text beside a longer older one, also when the note has copies', async () => {
  for (const copies of [false, true]) for (const from of ['here', 'assistant']) {
    let note = newNote(id(1), uuid(), start, { title: '제목', text: '오래전에 길게 써 둔 첫 번째 글이에요' });
    if (copies) note = { ...note, copies: [{ op: uuid(), at: start, title: '', text: '남아 있던 다른 글' }] };
    const store = memoryStore(note);
    const writer = new NoteWriter(store, note.id, note);
    if (from === 'here') { writer.change({ text: '새로 쓴 짧은 글' }); await writer.flush(); }
    else {
      store.book = saveNote(store.book, note, editNote(note, uuid(), Date.now(), { text: '새로 쓴 짧은 글' }));
      writer.receive(notePage(store.book, note.id));
    }
    writer.change({ title: '', text: '' });
    assert.equal(await writer.close(), true);
    const page = notePage(store.book, note.id)!;
    const all = [page.text.value, ...page.copies.map(c => c.text)];
    for (const text of ['새로 쓴 짧은 글', '오래전에 길게 써 둔 첫 번째 글이에요', ...(copies ? ['남아 있던 다른 글'] : [])]) {
      assert.ok(all.includes(text), JSON.stringify([copies, from, text, all]));
    }
    assert.equal(page.removed.value !== null, !copies);
  }
});

test('clearing only the text of a titled note keeps it as a copy, until it is pasted back', async () => {
  const long = '한 시간 동안 쓴 글이라서 실수로 지우면 정말 아까운 글';
  const note = newNote(id(1), uuid(), start, { title: '제목', text: long });
  const store = memoryStore(note);
  const writer = new NoteWriter(store, note.id, note);
  writer.change({ text: '' });
  await writer.flush();
  assert.equal(text(store), '');
  assert.deepEqual(notePage(store.book, note.id)!.copies.map(c => c.text), [long]);
  assert.equal(writer.view.copies.length, 1);
  writer.change({ text: '앞에 ' + long });
  await writer.flush();
  assert.deepEqual(notePage(store.book, note.id)!.copies, []);
  writer.change({ text: '' });
  await writer.close();
  assert.deepEqual(notePage(store.book, note.id)!.copies.map(c => c.text), ['앞에 ' + long]);

  const few = newNote(id(2), uuid(), start, { title: '제목', text: '짧은 말' });
  const other = memoryStore(few);
  const brief = new NoteWriter(other, few.id, few);
  brief.change({ text: '' });
  await brief.close();
  assert.deepEqual(notePage(other.book, few.id)!.copies, []);
});

test('an emptied note the disk refuses is not called saved, and is settled later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = memoryStore();
  const writer = noteWriter(owner, store, id(7));
  writer.change({ text: '저장된 글' });
  await writer.flush();
  store.broken = true;
  writer.change({ text: '저장된 글 뒤에 더 쓴 글' });
  writer.change({ text: '' });
  assert.equal(await releaseWriter(owner, writer), false);
  assert.equal(writer.view.failed, true);
  assert.deepEqual(unsavedNotes(owner), [writer]);
  store.broken = false;
  t.mock.timers.tick(10_000);
  await writer.flush();
  const page = notePage(store.book, id(7))!;
  assert.equal(page.text.value, '저장된 글 뒤에 더 쓴 글');
  assert.ok(page.removed.value !== null);
  assert.deepEqual(unsavedNotes(owner), []);
  assert.notEqual(noteWriter(owner, store, id(7), page), writer);
});

test('a paste that lands before the field shows an arriving text keeps that text as a copy', async () => {
  const note = newNote(id(1), uuid(), start, { text: '가' });
  const store = memoryStore(note);
  const writer = new NoteWriter(store, note.id, note);
  store.book = saveNote(store.book, note, editNote(note, uuid(), Date.now(), { text: '가 태블릿에서 쓴 글' }));
  writer.receive(notePage(store.book, note.id));
  writer.change({ text: '가 태블릿 말고 붙여 넣은 글' });
  await writer.flush();
  const page = notePage(store.book, note.id)!;
  assert.equal(page.text.value, '가 태블릿 말고 붙여 넣은 글');
  assert.deepEqual(page.copies.map(c => c.text), ['가 태블릿에서 쓴 글']);
});

test('reading a note writes nothing, so leaving it has nothing to send', async () => {
  const note = newNote(id(1), uuid(), start, { text: '본문' });
  const writer = new NoteWriter(memoryStore(note), note.id, note);
  writer.focus('text');
  await writer.blur('text');
  await writer.close();
  assert.equal(writer.wrote, false);
  writer.change({ text: '본문 더' });
  await writer.flush();
  assert.equal(writer.wrote, true);
});

test('a note deleted elsewhere while open says so, and writing in it brings it back', async () => {
  const note = newNote(id(1), uuid(), start, { text: '본문' });
  const store = memoryStore(note);
  const writer = new NoteWriter(store, note.id, note);
  store.book = saveNote(store.book, note, removeNote(note, uuid(), start + 5));
  writer.receive(notePage(store.book, note.id));
  assert.equal(writer.view.removed, true);
  assert.ok(notePage(store.book, note.id)!.removed.value, 'only looking does not');
  writer.change({ text: '본문 더' });
  await writer.flush();
  assert.deepEqual([writer.view.removed, notePage(store.book, note.id)!.removed.value], [false, null]);
  await writer.act((page, op, now) => removeNote(page, op, now));
  assert.equal(writer.view.removed, true);
});

test('letters the database refuses never reach it, and do not leave the note unsaved for ever', async () => {
  const store = memoryStore();
  const writer = new NoteWriter(store, id(1));
  writer.change({ text: '가\0나\ud83d' });
  assert.equal(await writer.flush(), true);
  assert.equal(text(store), '가나');
  writer.change({ text: 'a'.repeat(NOTE_LIMITS.text) });
  assert.equal(await writer.flush(), true);
  assert.equal(writer.unsaved, false);
});

test('before a restart the notes of every account must be on disk', async () => {
  const here = memoryStore(), there = memoryStore();
  const mine = noteWriter(owner, here, id(8)), other = noteWriter('other', there, id(9));
  there.broken = true;
  mine.change({ text: '여기 글' });
  other.change({ text: '저기 글' });
  assert.equal(await flushWriters(owner), true);
  assert.equal(await flushWriters(), false);
  there.broken = false;
  assert.equal(await flushWriters(), true);
  assert.equal(text(there, id(9)), '저기 글');
  await releaseWriter(owner, mine);
  await releaseWriter('other', other);
});

test('an account change keeps the unsaved text in memory for the account that wrote it', async () => {
  const d = await device('writer-switch');
  const writer = noteWriter(owner, { access: change => d.accessNotes(owner, change), uuid }, id(5));
  writer.change({ text: '바뀌기 직전' });
  await d.detachRecords(owner);
  await d.bindRecords('other', null);
  assert.equal(await releaseWriter(owner, writer), false);
  assert.equal((await d.accessNotes('other')).size, 0);
  await d.detachRecords('other');
  await d.bindRecords(owner, null);
  flushWriters(owner);
  await writer.flush();
  assert.equal(notePage(await d.read(), id(5))?.text.value, '바뀌기 직전');
});

test('two open editors on two devices, random typing, syncs and restarts: no saved word is lost', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let seed = Number(process.env.NOTES_SEED ?? 7);
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const chance = (p: number) => random() < p;
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)];
  const words = (page: NotePage) => [page.title.value, page.text.value, ...page.copies.flatMap(c => [c.title, c.text ?? ''])].join(' ').match(/w\d+w/g) ?? [];
  for (let round = 0; round < Number(process.env.NOTES_ROUNDS ?? 15); round++) {
    const server = account();
    let now = start;
    const names = ['write-a-' + round, 'write-b-' + round];
    const devices: Device[] = [await device(names[0]), await device(names[1])];
    const writers: (NoteWriter | undefined)[] = [];
    // What each field still shows: it is redrawn some time after a text arrives.
    const shows: ({ title: string; text: string } | undefined)[] = [];
    const typed = new Set<string>(), given = new Set<string>();
    let count = 0;
    const flaky: Exchange = async (known, changes) => {
      if (chance(0.15)) throw Error('no line');
      const rows = await server.exchange(known, changes);
      if (chance(0.15)) throw Error('lost reply');
      return rows;
    };
    // Words typed since the last save of each device: only a kill may take them.
    const loose: [Set<string>, Set<string>] = [new Set(), new Set()];
    const saved = (n: number) => { loose[n].forEach(word => typed.add(word)); loose[n].clear(); };
    for (let step = 0; step < 100; step++) {
      now += Math.floor(random() * 3000);
      const n = chance(0.5) ? 0 : 1, d = devices[n];
      if (!writers[n]) {
        const page = pick(noteValues(await d.read()).filter(p => !p.purged));
        writers[n] = new NoteWriter({ access: change => d.accessNotes(owner, change), uuid, now: () => now + n * 7000 }, page?.id ?? uuid(), page);
        shows[n] = undefined;
      }
      const writer = writers[n]!;
      const kind = random();
      if (kind < 0.5) {
        const word = 'w' + count++ + 'w';
        loose[n].add(word);
        const field = chance(0.85) ? 'text' as const : 'title' as const;
        if (chance(0.3)) writer.focus(field);
        const late = chance(0.5) ? shows[n]?.[field] : undefined;
        shows[n] = undefined;
        const shown = (late ?? writer.draft[field]).split(' ').filter(Boolean);
        if (shown.length > 2 && chance(0.3)) given.add(shown.shift()!);
        writer.change({ [field]: [...shown, word].join(' ') });
        if (chance(0.4) && await writer.flush()) saved(n);
      } else if (kind < 0.6) {
        d.disk.rows.set('fault', pick(['before', 'after']));
        await writer.flush();
        d.disk.rows.delete('fault');
      } else if (kind < 0.8) {
        const { title, text } = writer.draft;
        await d.sync(flaky).catch(error => assert.match(String(error), /no line|lost reply/));
        writer.receive(notePage(await d.read(), writer.id));
        shows[n] = { title, text };
        if (chance(0.3)) { await writer.blur(chance(0.5) ? 'text' : 'title'); shows[n] = undefined; }
      } else if (kind < 0.88) {
        if (await writer.close()) { saved(n); writers[n] = undefined; }
      } else if (kind < 0.94) {
        if (await writer.flush()) {
          saved(n);
          if (writer.view.stored) await writer.act((page, op, at) => page.removed.value === null ? removeNote(page, op, at)
            : chance(0.6) ? restoreNote(page, op, at) : (words(page).forEach(w => given.add(w)), purgeNote(page, op, at + 2 * NOTE_KEEP_MS)));
          if (notePage(await d.read(), writer.id)?.purged) writers[n] = undefined;
        }
      } else {
        loose[n].clear();
        writers[n] = undefined;
        devices[n] = await device(names[n]);
      }
    }
    for (const n of [0, 1]) if (await (writers[n]?.flush() ?? true)) saved(n);
    for (let i = 0; i < 4; i++) for (const d of devices) await d.sync(server.exchange);
    const [a, b] = await Promise.all(devices.map(async d => new Map(noteValues(await d.read()).map(p => [p.id, p]))));
    assert.deepEqual(a, b, 'round ' + round);
    const kept = new Set([...a.values()].flatMap(words));
    assert.deepEqual([...typed].filter(word => !kept.has(word) && !given.has(word)), [], 'round ' + round);
  }
  mock.timers.reset();
});
