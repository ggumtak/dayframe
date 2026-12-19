import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isReadingKey, readReading, readingKey, readingIsbn, READING_LIMITS, validReadingEdition } from '../packages/shared/reading.ts';
import { editReadingBook, editReadingPlan, newReadingBook, readingBook, readingLog } from '../packages/shared/readingEdits.ts';
import { book, edition, id, mark, plan, stamp } from './readingFixtures.ts';

const day = '2028-04-10';
const edit = stamp(day, 7);
const first = book();
const goal = plan();

test('reading keys fit the account RPC and bind each payload to one ID or month', () => {
  for (const page of [first, goal]) {
    const key = readingKey(page);
    assert.ok(key.length <= 128 && /^dayframe-[a-z0-9-]+(\/\d{4}-\d{2}-\d{2})?$/.test(key));
    assert.ok(isReadingKey(key));
    assert.deepEqual(readReading(key, JSON.parse(JSON.stringify(page))), page);
    for (const bad of [null, {}, { ...page, version: 2 }, { ...page, note: 'unsupported' }, { ...page, kind: 'unknown' }]) {
      assert.throws(() => readReading(key, bad));
    }
  }
  assert.throws(() => readReading(readingKey(goal), first));
  assert.throws(() => readReading(readingKey(book(2)), first));
  for (const key of ['dayframe-reading-v1-book-abc', 'dayframe-reading-v1-plan/2028-04-02',
    'dayframe-reading-v1-plan/2028-13-01', readingKey(first) + '/', 'dayframe-practices-v1', 'dayframe-wp-v1-program']) {
    assert.equal(isReadingKey(key), false);
  }
});

test('ISBNs are checked before canonicalizing and source fields must agree with the count', () => {
  assert.equal(readingIsbn('0-306-40615-2'), '9780306406157');
  assert.equal(readingIsbn('0-8044-2957-x'), '9780804429573');
  assert.equal(readingIsbn('979-11-0000-000-7'), '9791100000007');
  for (const bad of ['123', '0306406151', '9780306406156', '978030640615X', '9770000000003']) {
    assert.equal(readingIsbn(bad), null);
  }
  assert.ok(validReadingEdition(edition(null)));
  assert.ok(validReadingEdition({ ...edition(), pageSource: 'openlibrary', sourceId: 'OL11M' }));
  for (const bad of [
    { title: '' }, { title: ' ' }, { title: 'a'.repeat(201) }, { author: 'a'.repeat(121) }, { publisher: 'a'.repeat(101) },
    { title: 'a\0b' }, { author: '\ud900' }, { totalPages: 0 }, { totalPages: NaN }, { totalPages: 0.5 }, { totalPages: 100001 },
    { isbn13: '9780306406156' }, { totalPages: null }, { pageSource: 'ai' }, { pageSource: 'openlibrary', sourceId: 'OL11W' },
    { sourceId: 'unused' }, { future: true },
  ]) assert.equal(validReadingEdition({ ...edition(), ...bad }), false);
});

test('month overrides validate limits, IDs, shape and real days, including conflict copies', () => {
  for (const bad of [0, 51, -1, 1.2, Infinity]) {
    assert.throws(() => editReadingPlan(goal, goal.month, edit, { target: bad }));
    assert.throws(() => editReadingPlan(goal, goal.month, edit, { minimum: bad }));
  }
  const order = Array.from({ length: READING_LIMITS.order }, (_, i) => id(i));
  assert.ok(editReadingPlan(goal, goal.month, edit, { target: 50, minimum: 50, order }));
  for (const invalid of [[id(1), id(1)], ['id'], [...order, id(1000)]]) {
    assert.throws(() => editReadingPlan(goal, goal.month, edit, { order: invalid }));
  }
  assert.throws(() => editReadingPlan(goal, '2028-05-01', edit, { target: null }));
  assert.throws(() => editReadingPlan(undefined, goal.month, edit, {}));
  assert.throws(() => editReadingPlan(undefined, '2028-13-01', edit, { target: 2 }));
  for (const bad of [{ on: '2028-02-30' }, { op: 'bad' }, { extra: 4 }, { value: -1 }, {}]) {
    const target = { ...goal.target!, copies: [{ ...goal.target!.head, ...bad }] };
    assert.throws(() => readReading(readingKey(goal), { ...goal, target }));
  }
});

test('invalid marks, future edits, impossible dates, nested unknowns and inconsistent totals fail closed', () => {
  const b = mark(first, day, 100);
  const key = readingKey(b);
  for (const through of [-1, 301, 0.5, NaN]) assert.throws(() => mark(b, day, through));
  assert.throws(() => mark(b, '2028-04-31', 101));
  assert.throws(() => mark(b, '2028-04-11', 99));
  assert.throws(() => mark(b, '2028-04-11', 101, 2, day));
  assert.throws(() => readReading(key, { ...b, marks: { '2028-04-11': b.marks[day] } }));
  assert.throws(() => readReading(key, { ...b, finishedOn: { head: { ...edit, value: '2028-04-11' }, copies: [] } }));
  assert.throws(() => editReadingBook(b, edit, { edition: edition(99) }));
  assert.throws(() => editReadingBook(b, edit, { finishedOn: '2028-04-09' }));
  assert.throws(() => editReadingBook(b, edit, { finishedOn: '2028-04-11' }));
  assert.throws(() => editReadingBook(b, edit, { start: { initialPage: 101, startedOn: day } }));
  assert.throws(() => newReadingBook(id(5), edit, 1, edition(), { initialPage: 1, startedOn: null }));
  for (const bad of [{ marks: { constructor: b.marks[day] } }, { createdAt: -1 }, { marks: [] },
    { edition: { ...b.edition, extra: 1 } }, { shelf: { ...b.shelf, head: { ...edit, value: 'finished' } } },
    { start: { ...b.start, head: { ...edit, value: { initialPage: 0, startedOn: '2028-04-12' } } } }]) {
    assert.throws(() => readReading(key, { ...b, ...bad }));
  }
});

test('reading pages cap dated checkpoints, alternatives and serialized size independently', () => {
  const b = mark(first, day, 1);
  const key = readingKey(b);
  const marks = Object.fromEntries(Array.from({ length: READING_LIMITS.marks }, (_, i) =>
    [new Date(Date.UTC(2025, 3, i + 1)).toISOString().slice(0, 10), b.marks[day]]));
  assert.ok(readReading(key, { ...b, marks }));
  assert.throws(() => readReading(key, { ...b, marks: { ...marks, [day]: b.marks[day] } }));
  const copies = Array.from({ length: READING_LIMITS.copies }, (_, i) => ({ ...stamp(day, 1000 + i), value: i }));
  const cell = { ...b.marks[day], copies };
  assert.ok(readReading(key, { ...b, marks: { [day]: cell } }));
  assert.throws(() => readReading(key, { ...b, marks: { [day]: { ...cell, copies: [...copies, { ...edit, value: 3 }] } } }));
  const large = Object.fromEntries(Object.keys(marks).map(date => [date, cell]));
  assert.throws(() => readReading(key, { ...b, marks: large }));
});

test('bookmarks split and rejoin deltas on backdating, correction and explicit removal', () => {
  const started = newReadingBook(id(1), edit, 1, edition(), { startedOn: '2028-03-30', initialPage: 20 });
  const later = mark(started, day, 90);
  const split = mark(later, '2028-04-04', 60, 101, day);
  assert.deepEqual(readingLog(split).map(e => e.pages), [40, 30]);
  assert.deepEqual(readingLog(mark(split, '2028-04-04', 50, 102, day)).map(e => e.pages), [30, 40]);
  assert.deepEqual(readingLog(mark(split, '2028-04-04', null, 103, day)), readingLog(later));
  assert.equal(readingBook(later).currentPage, 90);
  assert.equal(readingBook(later).startedOn, '2028-03-30');
  assert.equal(readingBook(first).status, 'queued');
  assert.equal(readingBook(mark(first, day, 300)).status, 'reading');
  const finished = editReadingBook(later, edit, { finishedOn: day });
  assert.equal(readingBook(finished).status, 'finished');
  assert.equal(readingBook(finished).currentPage, 90);
  assert.equal(readingBook(editReadingBook(finished, edit, { shelf: 'removed' })).status, 'removed');
});
