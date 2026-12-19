import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';

import { calculatePace, type PaceInput } from '../packages/shared/pacing.ts';
import { editReadingBook, editReadingPlan, newReadingBook, readingLog } from '../packages/shared/readingEdits.ts';
import { readingDay, readingMonth } from '../packages/shared/readingMonth.ts';
import { book, edition, id, mark, plan, stamp } from './readingFixtures.ts';

const start = '2028-04-21';
const today = '2028-04-22';
const tenDays = plan(1, start);
const first = book(1, 300, start);
const settings: PaceInput = {
  initial: 300, remainingAtStartOfDay: 300, doneToday: 0, days: 10, elapsed: 0, minimum: 5, maximum: 60,
};

for (const [name, elapsed, remaining, done, required, target, left, status] of [
  ['first day', 0, 300, 0, 30, 30, 30, 'onTrack'],
  ['partial day', 0, 300, 10, 30, 30, 20, 'onTrack'],
  ['ahead', 1, 240, 0, 27, 27, 27, 'onTrack'],
  ['one miss', 1, 300, 0, 34, 34, 34, 'caution'],
  ['just under a day behind', 1, 300, 1, 34, 34, 33, 'onTrack'],
  ['two misses', 2, 300, 0, 38, 38, 38, 'caution'],
  ['three misses', 3, 300, 0, 43, 43, 43, 'behind'],
  ['recovery', 3, 300, 61, 43, 43, 0, 'onTrack'],
  ['last day', 9, 120, 0, 120, 45, 45, 'behind'],
  ['extra reading', 9, 120, 120, 120, 45, 0, 'onTrack'],
  ['daily minimum', 1, 10, 0, 2, 5, 5, 'onTrack'],
  ['short suffix', 1, 3, 0, 1, 3, 3, 'onTrack'],
  ['done', 9, 0, 0, 0, 0, 0, 'onTrack'],
] as const) {
  test('unit-independent pace · ' + name, () => {
    const pace = calculatePace({ ...settings, remainingAtStartOfDay: remaining, elapsed, doneToday: done });
    assert.deepEqual(pace, { required, target, left, status, daysLeft: 10 - elapsed, cap: 45, capped: required > 45 });
  });
}

test('pace caps the recommendation, reports the real rate, and supports other units and elapsed windows', () => {
  const large = calculatePace({ ...settings, initial: 900, remainingAtStartOfDay: 900 });
  assert.deepEqual(large, { required: 90, target: 60, left: 60, daysLeft: 10, cap: 60, capped: true, status: 'behind' });
  const words = calculatePace({ ...settings, initial: 8000, remainingAtStartOfDay: 8000, maximum: 2000, elapsed: 10 });
  assert.equal(words.daysLeft, 1);
  assert.equal(words.target, 1200);
  assert.equal(words.required, 8000);
  for (const invalid of [{ days: 0 }, { initial: 1 }, { minimum: 61 }, { elapsed: -1 }, { doneToday: NaN }, { maximum: 0 }]) {
    assert.throws(() => calculatePace({ ...settings, ...invalid }));
  }
});

test('dawn rate stays fixed during today and missed days redistribute exactly once', () => {
  const partial = mark(first, start, 10);
  assert.equal(readingMonth([tenDays, partial], start)?.target, 30);
  assert.equal(readingMonth([tenDays, partial], start)?.left, 20);
  const summary = readingMonth([tenDays, partial], today)!;
  assert.equal(summary.kind, 'reading');
  assert.equal(summary.target, 33);
  assert.equal(summary.pagesToday, 0);
  assert.equal(summary.daysLeft, 9);
  assert.equal(summary.remainingPages, 290);
  assert.deepEqual(summary.allocations, [{ bookId: id(1), fromPage: 10, throughPage: 43 }]);
  assert.equal(readingMonth([tenDays, first], '2028-04-24')?.status, 'behind');
  const late = readingMonth([tenDays, mark(first, today, 180)], '2028-04-30')!;
  assert.equal(late.target, 45);
  assert.equal(late.pace?.required, 120);
  assert.equal(late.pace?.capped, true);
});

test('ordered books share a single rounding step and an allocation can cross editions', () => {
  const small = book(2, 5, start);
  const large = book(1, 296, start);
  const extra = book(3, 700, start);
  const ordered = editReadingPlan(tenDays, tenDays.month, stamp(start, 2), { order: [small.id], target: 2 });
  const round = readingMonth([small, large, extra, ordered], start)!;
  assert.equal(round.initialPages, 301);
  assert.equal(round.target, 31);
  assert.deepEqual(round.allocations, [
    { bookId: small.id, fromPage: 0, throughPage: 5 },
    { bookId: large.id, fromPage: 0, throughPage: 26 },
  ]);
  const done = editReadingBook(small, stamp(start, 33), { finishedOn: start, mark: { day: start, through: 5 } });
  const next = readingMonth([extra, ordered, large, done], start)!;
  assert.deepEqual(next.finishedBookIds, [small.id]);
  assert.deepEqual(next.queue, [large.id]);
  assert.equal(next.left, 26);
  assert.equal(next.target, 31);
  assert.equal(next.pagesToday, 5);
  assert.equal(readingMonth([ordered, large, done], today)?.target, 33);
});

test('partial queue reserves a stable fraction of the month, never a guessed page count', () => {
  const pages = [plan(4), book(1, 200), book(2, 250)];
  const partial = readingMonth(pages, '2028-04-01')!;
  assert.equal(partial.missingBooks, 2);
  assert.equal(partial.initialPages, 450);
  assert.equal(partial.windowDays, 15);
  assert.equal(partial.target, 30);
  const late = readingMonth(pages, '2028-04-03')!;
  assert.equal(late.pace?.daysLeft, 13);
  assert.equal(late.target, 35);
  assert.equal(readingMonth(pages, '2028-04-25')?.pace?.daysLeft, 1);
  const unknown = book(3, null, '2028-04-03');
  const updated = readingMonth([...pages, unknown], '2028-04-03')!;
  assert.equal(updated.windowDays, 14);
  assert.equal(updated.missingBooks, 1);
  assert.deepEqual(updated.unknownBookIds, [unknown.id]);
  const complete = readingMonth([...pages, editReadingBook(unknown, stamp(start, 8), { edition: edition(50) }),
    book(4, 20, start)], start)!;
  assert.equal(complete.windowDays, 10);
  assert.equal(complete.initialPages, 520);
  assert.equal(complete.target, 52);
});

test('no book and no total are distinct, editable states without a fictional pace', () => {
  assert.equal(readingMonth([first], today), null);
  assert.equal(readingMonth([tenDays], today)?.status, 'chooseBook');
  const missing = mark(book(1, null, start), today, 2);
  const fallback = readingMonth([tenDays, missing], today)!;
  assert.equal(fallback.status, 'unknownTotal');
  assert.equal(fallback.pace, null);
  assert.equal(fallback.target, 5);
  assert.equal(fallback.left, 3);
  const paused = editReadingBook(first, stamp(today, 7), { shelf: 'paused' });
  assert.equal(readingMonth([tenDays, paused], today)?.status, 'chooseBook');
  const completed = editReadingBook(missing, stamp(today, 8), { finishedOn: today });
  assert.equal(readingMonth([tenDays, completed], today)?.status, 'complete');
});

test('total correction replans from the old bookmark and never invents a finish or page delta', () => {
  const done = mark(first, start, 300);
  assert.equal(readingMonth([tenDays, done], start)?.status, 'confirmFinish');
  assert.equal(readingMonth([tenDays, done], today)?.status, 'confirmFinish');
  const corrected = editReadingBook(done, stamp(today, 17), { edition: edition(390) });
  const next = readingMonth([tenDays, corrected], today)!;
  assert.equal(next.anchor, today);
  assert.equal(next.initialPages, 90);
  assert.equal(next.target, 10);
  assert.equal(next.pagesToday, 0);
  assert.deepEqual(readingLog(corrected), readingLog(done));
  assert.throws(() => editReadingBook(done, stamp(today, 18), { edition: edition(299) }));
  const renamed = editReadingBook(first, stamp(today, 19), { edition: { ...edition(), title: '다른 제목' } });
  assert.equal(readingMonth([tenDays, renamed], today)?.target, 34);
});

test('skipped appendices and unknown totals cannot silently pay down a different book', () => {
  const almost = mark(first, start, 270);
  const finished = editReadingBook(almost, stamp(today, 14), { finishedOn: today, mark: { day: today, through: 272 } });
  const remaining = book(2, 268, start);
  const unknown = mark(book(3, null, start), today, 8);
  const summary = readingMonth([plan(3, start), remaining, finished, unknown], today)!;
  assert.equal(summary.pagesToday, 10);
  assert.equal(summary.creditedPages, 2);
  assert.equal(summary.remainingPages, 268);
  assert.equal(summary.left, summary.target - 2);
  assert.equal(summary.allocations[0].throughPage, summary.left);
});

test('a backdated edit changes the dawn balance and status without moving today’s bookmark', () => {
  const logged = mark(first, today, 60);
  const corrected = mark(logged, start, 40, 102, today);
  assert.equal(readingMonth([tenDays, logged], today)?.pagesToday, 60);
  const summary = readingMonth([tenDays, corrected], today)!;
  assert.equal(summary.pagesToday, 20);
  assert.equal(summary.target, 29);
  assert.equal(summary.left, 9);
  assert.equal(summary.remainingPages, 240);
  assert.deepEqual(summary.allocations, [{ bookId: first.id, fromPage: 60, throughPage: 69 }]);
});

test('two reads of one edition count separately, early finish releases pressure even with an unread appendix', () => {
  const known = { ...edition(80), isbn13: '9780306406157' };
  const reread = (n: number, on: string) => editReadingBook(newReadingBook(id(n), stamp(start, n), n, known),
    stamp(on, n + 100), { finishedOn: on, mark: { day: on, through: 72 } });
  const earlier = reread(1, start);
  const later = reread(2, today);
  const summary = readingMonth([plan(2, start), later, earlier, book(3)], today)!;
  assert.deepEqual(summary.finishedBookIds, [earlier.id, later.id]);
  assert.equal(summary.status, 'complete');
  assert.equal(summary.pagesToday, 72);
  assert.equal(summary.target, 0);
  assert.equal(summary.left, 0);
  assert.equal(summary.pace, null);
  assert.equal(readingMonth([plan(1), earlier, later], today)?.finishedBookIds.length, 2);
  assert.equal(readingMonth([plan(2), earlier, earlier], today)?.finishedBookIds.length, 1);
  const removed = editReadingBook(later, stamp(today, 44), { shelf: 'removed' });
  assert.deepEqual(readingMonth([plan(2), earlier, removed], today)?.finishedBookIds, [earlier.id]);
});

test('a rollover resumes a started book before an older queued book, unless explicitly ordered', () => {
  const earlier = book(1, 900, start);
  const started = mark(book(2, 340, start), today, 30);
  const next = '2028-05-01';
  const summary = readingMonth([tenDays, earlier, started], next)!;
  assert.deepEqual(summary.queue, [started.id]);
  assert.equal(summary.initialPages, 310);
  assert.equal(summary.target, 10);
  const manual = editReadingPlan(undefined, next, stamp(next, 47), { order: [earlier.id] });
  assert.deepEqual(readingMonth([manual, started, earlier, tenDays], next)?.queue, [earlier.id]);
});

test('month rollover carries only unread pages and the latest field overrides, until explicitly disabled', () => {
  const dec = '2027-12-31';
  const jan = '2028-01-01';
  const feb = '2028-02-01';
  const unfinished = mark(book(2, 400, dec), dec, 90);
  const finished = editReadingBook(book(1, 200, dec), stamp(dec, 8), { finishedOn: dec });
  const old = plan(2, dec);
  const changed = editReadingPlan(undefined, jan, stamp(jan, 9), { minimum: 12, order: [unfinished.id] });
  const disabled = plan(null, feb);
  const pages = [changed, old, disabled, finished, unfinished, book(3, 31, dec)];
  assert.equal(readingMonth(pages, dec)?.daysLeft, 1);
  const summary = readingMonth(pages, jan)!;
  assert.deepEqual(summary.finishedBookIds, []);
  assert.deepEqual(summary.queue, [unfinished.id, id(3)]);
  assert.equal(summary.daysLeft, 31);
  assert.equal(summary.initialPages, 341);
  assert.equal(summary.target, 12);
  assert.equal(summary.status, 'onTrack');
  assert.equal(readingMonth(pages, feb), null);
  assert.equal(readingMonth(pages, '2028-03-01'), null);
});

for (const [day, count] of [
  ['2028-02-01', 29], ['2028-02-29', 1], ['2027-02-01', 28], ['2100-02-01', 28],
  ['2000-02-01', 29], ['2028-03-01', 31], ['2028-04-30', 1], ['2028-12-31', 1],
] as const) {
  test('remaining inclusive calendar days · ' + day, () => {
    const summary = readingMonth([plan(1, day), book(1, count * 10, day)], day)!;
    assert.equal(summary.daysLeft, count);
    assert.equal(summary.target, 10);
  });
}

test('zoned wall-clock day start follows both DST transitions, midnight, leap day and month boundary', () => {
  for (const [zone, time, hour, expected] of [
    ['Asia/Seoul', '2028-02-29T18:59Z', 4, '2028-02-29'],
    ['Asia/Seoul', '2028-02-29T19:00Z', 4, '2028-03-01'],
    ['Asia/Seoul', '2027-12-31T15:00Z', 0, '2028-01-01'],
    ['America/New_York', '2028-03-12T06:59Z', 3, '2028-03-11'],
    ['America/New_York', '2028-03-12T07:00Z', 3, '2028-03-12'],
    ['America/New_York', '2028-11-05T05:30Z', 2, '2028-11-04'],
    ['America/New_York', '2028-11-05T06:30Z', 2, '2028-11-04'],
    ['America/New_York', '2028-11-05T07:00Z', 2, '2028-11-05'],
  ] as const) {
    const key = readingDay(Temporal.Instant.from(time).toZonedDateTimeISO(zone), hour);
    assert.equal(key, expected);
    assert.equal(readingMonth([plan(1, key), book(1, 100, key)], key)?.day, expected);
  }
  assert.throws(() => readingMonth([], '2027-02-29'));
});
