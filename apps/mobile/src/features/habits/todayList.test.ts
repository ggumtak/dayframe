import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { HabitLog } from '@/lib/shared';

import { logicalToday } from '../../lib/dayMath.ts';
import { buildSortableHabitRows } from './habitDrag.ts';
import { habitsTabView } from './schedule.ts';
import { dayBefore, habitLine, habitSettled, maxDayCount, missedOn, typedCount, withoutEmptyGroups } from './todayList.ts';

const daily = { start_date: '2026-01-01', cadence: 'daily' as const, target_count: 1, archived_at: null };
const cups = { ...daily, target_count: 8 };
const weekly = { ...daily, cadence: 'weekly' as const, target_count: 3 };
const log = (log_date: string, status: HabitLog['status'], count = 0) => ({ log_date, status, count }) as HabitLog;
// 2026-12-25 is a Friday.
const fri = '2026-12-25';
const kinds = ['work', 'rest'];

test('yesterday is the logical day before, over a month and a year', () => {
  assert.equal(dayBefore('2026-12-26'), fri);
  assert.equal(dayBefore('2027-01-01'), '2026-12-31');
});

test('before the day starts, yesterday is the day before the one still running', () => {
  // 02:00 in Seoul on 12-26, with the day starting at 04:00: today is still 12-25.
  const at = (iso: string) => logicalToday('Asia/Seoul', 4, Temporal.Instant.from(iso)).toString();
  assert.equal(dayBefore(at('2026-12-25T17:00:00Z')), '2026-12-24');
  assert.equal(dayBefore(at('2026-12-25T19:00:00Z')), fri);
});

test('missed: a daily habit that was due with nothing recorded', () => {
  assert.equal(missedOn(daily, undefined, [], fri, 'work', kinds), true);
  assert.equal(missedOn(daily, {}, [log('2026-12-24', 'completed', 1)], fri, 'work', kinds), true);
  assert.equal(missedOn(daily, {}, [log(fri, 'completed', 1)], fri, 'work', kinds), false);
});

test('not missed: skipped, rested or partly done', () => {
  assert.equal(missedOn(daily, {}, [log(fri, 'skipped')], fri, 'work', kinds), false);
  assert.equal(missedOn(daily, {}, [log(fri, 'frozen')], fri, 'work', kinds), false);
  assert.equal(missedOn(cups, {}, [log(fri, 'completed', 5)], fri, 'work', kinds), false);
});

test('a weekly goal is never missed on one day, also with weekdays set', () => {
  assert.equal(missedOn(weekly, {}, [], fri, 'work', kinds), false);
  assert.equal(missedOn(weekly, { weekdays: [5] }, [], fri, 'work', kinds), false);
});

test('not missed: another weekday, another kind of day, before the start, archived', () => {
  assert.equal(missedOn(daily, { weekdays: [1, 3] }, [], fri, 'work', kinds), false);
  assert.equal(missedOn(daily, { weekdays: [5] }, [], fri, 'work', kinds), true);
  assert.equal(missedOn(daily, { days: 'rest' }, [], fri, 'work', kinds), false);
  assert.equal(missedOn(daily, { days: 'work' }, [], fri, 'work', kinds), true);
  assert.equal(missedOn({ ...daily, start_date: '2026-12-26' }, {}, [], fri, 'work', kinds), false);
  assert.equal(missedOn({ ...daily, archived_at: '2026-12-25T00:00:00Z' }, {}, [], fri, 'work', kinds), false);
});

test('a schedule changed today does not turn a day it sat out into a miss', () => {
  const past = [{ until: '2026-12-26', days: 'rest' as const }];
  assert.equal(missedOn(daily, { pastSchedules: past }, [], fri, 'work', kinds), false);
  assert.equal(missedOn(daily, { pastSchedules: [{ until: '2026-12-26' }] }, [], fri, 'work', kinds), true);
});

test('a day type that no longer exists hides nothing', () => {
  const habits = [{ id: 'a' }, { id: 'b' }];
  const schedules: Record<string, object> = { a: { days: 'c_gone' }, b: { days: 'rest' } };
  const view = habitsTabView(habits, (h) => schedules[h.id], fri, 'work', 'all', kinds);
  assert.deepEqual(view.main.map((h) => h.id), ['a']);
  assert.deepEqual(view.apart.map((h) => h.id), ['b']);
});

test('empty time groups leave the list, and every habit stays in its own group', () => {
  const placed = [
    { habit: { id: 'a' }, group: 'morning' as const }, { habit: { id: 'b' }, group: 'evening' as const },
    { habit: { id: 'c' }, group: 'evening' as const },
  ];
  const rows = withoutEmptyGroups(buildSortableHabitRows(placed, () => true).rows);
  assert.deepEqual(rows.map((row) => row.key), ['header:morning', 'habit:a', 'header:evening', 'habit:b', 'habit:c']);
  const bare = buildSortableHabitRows([{ habit: { id: 'a' }, group: 'anytime' as const }], () => true).rows;
  assert.deepEqual(withoutEmptyGroups(bare).map((row) => row.key), ['habit:a']);
});

test('one grey line: the state of today first, then sets, steps and the streak', () => {
  const base = { habit: daily, log: undefined, weekProgress: 0, steps: { done: 0, total: 0 }, sets: '', streak: 0 };
  assert.equal(habitLine(base), '');
  assert.equal(habitLine({ ...base, streak: 1 }), '');
  assert.equal(habitLine({ ...base, streak: 13 }), '13일 연속');
  assert.equal(habitLine({ ...base, streak: 13, steps: { done: 1, total: 3 } }), '하위 목록 1/3');
  assert.equal(habitLine({ ...base, streak: 13, steps: { done: 1, total: 3 }, sets: '2/4세트' }), '2/4세트');
  assert.equal(habitLine({ ...base, streak: 14, steps: { done: 3, total: 3 }, log: log(fri, 'completed', 1) }), '14일 연속');
  assert.equal(habitLine({ ...base, streak: 13, log: log(fri, 'skipped') }), '건너뜀');
  assert.equal(habitLine({ ...base, habit: weekly, weekProgress: 2, streak: 3 }), '이번 주 2/3회');
});

test('settled rows: done, excused, or a weekly goal met without a tick today', () => {
  assert.equal(habitSettled(cups, log(fri, 'completed', 5), 0), false);
  assert.equal(habitSettled(cups, log(fri, 'completed', 8), 0), true);
  assert.equal(habitSettled(daily, log(fri, 'frozen'), 0), true);
  assert.equal(habitSettled(weekly, undefined, 2), false);
  assert.equal(habitSettled(weekly, undefined, 3), true);
});

test('a typed amount is a whole number the stepper could reach', () => {
  assert.equal(typedCount(' 6 ', 8), 6);
  assert.equal(typedCount('0', 8), 0);
  assert.equal(typedCount('99', 8), 99);
  assert.equal(typedCount('100', 60), 100);
  assert.equal(typedCount('101', 60), null, 'the server takes 100 a day at most');
  assert.equal(maxDayCount(60), 100);
  assert.equal(maxDayCount(8), 99);
  for (const text of ['', '-1', '1.5', 'abc', '100', '99999']) assert.equal(typedCount(text, 8), null);
});
