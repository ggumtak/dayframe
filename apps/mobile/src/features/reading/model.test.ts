import assert from 'node:assert/strict';
import { test } from 'node:test';

import { book, edition, id, mark, plan, stamp } from '../../../../../tests/readingFixtures.ts';
import {
  bookProgress, editReadingBook, editReadingPlan, finishEvent, moveBookmark, type ReadingBookPage, type ReadingPage,
  readingKey, readingView, readReading, READING_LIMITS, saveChanges,
} from './model.ts';
import { readingChoices } from './review.ts';
import { ReadingChanged, type ReadingReplica, saveReading } from './state.ts';

const day = '2028-04-10';
const snapshot = (...pages: ReadingPage[]) => pages.reduce<ReadingReplica>((r, page) =>
  saveReading(r, undefined, page), new Map());
const shelf = (b: ReadingBookPage, shelf: 'removed' | 'paused') => editReadingBook(b, stamp(day, 101), { shelf });
const finish = (b: ReadingBookPage) => editReadingBook(b, stamp(day, 120), { finishedOn: day });

test('a memoized reading view isolates paused, finished and removed runs and honors the active order', () => {
  const goal = editReadingPlan(plan(), '2028-04-01', stamp(day, 102), { order: [id(2), id(1)] });
  const source = snapshot(goal, book(), book(2), shelf(book(3), 'paused'), shelf(book(4), 'removed'), finish(book(5)));
  const view = readingView(source, day);
  assert.strictEqual(readingView(source, day), view);
  assert.deepEqual(view.active.map(b => b.id), [id(2), id(1)]);
  assert.deepEqual(view.paused.map(b => b.id), [id(3)]);
  assert.deepEqual(view.finished.map(b => b.id), [id(5)]);
  assert.equal(view.recent, undefined);
  assert.equal(readingView(source, '2028-05-01').recent!.id, id(2));
});

test('a retroactive correction uses the dated bookmark and the nearest nondeleted positions', () => {
  const first = editReadingBook(book(), stamp(day, 200), { start: { initialPage: 17, startedOn: '2028-04-01' } });
  const b = mark(mark(mark(first, '2028-04-04', 29), '2028-04-05', null), '2028-04-09', 80);
  const { lower, atDate, upper } = bookProgress(b, '2028-04-04');
  assert.deepEqual([lower, atDate, upper], [17, 29, 80]);
  const interval = bookProgress(b, '2028-04-06');
  assert.deepEqual([interval.lower, interval.atDate, interval.upper], [29, 29, 80]);
  assert.deepEqual(bookProgress(b, day), { atDate: 80, currentPage: 80, totalPages: 300, lower: 80, upper: 300, next: undefined });
  assert.equal(bookProgress(book(2, null), day).upper, null);
});

test('only an actual new finish can cheer, with one combined event on the monthly transition', () => {
  const first = book(), second = book(2);
  const before = snapshot(plan(2), first, second);
  const change = [{ before: first, after: finish(first) }];
  const after = saveChanges(before, change);
  assert.equal(finishEvent(before, before, day, change), undefined);
  assert.equal(finishEvent(before, after, day, []), undefined);
  assert.equal(finishEvent(before, after, day, change)?.reached, false);
  assert.equal(finishEvent(before, after, day, [{ ...change[0], resolving: ['finishedOn'] }]), undefined);
  assert.equal(finishEvent(after, after, day, change), undefined);
  const last = [{ before: second, after: finish(second) }];
  const done = saveChanges(after, last);
  assert.deepEqual(finishEvent(after, done, day, last), { title: edition().title, reached: true, count: 2 });
  assert.equal(finishEvent(done, done, day, last), undefined);
  assert.throws(() => saveChanges(done, last), ReadingChanged);
  const bookmark = [{ before: second, after: mark(second, day, 300) }];
  assert.equal(finishEvent(after, saveChanges(after, bookmark), day, bookmark), undefined);
});

test('a deliberate field decision releases only that conflict, and cannot consume a later incoming copy', () => {
  const b = mark(book(), day, 55);
  b.marks[day].copies.push({ ...stamp(day, 14), value: 40 });
  b.edition.copies.push({ ...stamp(day, 15), value: edition(32) });
  const source = snapshot(b);
  const view = readingView(source, day);
  assert.deepEqual(view.conflicts.map(c => c.field), ['edition', day]);
  const choices = readingChoices(b, day);
  assert.deepEqual(choices.map(c => c.value), [55, 40]);
  const write = choices[1].select(stamp(day, 16));
  assert.throws(() => saveChanges(source, [{ ...write, resolving: [] }]), ReadingChanged);
  assert.throws(() => readingChoices(b, 'edition')[1].select(stamp(day, 17)));
  const updated = saveChanges(source, [write]);
  assert.deepEqual(readingView(updated, day).conflicts.map(c => c.field), ['edition']);
  assert.equal(readingView(updated, day).books.get(b.id)!.marks[day].head.value, 40);
  const newer = structuredClone(b);
  newer.marks[day].copies.push({ ...stamp(day, 18), value: 44 });
  assert.throws(() => saveChanges(snapshot(newer), [write]), ReadingChanged);
});

test('conflict review can restore nulls, paused books and each independent month setting', () => {
  const b = mark(book(), day, 77);
  const alt = stamp(day, 19);
  b.shelf.copies.push({ ...alt, value: 'paused' });
  b.start.copies.push({ ...alt, value: { startedOn: day, initialPage: 12 } });
  b.finishedOn.copies.push({ ...alt, value: day });
  b.marks[day].copies.push({ ...alt, value: null });
  const p = editReadingPlan(plan(), '2028-04-01', stamp(day, 20), { minimum: 4, order: [b.id] });
  p.minimum!.copies.push({ ...alt, value: 8 });
  p.target!.copies.push({ ...alt, value: null });
  p.order!.copies.push({ ...alt, value: [] });
  let current = snapshot(b, p);
  let n = 200;
  while (readingView(current, day).conflicts.length) {
    const { page, field } = readingView(current, day).conflicts[0];
    current = saveChanges(current, [readingChoices(page, field)[1].select(stamp(day, n++))]);
    assert.ok(n < 210);
  }
  const view = readingView(current, day);
  assert.equal(n, 207);
  assert.equal(view.summary, null);
  assert.equal(view.books.get(b.id)!.shelf.head.value, 'paused');
  assert.equal(view.books.get(b.id)!.marks[day].head.value, null);
  assert.equal(view.plans[0].minimum!.head.value, 8);
});

test('oversized histories have a distinct, retriable read failure and the original page remains untouched', () => {
  const b = book(1, 10000);
  for (let i = 0; i <= READING_LIMITS.marks; i++) {
    const date = new Date(Date.UTC(2028, 3, 1 + i)).toISOString().slice(0, 10);
    b.marks[date] = { head: { ...stamp(date, 1000 + i), value: i }, copies: [] };
  }
  assert.throws(() => readReading(readingKey(b), b), RangeError);
  assert.equal(Object.keys(b.marks).length, READING_LIMITS.marks + 1);
  delete b.marks['2028-04-01'];
  assert.equal(readReading(readingKey(b), b), b);
  for (const [date, cell] of Object.entries(b.marks)) cell.copies.push({ ...stamp(date, 99999), value: 0 });
  assert.throws(() => readReading(readingKey(b), b), RangeError);
});

test('quick steps add up from the saved page, stay inside the book and its days, and keep every other field', () => {
  const first = mark(book(), '2028-04-09', 7);
  const before = snapshot(plan(), first, book(2));
  let n = 300;
  const at = (r: ReadingReplica) => bookProgress(readingView(r, day).books.get(id(1))!, day).atDate;
  const step = (r: ReadingReplica, by: number) => moveBookmark(r, id(1), day, stamp(day, n++), page => page + by);
  const after = [10, 10, 1, -10].reduce(step, before);
  assert.equal(at(after), 18);
  const saved = readingView(after, day).books.get(id(1))!;
  assert.deepEqual({ ...saved, marks: { ...saved.marks, [day]: undefined } }, { ...first, marks: { ...first.marks, [day]: undefined } });
  assert.equal(saved.marks['2028-04-09'].head.value, 7);
  // Yesterday's record is the floor and the last page the ceiling. The last page does not finish the book.
  const low = step(after, -100);
  assert.equal(at(low), 7);
  // Back where the day began, nothing was read today: no record of 0 pages stays behind.
  assert.equal(readingView(low, day).books.get(id(1))!.marks[day].head.value, null);
  assert.equal(at(step(low, 1)), 8);
  assert.strictEqual(step(low, -1), low);
  const end = step(after, 1000);
  assert.equal(at(end), 300);
  assert.equal(readingView(end, day).books.get(id(1))!.finishedOn.head.value, null);
  assert.strictEqual(step(end, 1), end);
  assert.equal(bookProgress(readingView(moveBookmark(before, id(1), day, stamp(day, 400), () => 67), day).books.get(id(1))!, day).atDate, 67);
});

test('a step never touches a book that was finished, paused or removed meanwhile, or a page in conflict', () => {
  for (const page of [finish(book()), shelf(book(), 'paused'), shelf(book(), 'removed')]) {
    assert.throws(() => moveBookmark(snapshot(page), id(1), day, stamp(day, 300), n => n + 1), ReadingChanged);
  }
  assert.throws(() => moveBookmark(snapshot(), id(1), day, stamp(day, 300), n => n + 1), ReadingChanged);
  const torn = mark(book(), day, 20);
  torn.marks[day].copies.push({ ...stamp(day, 301), value: 30 });
  assert.throws(() => moveBookmark(snapshot(torn), id(1), day, stamp(day, 302), n => n + 1), ReadingChanged);
});
