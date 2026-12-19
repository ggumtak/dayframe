import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ReadingBookPage, ReadingPage } from '../../../../../packages/shared/reading.ts';
import { editReadingBook, editReadingPlan, readingBook, readingLog } from '../../../../../packages/shared/readingEdits.ts';
import { book, edition, id, mark, plan, stamp } from '../../../../../tests/readingFixtures.ts';

import { mergeReading } from './merge.ts';
import {
  exportReading, importReading, ReadingChanged, readingConflicts, readingKey, readingPage, readingPages,
  readingValues, receiveReading, saveReading, type ReadingReplica,
} from './state.ts';

const day = '2028-04-10';
const later = '2028-04-11';
const original = book();
const key = readingKey(original);
const incoming = (page: ReadingPage, revision = 2) => ({ record_key: readingKey(page), revision, payload: page });
const synced = (page: ReadingPage): ReadingReplica => receiveReading(new Map(), [incoming(page, 1)], new Map());
const withEdit = (initial: ReadingPage, edited: ReadingPage) => saveReading(synced(initial), initial, edited);
function converge(local: ReadingBookPage, remote: ReadingBookPage, initial = original): ReadingBookPage {
  const a = receiveReading(withEdit(initial, local), [incoming(remote)], new Map());
  const merged = readingPage(a, key);
  assert.ok(merged?.kind === 'book');
  assert.deepEqual(merged, mergeReading(initial, remote, local));
  const acknowledged = receiveReading(a, [incoming(merged, 3)], new Map());
  assert.equal(acknowledged.get(key)?.pending, undefined);
  assert.deepEqual(readingValues(acknowledged), [merged]);
  return merged;
}

test('distinct days, bookmark and edition changes merge without summing absolute positions', () => {
  const a = mark(original, day, 60, 10);
  const b = editReadingBook(original, stamp(later, 11), {
    mark: { day: later, through: 100 }, edition: { ...edition(320), title: '수정 제목' },
  });
  const merged = converge(a, b);
  assert.deepEqual(readingLog(merged).map(row => row.pages), [60, 40]);
  assert.equal(readingBook(merged).totalPages, 320);
  assert.deepEqual(readingConflicts(merged), []);
  assert.deepEqual(readingLog(a).map(row => row.pages), [60]);
  assert.deepEqual(readingLog(b).map(row => row.pages), [100]);
});

test('concurrent advances keep the greater bookmark and the losing position once, even after redelivery', () => {
  const a = mark(original, day, 60, 11);
  const b = mark(original, day, 100, 10);
  const merged = converge(a, b);
  assert.equal(readingBook(merged).currentPage, 100);
  assert.deepEqual(merged.marks[day].copies, [a.marks[day].head]);
  assert.deepEqual(mergeReading(original, a, merged), merged);
  const sameValue = converge(a, mark(original, day, 60, 12));
  assert.deepEqual(readingConflicts(sameValue), []);
});

test('corrections and deletions survive stale advances, unrelated changes and restarts', () => {
  const initial = mark(original, day, 50);
  const forward = mark(initial, day, 80, 101);
  const corrected = mark(initial, day, 45, 102);
  const removed = mark(initial, day, null, 103);
  assert.equal(readingBook(converge(corrected, forward, initial)).currentPage, 45);
  const merged = converge(removed, forward, initial);
  assert.deepEqual(readingLog(merged), []);
  assert.deepEqual(merged.marks[day].copies, [forward.marks[day].head]);
  const local = synced(merged);
  const edited = saveReading(local, merged, mark(merged, later, 105, 200));
  assert.deepEqual(readingConflicts(readingPage(edited, key)!), [day]);
  const restored = mark(merged, day, 80, 204);
  assert.throws(() => saveReading(local, merged, restored), ReadingChanged);
  const resolved = saveReading(local, merged, restored, [day]);
  const after = receiveReading(resolved, [incoming(mark(merged, later, 90, 210))], new Map());
  assert.deepEqual(readingConflicts(readingPage(after, key)!), []);
  assert.deepEqual(readingPage(after, key), mark(restored, later, 90, 210));
});

test('removal wins over pause, retaining progress and the alternate shelf for explicit recovery', () => {
  const removed = editReadingBook(original, stamp(later, 14), { shelf: 'removed' });
  const paused = editReadingBook(mark(original, day, 28), stamp(later, 15), { shelf: 'paused' });
  const merged = converge(removed, paused);
  assert.equal(readingBook(merged).status, 'removed');
  assert.equal(readingBook(merged).currentPage, 28);
  assert.deepEqual(readingConflicts(merged), ['shelf']);
  assert.deepEqual(merged.shelf.copies, [paused.shelf.head]);
  assert.throws(() => saveReading(synced(merged), original, paused), ReadingChanged);
});

test('concurrent edition or finish choices preserve whole coherent alternatives', () => {
  const a = editReadingBook(original, stamp(day, 10), { edition: edition(210), finishedOn: day });
  const b = editReadingBook(original, stamp(later, 11), { edition: edition(230), finishedOn: later });
  const merged = converge(a, b);
  assert.deepEqual(readingConflicts(merged), ['edition', 'finishedOn']);
  assert.deepEqual(merged.edition.copies, [a.edition.head]);
  assert.deepEqual(merged.finishedOn.copies, [a.finishedOn.head]);
  assert.equal(merged.finishedOn.head.value, later);
});

test('individually valid but incompatible positions keep the accepted timeline and recover the edit as a copy', () => {
  const short = editReadingBook(original, stamp(day, 80), { edition: edition(200) });
  const advanced = mark(original, later, 230, 81);
  const result = receiveReading(withEdit(original, short), [incoming(advanced)], new Map());
  const merged = readingPage(result, key) as ReadingBookPage;
  assert.equal(readingBook(merged).currentPage, 230);
  assert.equal(readingBook(merged).totalPages, 300);
  assert.deepEqual(merged.edition.copies, [short.edition.head]);
  for (const remote of [short, mark(original, day, 240, 82), editReadingBook(original, stamp(day, 83), { finishedOn: day })]) {
    const other = receiveReading(withEdit(original, advanced), [incoming(remote)], new Map());
    const accepted = readingPage(other, key) as ReadingBookPage;
    assert.equal(accepted.marks[later].head.value, null);
    assert.deepEqual(accepted.marks[later].copies, [advanced.marks[later].head]);
    assert.deepEqual(readingLog(accepted), readingLog(remote));
  }
});

test('plan overrides on different devices merge independently and concurrent disable wins', () => {
  const base = plan(2);
  const a = editReadingPlan(base, base.month, stamp(day, 20), { target: null, order: [id(1)] });
  const b = editReadingPlan(base, base.month, stamp(day, 21), { target: 4, minimum: 8 });
  const result = receiveReading(withEdit(base, a), [incoming(b)], new Map());
  const merged = readingPage(result, readingKey(base));
  assert.ok(merged?.kind === 'plan');
  assert.equal(merged.target?.head.value, null);
  assert.deepEqual(merged.target?.copies, [b.target!.head]);
  assert.deepEqual(merged.order, a.order);
  assert.deepEqual(merged.minimum, b.minimum);
  assert.deepEqual(mergeReading(base, b, a), merged);
});

test('stale editors, implicit checkpoint loss and conflicting operation IDs are rejected', () => {
  const prior = mark(original, day, 100, 20);
  const local = synced(prior);
  assert.throws(() => saveReading(local, undefined, prior), ReadingChanged);
  assert.throws(() => saveReading(local, prior, original), ReadingChanged);
  assert.throws(() => saveReading(local, prior, mark(prior, day, 110, 20)), ReadingChanged);
  assert.throws(() => saveReading(local, prior, book(2)), ReadingChanged);
  assert.throws(() => saveReading(local, prior, { ...prior, createdAt: 22 }), ReadingChanged);
  assert.equal(saveReading(local, prior, prior), local);
  const draft = mark(prior, day, 80, 22);
  const saved = saveReading(local, prior, draft);
  draft.marks[day].head.value = 1000;
  assert.equal((readingPage(saved, key) as ReadingBookPage).marks[day].head.value, 80);
  const fromOldRevision = receiveReading(saved, [incoming(original, 1)], new Map());
  assert.deepEqual(readingPage(fromOldRevision, key), readingPage(saved, key));
});

test('an in-flight undo survives a successful reply, a lost reply or a restart', async () => {
  const sent = mark(original, day, 20, 10);
  const undo = mark(sent, day, null, 12);
  const submitted = new Map([[key, { key, value: sent, revision: 1 }]]);
  const before = withEdit(original, sent);
  const edited = saveReading(before, sent, undo);
  const during = readingPages.duringExchange(before, edited, submitted);
  assert.deepEqual(during.get(key)?.unconfirmed, sent);
  const diskData = new Map<string, string>();
  const disk = {
    getAllKeys: async () => [...diskData.keys()],
    multiGet: async (keys: string[]) => keys.map(k => [k, diskData.get(k)!]),
    multiSet: async (pairs: [string, string][]) => pairs.forEach(([k, v]) => diskData.set(k, v)),
  } as unknown as Parameters<typeof readingPages.loadBook>[1];
  await readingPages.writeBook('test', disk, before, during);
  const restarted = await readingPages.loadBook('test', disk);
  for (const row of [receiveReading(edited, [incoming(sent)], submitted), receiveReading(restarted, [incoming(sent)], new Map())]) {
    assert.deepEqual(row.get(key), { base: sent, revision: 2, pending: undo });
    assert.deepEqual(receiveReading(row, [incoming(undo, 3)], new Map()).get(key), { base: undo, revision: 3 });
  }
});

test('a merge over the copy limit is quarantined with pending work intact, independent rows still download', () => {
  const remote = mark(original, day, 80, 200);
  remote.marks[day].copies = Array.from({ length: 8 }, (_, i) => ({ ...stamp(day, 300 + i), value: i + 1 }));
  const local = withEdit(original, mark(original, day, 90, 210));
  const blocked = new Set<string>();
  const after = receiveReading(local, [incoming(remote), incoming(plan())], new Map(), blocked);
  assert.deepEqual([...blocked], [key]);
  assert.equal(local.get(key), after.get(key));
  assert.deepEqual(readingPage(after, readingKey(plan())), plan());
  assert.throws(() => receiveReading(local, [incoming(remote)], new Map()));
});

test('backups restore missing runs once, never replace an existing or unseen server row, and contain no sync envelope', () => {
  const active = mark(original, day, 120);
  const removed = editReadingBook(original, stamp(day, 50), { shelf: 'removed' });
  const file = exportReading(withEdit(original, active));
  assert.deepEqual(JSON.parse(file[key]), active);
  assert.deepEqual(exportReading(importReading(new Map(), key, file[key])), file);
  for (const [a, b] of [[active, removed], [removed, active], [plan(1), plan(3)]]) {
    const name = readingKey(a);
    const here = synced(a);
    const raw = JSON.stringify(b);
    assert.equal(importReading(here, name, raw), here);
    const imported = importReading(new Map(), name, raw);
    const account = receiveReading(imported, [incoming(a)], new Map());
    assert.deepEqual(readingPage(account, name), a);
    assert.equal(account.get(name)?.pending, undefined);
  }
  const imported = importReading(new Map(), key, file[key]);
  const edited = saveReading(imported, active, mark(active, later, 170, 400));
  const account = receiveReading(edited, [incoming(removed)], new Map());
  assert.equal((readingPage(account, key) as ReadingBookPage).marks[later].head.value, 170);
  assert.equal((readingPage(account, key) as ReadingBookPage).shelf.head.value, 'removed');
});
