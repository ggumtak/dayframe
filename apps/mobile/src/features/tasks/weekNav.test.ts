import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { dayWord } from './todayList.ts';
import { monthDayShown, selectedOutOfSight, startOfWeekOf, weekDays, weekOffsetOf, weekRangeLabel } from './weekNav.ts';

const d = (value: string) => Temporal.PlainDate.from(value);
const keys = (days: Temporal.PlainDate[]) => days.map((day) => day.toString());

test('this week starts on Monday or Sunday as configured', () => {
  const wed = d('2026-12-02');
  assert.equal(startOfWeekOf(wed, 'monday').toString(), '2026-11-30');
  assert.equal(startOfWeekOf(wed, 'sunday').toString(), '2026-11-29');
  // A Sunday is the last day of a Monday week and the first of a Sunday week.
  assert.equal(startOfWeekOf(d('2026-12-06'), 'monday').toString(), '2026-11-30');
  assert.equal(startOfWeekOf(d('2026-12-06'), 'sunday').toString(), '2026-12-06');
});

test('past and future weeks are whole weeks from the same start day', () => {
  const today = d('2026-12-02');
  assert.deepEqual(keys(weekDays(today, 'monday', -1)), [
    '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29',
  ]);
  assert.equal(weekDays(today, 'sunday', -2)[0].toString(), '2026-11-15');
  assert.equal(weekDays(today, 'monday', 3)[0].toString(), '2026-12-21');
  for (const offset of [-60, -5, 0, 5, 60]) {
    for (const start of ['monday', 'sunday'] as const) {
      const days = weekDays(today, start, offset);
      assert.equal(days.length, 7);
      assert.equal(days[0].dayOfWeek, start === 'monday' ? 1 : 7);
      assert.equal(days[0].until(days[6]).days, 6);
    }
  }
});

test('weeks across New Year keep seven consecutive days, going back and forth', () => {
  const newYear = d('2027-01-01'); // a Friday
  assert.deepEqual(keys(weekDays(newYear, 'monday', 0)), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
  ]);
  assert.deepEqual(keys(weekDays(newYear, 'sunday', 0)).slice(0, 2), ['2026-12-27', '2026-12-28']);
  // From early January, last week is in December of the year before.
  assert.equal(weekDays(d('2027-01-05'), 'monday', -1)[0].toString(), '2026-12-28');
  assert.equal(weekDays(d('2027-01-05'), 'monday', -2)[0].toString(), '2026-12-21');
});

test('the offset of a date round-trips with weekDays', () => {
  const today = d('2026-12-02');
  for (const start of ['monday', 'sunday'] as const) {
    for (const offset of [-53, -2, -1, 0, 1, 52]) {
      for (const day of weekDays(today, start, offset)) {
        assert.equal(weekOffsetOf(today, start, day), offset, `${start} ${offset} ${day}`);
      }
    }
  }
  // Sunday belongs to this week with Monday starts and to next week with Sunday starts.
  assert.equal(weekOffsetOf(today, 'monday', d('2026-12-06')), 0);
  assert.equal(weekOffsetOf(today, 'sunday', d('2026-12-06')), 1);
});

test('the range label names a year only when it differs', () => {
  const today = d('2026-12-02');
  assert.equal(weekRangeLabel(weekDays(today, 'monday', -1), today), '11월 23일 ~ 11월 29일');
  assert.equal(weekRangeLabel(weekDays(today, 'monday', 4), today), '12월 28일 ~ 2027년 1월 3일');
  assert.equal(weekRangeLabel(weekDays(today, 'monday', 5), today), '2027년 1월 4일 ~ 1월 10일');
  assert.equal(weekRangeLabel(weekDays(d('2027-01-05'), 'monday', -1), d('2027-01-05')), '2026년 12월 28일 ~ 2027년 1월 3일');
});

test('할 일\'s date strip shows the week of the selected day and pages as the day crosses a week end', () => {
  const strip = (iso: string, start: 'monday' | 'sunday') => weekDays(Temporal.PlainDate.from(iso), start, 0).map(String);
  // Sunday 2026-12-06: the last day of a Monday week, the first of a Sunday week.
  assert.deepEqual(strip('2026-12-06', 'monday')[0], '2026-11-30');
  assert.deepEqual(strip('2026-12-06', 'sunday')[0], '2026-12-06');
  // One day on from there: a Monday week turns the page, a Sunday week does not.
  assert.equal(strip('2026-12-07', 'monday')[0], '2026-12-07');
  assert.equal(strip('2026-12-07', 'sunday')[0], '2026-12-06');
  // Across the year end the strip is seven consecutive dates.
  assert.deepEqual(strip('2027-01-01', 'monday'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.deepEqual(strip('2026-12-31', 'sunday'), ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});

test('the day word for 할 일: 오늘, 내일, 모레, 어제, else the date', () => {
  const day = Temporal.PlainDate.from('2026-12-05');
  assert.deepEqual([0, 1, 2, -1, 3, -2].map((offset) => dayWord(day, offset)), ['오늘', '내일', '모레', '어제', '12월 5일', '12월 5일']);
});

test('월 lists the chosen day, else today, else the day the month opened on', () => {
  const at = { all: false, chosen: null, opened: null, month: '2026-12', today: '2026-12-30' };
  assert.equal(monthDayShown(at), '2026-12-30');
  assert.equal(monthDayShown({ ...at, chosen: '2026-12-04' }), '2026-12-04');
  assert.equal(monthDayShown({ ...at, month: '2027-01', opened: '2027-01-12' }), '2027-01-12');
  // Nothing on the month, or a day left over from another one: the month itself.
  assert.equal(monthDayShown({ ...at, month: '2027-01' }), null);
  assert.equal(monthDayShown({ ...at, month: '2027-02', opened: '2027-01-12' }), null);
  assert.equal(monthDayShown({ ...at, all: true, chosen: '2026-12-04' }), null);
});

test('a selected task the list does not show is found, and a child under a shown parent is not one', () => {
  const task = (id: string, parent_task_id: string | null = null) => ({ id, parent_task_id });
  const rows = [task('a'), task('b'), task('child', 'a'), task('hidden', 'b')];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const hides = (...ids: string[]) => selectedOutOfSight(new Set(ids), [rows[0]], byId);
  assert.equal(selectedOutOfSight(null, [], byId), false);
  assert.equal(hides(), false);
  assert.equal(hides('a', 'child'), false);
  assert.equal(hides('a', 'b'), true);
  assert.equal(hides('hidden'), true);
  // Done or deleted meanwhile: no action reaches it.
  assert.equal(hides('gone'), false);
});
