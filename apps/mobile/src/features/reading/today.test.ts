import assert from 'node:assert/strict';
import { test } from 'node:test';

import { book, id, mark, plan, stamp } from '../../../../../tests/readingFixtures.ts';
import { editReadingBook, editReadingPlan, type ReadingPage, readingStamp } from './model.ts';
import {
  exportReading, offlineStripKey, type ReadingReplica, readingKey, readingPages, saveReading,
} from './state.ts';
import { offlineStrip, offlineStripCache, todaySelector } from './today.ts';

const day = '2028-04-10';
const replica = (...pages: ReadingPage[]) =>
  pages.reduce<ReadingReplica>((r, p) => saveReading(r, undefined, p), new Map());
const read = (book: ReadingReplica, day: string) => todaySelector(() => book, day)();
const sample = (n: number) => {
  const b = book(n);
  b.edition.head.value.title = 'Volume ' + n;
  return b;
};

test('the Today selector retains one tiny object across rerenders, unrelated changes and acknowledgements', () => {
  const b = mark(sample(1), day, 4);
  let current: ReadingReplica | null | undefined;
  const select = todaySelector(() => current, day);
  assert.equal(select(), undefined);
  current = replica(b);
  assert.equal(select(), null);
  current = replica(plan(), b);
  const first = select()!;
  assert.deepEqual(first, { title: 'Volume 1', read: 4, target: 15, through: 15, finish: false });
  assert.strictEqual(select(), first);
  current = new Map([...current].map(([k, r]) => [k, { base: r.pending, revision: 1 }]));
  assert.strictEqual(select(), first);
  current = saveReading(current, undefined, sample(2));
  assert.strictEqual(select(), first);
  current = saveReading(current, b, mark(b, day, 9, 34));
  assert.deepEqual(select(), { ...first, read: 9 });
  current = null;
  assert.equal(select(), null);
});

test('the latest same-day bookmark wins while the denominator and numerator span both books', () => {
  const a = editReadingBook(sample(1), readingStamp(day, id(3), 250), { mark: { day, through: 4 } });
  const b = editReadingBook(sample(2), readingStamp(day, id(4), 251), { mark: { day, through: 8 } });
  const both = replica(plan(2), a, b);
  const row = read(both, day)!;
  assert.deepEqual(row, { title: 'Volume 2', read: 12, target: 29, through: 25, finish: false });
  const c = editReadingBook(a, readingStamp(day, id(5), 252), { mark: { day, through: 10 } });
  assert.deepEqual(read(saveReading(both, a, c), day), { ...row, title: 'Volume 1', read: 18, through: 21 });
});

test('never claims unmeasured pages in a mixed queue, never overflows across a book boundary', () => {
  const unknown = mark(book(2, null), day, 20);
  const mixed = read(replica(plan(2), book(1, 200), unknown), day)!;
  assert.equal(mixed.through, null);
  assert.equal(mixed.read, 0);
  const partial = mark(book(1, 200), '2028-04-09', 198);
  assert.equal(read(replica(plan(2), partial, book(2, 300)), day)!.through, 200);
  assert.equal(read(replica(plan(1), mark(partial, day, 200)), day)!.finish, true);
  assert.equal(read(replica(plan(1), editReadingBook(partial, stamp(day, 12), { finishedOn: day })), day), null);
  assert.equal(read(replica(plan(1)), day)!.title, '');
});

test('a compact offline hint agrees with live recalculation after skips, rollover, leap day and a long break', () => {
  const a = mark(sample(1), day, 15);
  const b = editReadingBook(sample(2), stamp(day, 8), { finishedOn: day });
  const next = editReadingPlan(undefined, '2028-05-01', stamp(day, 10), { target: 4 });
  for (const source of [
    replica(plan(), a), replica(plan(2), a, b), replica(plan(1), a, b), replica(plan(), a, next),
    replica(plan(2), mark(book(1, null), day, 4)), replica(plan(2), a, book(2, null)),
    replica(plan(2), mark(sample(1), '2028-04-30', 298)), replica(plan(2)), replica(a),
  ]) {
    const page = source.get(readingKey(a))?.pending;
    const effectiveDay = page?.kind === 'book' && page.marks['2028-04-30'] ? '2028-04-30' : day;
    const hint = offlineStripCache(source);
    assert.ok(hint.length < 4096);
    assert.doesNotMatch(hint, /Volume 2|00000000-|author|edition|marks|copies|pending/);
    for (const when of [day, '2028-04-11', '2028-04-21', '2028-04-30', '2028-05-01', '2028-05-23',
      '2028-06-12', '2029-02-28', '2032-02-29', '2032-03-01']) {
      if (when < effectiveDay) continue;
      assert.deepEqual(offlineStrip(hint, when), read(source, when), when + ' ' + hint);
    }
  }
});

test('bad cached data fails closed and stays out of the library, account exchange and export', async () => {
  for (const s of [null, '', 'bad', '[]', '[null]', '{}', '[{"day":"2028-04-09"}]', 'x'.repeat(8200)]) {
    assert.equal(offlineStrip(s, day), null);
  }
  let batches = 0;
  const diskData = new Map<string, string>();
  const disk = {
    getAllKeys: async () => [...diskData.keys()],
    multiGet: async (keys: string[]) => keys.map(k => [k, diskData.get(k)!]),
    multiSet: async (pairs: [string, string][]) => {
      batches++;
      for (const [k, v] of pairs) diskData.set(k, v);
    },
  } as unknown as Parameters<typeof readingPages.loadBook>[1];
  const source = replica(plan(), sample(1));
  const key = offlineStripKey('a/b');
  await readingPages.writeBook('a/b', disk, new Map(), source);
  assert.equal(batches, 1);
  assert.equal(offlineStrip(diskData.get(key)!, day)!.title, 'Volume 1');
  assert.equal(diskData.has(offlineStripKey('a')), false);
  assert.equal(readingPages.matches(key), false);
  diskData.set(key, 'bad');
  const loaded = await readingPages.loadBook('a/b', disk);
  assert.deepEqual(exportReading(loaded), exportReading(source));
  assert.equal((await readingPages.loadBook('a', disk)).size, 0);
  await readingPages.writeBook('a/b', disk, loaded, loaded, new Set([readingKey(sample(1))]));
  const blocked = new Set<string>();
  const restarted = await readingPages.loadBook('a/b', disk, blocked);
  assert.equal(blocked.size, 1);
  const other = saveReading(restarted, undefined, sample(2));
  await readingPages.writeBook('a/b', disk, restarted, other);
  assert.equal(offlineStrip(diskData.get(key)!, day), null);
  await readingPages.writeBook('a/b', disk, other, other, new Set());
  assert.deepEqual(offlineStrip(diskData.get(key)!, day), read(other, day));
});
