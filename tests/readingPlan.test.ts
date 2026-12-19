import assert from 'node:assert/strict';
import { test } from 'node:test';

import { editReadingPlan, readingBook } from '../packages/shared/readingEdits.ts';
import { readingMonth } from '../packages/shared/readingMonth.ts';
import { firstReadingMonth, mostRecentReading, readingGoalEdits, toReadingPage } from '../packages/shared/readingPlan.ts';
import { book, id, mark, plan, stamp } from './readingFixtures.ts';

test('first-month suggestion rounds up the inclusive fraction of this calendar month', () => {
  for (const [day, target, suggested, nextMonth] of [
    ['2028-04-01', 4, 4, '2028-05-01'],
    ['2028-04-16', 4, 2, '2028-05-01'],
    ['2028-04-25', 4, 1, '2028-05-01'],
    ['2028-02-15', 2, 2, '2028-03-01'],
    ['2027-02-15', 2, 1, '2027-03-01'],
    ['2028-02-29', 4, 1, '2028-03-01'],
    ['2028-12-31', 1, 1, '2029-01-01'],
    ['2028-12-31', 50, 2, '2029-01-01'],
  ] as const) {
    assert.deepEqual(firstReadingMonth(target, day),
      { month: day.slice(0, 7) + '-01', nextMonth, suggested }, day);
  }
  for (const n of [0, 51, 1.2, NaN]) assert.throws(() => firstReadingMonth(n, '2028-01-01'));
  assert.throws(() => firstReadingMonth(2, '2027-02-29'));
});

test('prorating restores the full recurring goal next month, full choice never creates a second row', () => {
  const date = '2028-04-25';
  for (const prorate of [true, false]) {
    const edits = readingGoalEdits([], stamp(date, 1), { target: 4, minimum: 7 }, prorate);
    assert.equal(edits.length, prorate ? 2 : 1);
    for (const [date, expected] of [['2028-04-25', prorate ? 1 : 4], ['2028-05-01', 4], ['2029-01-01', 4]] as const) {
      const { goal } = readingMonth(edits, date)!;
      assert.deepEqual([goal.targetBooks, goal.minimumPages], [expected, 7]);
    }
  }
  assert.equal(readingGoalEdits([], stamp('2028-04-01', 2), { target: 4 }, true).length, 1);
});

test('a starter goal preserves unrelated future settings and refuses to replace an existing target or stop', () => {
  const on = stamp('2028-04-25', 5);
  const next = editReadingPlan(undefined, '2028-05-01', on, { order: [id(2), id(1)], minimum: 8 });
  const edits = readingGoalEdits([next], on, { target: 4 }, true);
  assert.equal(edits[1].order, next.order);
  assert.equal(edits[1].minimum, next.minimum);
  for (const n of [null, 2]) {
    const future = editReadingPlan(next, next.month, on, { target: n });
    assert.throws(() => readingGoalEdits([future], on, { target: 4 }, true));
    assert.equal(readingGoalEdits([future], on, { target: 4 }, false).length, 1);
  }
});

test('percentage is an input method only, rounded to a real page and never the final page before 100%', () => {
  for (const [raw, total, expected] of [
    ['0', 320, 0], ['0.5', 300, 2], ['25', 320, 80], ['33,3', 300, 100], ['99.99', 10, 9],
    ['99.9', 1, 0], ['100.0', 10, 10], ['100.01', 10, null], ['0', null, null], ['100', null, null],
    ['-1', 200, null], ['1e1', 100, null], ['9.123', 400, null], ['', 500, null],
  ] as const) assert.equal(toReadingPage('percent', raw, 40, total), expected, raw);
  assert.equal(toReadingPage('through', '90', 50, null), 90);
  assert.equal(toReadingPage('more', '90', 50, null), 140);
  assert.equal(toReadingPage('more', '90', 50, 120), null);
  assert.equal(toReadingPage('through', '100001', 0, null), null);
  assert.equal(toReadingPage('through', '1.5', 0, 20), null);
});

test('two simultaneous reads have one quota, a recency-selected bookmark, and deterministic legacy ties', () => {
  const date = '2028-04-02';
  const first = mark(book(1), date, 4, 1);
  const second = mark(book(2), date, 9, 2);
  const pages = [plan(2), first, second];
  const summary = readingMonth(pages, date)!;
  assert.equal(readingBook(first).status, 'reading');
  assert.equal(readingBook(second).status, 'reading');
  assert.deepEqual([summary.target, summary.creditedPages, summary.left], [21, 13, 8]);
  const books = new Map([[second.id, second], [first.id, first]]);
  assert.equal(mostRecentReading(summary, books), first);
  assert.equal(mostRecentReading({ ...summary, queue: [second.id, first.id] }, books), second);
  const prior = mark(book(1), '2028-04-01', 2);
  books.set(first.id, prior);
  assert.equal(mostRecentReading(summary, books), second);
  books.set(second.id, mark(second, date, null, 8));
  assert.equal(mostRecentReading(summary, books), prior);
});
