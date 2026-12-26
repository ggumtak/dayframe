import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { book, id, mark } from '../../../../../tests/readingFixtures.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';

import { type EbookEdit, ebookKey, ebookMark, type EbookPage, ebookPage, ebookPrefix, ebookStart, exportEbooks, importEbook, noteEbooks } from './ebook.ts';
import { readingKey, readingPage, readingPrefix, ReadingChanged, saveReading } from './state.ts';

type Storage = typeof import('../sync/storage.ts');
type Exchange = Parameters<Storage['exchangeRecords']>[1];
type Row = Awaited<ReturnType<Exchange>>[number];
const owner = 'synthetic', day = '2028-04-02';
const first = book(1, 100);
const key = ebookKey(first.id), bookKey = readingKey(first);
const local = ebookPrefix(owner) + key;
const mirror = 'account-sync/base/' + owner + '/' + key;
const typed = (page: number, through: number, on = day): EbookEdit => ({ format: 'ebook', mark: { day: on, page, total: 200, through } });
const note = (edit: EbookEdit, n: number) => (pages: ReturnType<typeof noteEbooks>) => noteEbooks(pages, [{ id: first.id, edit }], id(n));

function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    for (const { key, revision, value } of changes) {
      assert.match(key, /^dayframe-[a-z0-9-]+(\/\d{4}-\d{2}-\d{2})?$/);
      if (revision === (rows.get(key)?.revision ?? 0)) {
        rows.set(key, { record_key: key, revision: revision + 1, payload: structuredClone(value) });
      }
    }
    return structuredClone([...rows.values()].filter(v => known[v.record_key] !== v.revision));
  };
  return { rows, exchange, note: () => rows.get(key)?.payload as EbookPage | undefined };
}

const memory = 'data:text/javascript,' + encodeURIComponent(
  'export const rows = new Map(), batches = []; export default {' +
  ' getAllKeys: async () => [...rows.keys()], multiGet: async keys => keys.map(k => [k, rows.get(k) ?? null]),' +
  ' multiSet: async pairs => {' +
  '   const writing = pairs.some(([k]) => /^local.(reading|ebook)-v1/.test(k));' +
  '   if (writing && rows.get("fault") === "before") throw Error("interrupted");' +
  '   if (writing) batches.push(pairs.map(([k]) => k));' +
  '   pairs.forEach(([k,v]) => rows.set(k,v));' +
  '   if (writing && rows.get("fault") === "after") throw Error("lost reply");' +
  ' }, multiRemove: async keys => keys.forEach(k => rows.delete(k)) };',
);
let boot = 0;
async function device(name: string, legacy = false) {
  const storage: Storage = await import('../sync/storage.ts?device=' + name + '&boot=' + boot++ + (legacy ? '&legacy' : ''));
  const disk: { rows: Map<string, string>; batches: string[][] } = await import(memory + '#' + name);
  await storage.bindRecords(owner, owner);
  return {
    ...storage, disk,
    note: async () => ebookPage(await storage.accessEbooks(owner), first.id),
    book: async () => readingPage(await storage.accessReading(owner), bookKey),
    sync: async (exchange: Exchange) => {
      for (let i = 0; i < 16; i++) if (!await storage.exchangeRecords(owner, exchange)) return;
      assert.fail('Exchange failed to converge');
    },
  };
}

test('e-book pages beside the reading log', async t => {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const source = new URL(context.parentURL!);
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: memory + '#' + source.searchParams.get('device') };
    }
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + source.search };
    }
    // A version from before e-book pages existed.
    if (specifier === '../reading/ebook.ts' && source.searchParams.has('legacy')) {
      const code = 'import { ebookPages as p } from "' + next(specifier, context).url +
        '"; export const ebookPages = { ...p, matches: () => false, loadBook: async () => new Map() };';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());

  const setup = async (name: string) => {
    const d = await device(name);
    await d.accessReading(owner, pages => saveReading(pages, undefined, first));
    await d.accessEbooks(owner, note({ total: 200 }, 10));
    d.disk.batches.length = 0;
    return d;
  };

  await t.test('a page converted with a stale e-book total cannot move the bookmark', async () => {
    const d = await setup('corrected-total');
    const next = mark(first, day, 20);
    // The open sheet converted page 40 of 200 to page 20 of 100. A correction arrived before save.
    await d.accessEbooks(owner, note({ total: 400 }, 11));
    await assert.rejects(d.accessReadingWithEbooks(owner, pages => saveReading(pages, first, next),
      note(typed(40, 20), 12)), ReadingChanged);
    assert.deepEqual(await d.book(), first);
    assert.deepEqual((await d.note())!.marks, {});
    // A new total deliberately entered beside the page is still a valid edit.
    await d.accessReadingWithEbooks(owner, pages => saveReading(pages, first, next),
      note({ ...typed(40, 20), total: 200 }, 13));
    assert.equal(ebookStart(await d.note(), day, 20, 100), 40);
  });

  await t.test('the bookmark and the typed page are one disk write, all or nothing', async () => {
    const d = await setup('atomic');
    const next = mark(first, day, 20);
    const save = () => d.accessReadingWithEbooks(owner, pages => saveReading(pages, first, next), note(typed(40, 20), 11));
    d.disk.rows.set('fault', 'before');
    await assert.rejects(save());
    d.disk.rows.delete('fault');
    assert.deepEqual(await d.book(), first);
    assert.deepEqual((await d.note())!.marks, {});
    await save();
    assert.equal(d.disk.batches.length, 1);
    assert.ok(d.disk.batches[0].includes(local) && d.disk.batches[0].includes(readingPrefix(owner) + bookKey));
    assert.deepEqual(await d.book(), next);
    assert.equal(ebookMark(await d.note(), day, 20)?.page, 40);
    // A lost reply after a durable write: the reload shows both, and a repeat is refused instead of counted twice.
    const later = mark(next, day, 30, 101);
    d.disk.rows.set('fault', 'after');
    await assert.rejects(d.accessReadingWithEbooks(owner, pages => saveReading(pages, next, later), note(typed(60, 30), 12)));
    d.disk.rows.delete('fault');
    assert.deepEqual(await d.book(), later);
    assert.equal(ebookMark(await d.note(), day, 30)?.page, 60);
    await assert.rejects(d.accessReadingWithEbooks(owner, pages => saveReading(pages, next, later), note(typed(60, 30), 13)), ReadingChanged);
  });

  await t.test('a note that cannot be made never loses the bookmark, and a refused bookmark never leaves a note', async () => {
    const d = await setup('independent');
    const next = mark(first, day, 20);
    await d.accessReadingWithEbooks(owner, pages => saveReading(pages, first, next), () => { throw Error('note'); });
    assert.deepEqual(await d.book(), next);
    await assert.rejects(d.accessReadingWithEbooks(owner, pages => pages, () => { throw Error('note'); }));
    await assert.rejects(d.accessReadingWithEbooks(owner, () => { throw new ReadingChanged(); }, note(typed(40, 20), 11)), ReadingChanged);
    assert.deepEqual((await d.note())!.marks, {});
    // Page 41 lands on the same original page. Only the note is written.
    d.disk.batches.length = 0;
    await d.accessReadingWithEbooks(owner, pages => pages, note(typed(41, 20), 12));
    assert.deepEqual(d.disk.batches, [[local]]);
    assert.equal(ebookMark(await d.note(), day, 20)?.page, 41);
  });

  await t.test('two offline devices keep both typed pages, and an idle sync sends nothing', async () => {
    const server = account();
    const a = await setup('phone'), b = await device('tablet');
    await a.sync(server.exchange);
    await b.sync(server.exchange);
    assert.equal((await b.note())!.total.value, 200);
    await a.accessEbooks(owner, note(typed(40, 20), 21));
    await b.accessEbooks(owner, note(typed(10, 5, '2028-04-01'), 22));
    await b.accessEbooks(owner, note({ total: 320 }, 23));
    for (const d of [a, b, a]) await d.sync(server.exchange);
    const merged = (await a.note())!;
    assert.deepEqual(await b.note(), merged);
    assert.deepEqual(server.note(), merged);
    assert.equal(merged.total.value, 320);
    assert.deepEqual([merged.marks[day].page, merged.marks['2028-04-01'].page], [40, 10]);
    await a.sync(async (known, changes) => {
      assert.equal(changes.length, 0);
      return server.exchange(known, changes);
    });
  });

  await t.test('an older client carries the row untouched, and the first new version reads it', async () => {
    const server = account();
    const a = await setup('writer');
    await a.sync(server.exchange);
    const row = structuredClone(server.rows.get(key));
    const old = await device('older', true);
    await old.sync(async (known, changes) => {
      assert.ok(!changes.some(c => c.key === key));
      return server.exchange(known, changes);
    });
    assert.ok(old.disk.rows.has(mirror));
    const read = (await old.book()) as typeof first;
    await old.accessReading(owner, pages => saveReading(pages, read, mark(read, day, 35)));
    await old.sync(server.exchange);
    assert.deepEqual(server.rows.get(key), row);
    // The older client moved the bookmark. The typed page no longer matches it, so it isn't shown.
    await a.accessEbooks(owner, note(typed(40, 20), 30));
    await a.sync(server.exchange);
    assert.equal(ebookMark(await a.note(), day, 35), undefined);
    const upgraded = await device('older');
    await upgraded.sync(server.exchange);
    assert.deepEqual(await upgraded.note(), await a.note());
  });

  await t.test('a row from a newer version blocks only its own note', async () => {
    const server = account();
    const d = await setup('future');
    server.rows.set(key, { record_key: key, revision: 3, payload: { version: 2 } });
    await d.sync(server.exchange);
    assert.ok(d.ebookProtection(owner)?.has(key));
    const next = mark(first, day, 20);
    await d.accessReadingWithEbooks(owner, pages => saveReading(pages, first, next), note(typed(40, 20), 11));
    await d.sync(server.exchange);
    assert.deepEqual(await d.book(), next);
    assert.deepEqual(server.rows.get(bookKey)?.payload, next);
    assert.deepEqual(server.rows.get(key), { record_key: key, revision: 3, payload: { version: 2 } });
    await d.accessEbooks(owner, pages => noteEbooks(pages, [{ id: id(2), edit: { total: 50 } }], id(12)));
  });

  await t.test('a damaged local note leaves the log and other notes working and is never overwritten', async () => {
    const d = await setup('damaged');
    d.disk.rows.set(local, '{bad');
    const restarted = await device('damaged');
    const next = mark(first, day, 20);
    await restarted.accessReadingWithEbooks(owner, pages => saveReading(pages, first, next), note(typed(40, 20), 11));
    assert.deepEqual(await restarted.book(), next);
    assert.ok(restarted.ebookProtection(owner)?.has(key));
    const server = account();
    await restarted.sync(server.exchange);
    assert.equal(server.rows.has(key), false);
    assert.equal(d.disk.rows.get(local), '{bad');
    await restarted.accessEbooks(owner, pages => noteEbooks(pages, [{ id: id(2), edit: { total: 50 } }], id(12)));
  });

  await t.test('a broken protection list closes neither backup nor restore, and nothing it protected is overwritten', async () => {
    const newer = { record_key: key, revision: 3, payload: { version: 2 } };
    const damaged = ebookPrefix(owner) + ebookKey(id(2));
    for (const [name, list] of [['list-text', '{bad'], ['list-key', '["other"]']]) {
      const server = account();
      const d = await setup(name);
      server.rows.set(key, newer);
      await d.sync(server.exchange);
      d.disk.rows.set(damaged, '{bad');
      d.disk.rows.set(ebookPrefix(owner) + '.protected', list);
      const restarted = await device(name);
      // Backup and restore both start here. The note that can be read is in the file.
      const saved = exportEbooks(await restarted.accessEbooks(owner));
      assert.deepEqual(Object.keys(saved), [key]);
      assert.equal((JSON.parse(saved[key]) as EbookPage).total.value, 200);
      assert.deepEqual([...restarted.ebookProtection(owner)!], [ebookKey(id(2))]);
      const missing = ebookKey(id(3)), raw = JSON.stringify(ebookPage(noteEbooks(new Map(), [{ id: id(3), edit: { total: 50 } }], id(12)), id(3)));
      await restarted.accessEbooks(owner, pages => importEbook(pages, missing, raw));
      await restarted.accessEbooks(owner, note(typed(40, 20), 13));
      await restarted.sync(server.exchange);
      assert.deepEqual(server.rows.get(key), newer);
      assert.ok(server.rows.has(missing));
      assert.deepEqual([...restarted.ebookProtection(owner)!].sort(), [key, ebookKey(id(2))].sort());
      assert.equal(ebookMark(await restarted.note(), day, 20)?.page, 40);
      assert.equal(d.disk.rows.get(damaged), '{bad');
      // The list on disk is whole again.
      assert.deepEqual(JSON.parse(d.disk.rows.get(ebookPrefix(owner) + '.protected')!).sort(), [key, ebookKey(id(2))].sort());
    }
  });

  await t.test('accounts stay apart and erasing the reading data erases the notes too', async () => {
    const d = await setup('switch');
    await d.detachRecords(owner);
    await d.bindRecords('other', null);
    await assert.rejects(d.accessReadingWithEbooks(owner, pages => pages, note(typed(40, 20), 11)));
    assert.equal((await d.accessEbooks('other')).size, 0);
    await d.detachRecords('other');
    await d.bindRecords(owner, null);
    assert.equal((await d.note())!.total.value, 200);
    d.disk.rows.set(mirror, 'older-client-copy');
    await d.eraseReadingData(owner);
    assert.ok(![...d.disk.rows.keys()].some(k => k.includes(key) || k.includes(bookKey)));
    await assert.rejects(d.accessReadingWithEbooks(owner, pages => pages, note(typed(40, 20), 11)));
  });
});

test('the sheet opens with the saved e-book page only while it still means the same bookmark', () => {
  const pages = note(typed(40, 20), 11)(note({ total: 200 }, 10)(new Map()));
  const page = ebookPage(pages, first.id);
  assert.equal(ebookStart(page, day, 20, 100), 40);
  assert.equal(ebookStart(page, '2028-04-05', 20, 100), 40);
  // The paper total was corrected: 40 of 200 would now be page 16 or 24.
  for (const total of [80, 120, null]) assert.equal(ebookStart(page, day, 20, total), undefined);
  assert.equal(ebookStart(page, day, 21, 100), undefined);
  assert.equal(ebookStart(ebookPage(note({ total: 400 }, 12)(pages), first.id), day, 20, 100), undefined);
  assert.equal(ebookStart(undefined, day, 20, 100), undefined);
});

test('a backup keeps e-book pages, adds only missing rows and is never refused because of one', () => {
  const page = ebookPage(note(typed(40, 20), 11)(note({ total: 200 }, 10)(new Map())), first.id)!;
  const saved = exportEbooks(new Map([[key, { revision: 2, base: page }]]));
  assert.deepEqual(sanitizeDevice(saved), saved);
  assert.deepEqual(mergeDevice({}, saved), saved);
  const other = { [key]: JSON.stringify(ebookPage(note({ total: 300 }, 20)(new Map()), first.id)) };
  assert.deepEqual(mergeDevice(other, saved), {});
  const restored = importEbook(new Map(), key, saved[key]);
  assert.deepEqual(exportEbooks(restored), saved);
  assert.equal(importEbook(restored, key, other[key]), restored);
  const bad = { [key]: '{bad', [ebookKey(id(2))]: JSON.stringify({ version: 2 }), [bookKey]: JSON.stringify(first) };
  assert.deepEqual(sanitizeDevice(bad), { [bookKey]: JSON.stringify(first) });
});
