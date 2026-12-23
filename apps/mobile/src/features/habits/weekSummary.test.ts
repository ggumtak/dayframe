import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { HabitLog } from '@/lib/shared';
import { weekHabitSummary } from './weekSummary.ts';

function log(habit: string, date: string, count = 1, status: HabitLog['status'] = 'completed'): HabitLog {
  return { user_id: 'u', habit_id: habit, log_date: date, status, count, created_at: '2026-11-23T00:00:00Z' };
}

const monday = Temporal.PlainDate.from('2026-11-23');
const wednesday = Temporal.PlainDate.from('2026-11-25');
const daily = { id: 'd', cadence: 'daily' as const, target_count: 1, start_date: '2026-01-01' };
const weekly = { id: 'w', cadence: 'weekly' as const, target_count: 3, start_date: '2026-01-01' };

test('skipped and frozen days are not counted as misses', () => {
  const logs = [log('d', '2026-11-23'), log('d', '2026-11-24', 0, 'skipped'), log('d', '2026-11-25', 0, 'frozen')];
  const { bars, pct } = weekHabitSummary([daily], () => logs, monday, wednesday);
  assert.equal(pct, 100);
  assert.equal(bars[1].eligible, 0);
  assert.equal(bars[2].eligible, 0);
  assert.equal(bars[0].met, 1);
});

test('a weekly habit is scored by its week, not by the days it was not ticked', () => {
  // Ticked once on Monday and once on Wednesday: 2 of 3 so far, no daily misses.
  const logs = [log('w', '2026-11-23'), log('w', '2026-11-25')];
  const { bars, pct } = weekHabitSummary([weekly], () => logs, monday, wednesday);
  assert.equal(pct, 67);
  assert.equal(bars[1].eligible, 0);
  assert.equal(bars[0].met, 1);
  assert.equal(bars[2].eligibleHabits[0].habit.id, 'w');

  const done = [log('w', '2026-11-23'), log('w', '2026-11-25', 2)];
  assert.equal(weekHabitSummary([weekly], () => done, monday, wednesday).pct, 100);
});

test('daily and weekly habits share one %, future days and days before a start are left out', () => {
  const late = { ...daily, id: 'late', start_date: '2026-11-25' };
  const logs: Record<string, HabitLog[]> = {
    d: [log('d', '2026-11-23'), log('d', '2026-11-25')], // 2 of 3 days
    late: [log('late', '2026-11-25')], // 1 of 1 day
    w: [log('w', '2026-11-24')], // 1 of 3 this week
  };
  const { bars, pct } = weekHabitSummary([daily, late, weekly], (habit) => logs[habit.id], monday, wednesday);
  // (2 + 1 + 1) / (3 + 1 + 3)
  assert.equal(pct, Math.round((4 / 7) * 100));
  assert.equal(bars[3].future, true);
  assert.equal(bars[0].eligible, 1);
  assert.equal(bars[1].eligible, 2);
  assert.equal(bars[1].met, 1);
});

test('today shows a weekly habit still to do as open, without a miss in the % or on any other day', () => {
  const logs: Record<string, HabitLog[]> = { d: [log('d', '2026-11-25')], w: [log('w', '2026-11-23')] };
  const { bars, pct } = weekHabitSummary([daily, weekly], (habit) => logs[habit.id], monday, wednesday);
  assert.deepEqual(bars.slice(0, 4).map((bar) => [bar.met, bar.eligible]), [[1, 2], [0, 1], [1, 2], [0, 1]]);
  assert.deepEqual(bars[2].eligibleHabits.map((entry) => [entry.habit.id, entry.met]), [['d', true], ['w', false]]);
  assert.equal(pct, Math.round((2 / 6) * 100));

  const barToday = (rows: HabitLog[], scheduled?: () => boolean) =>
    weekHabitSummary([weekly], () => rows, monday, wednesday, scheduled).bars[2].eligible;
  // The week's goal is reached, today is skipped, or today is not one of its days: nothing left to do today.
  assert.equal(barToday([log('w', '2026-11-23', 2), log('w', '2026-11-24')]), 0);
  assert.equal(barToday([log('w', '2026-11-25', 0, 'skipped')]), 0);
  assert.equal(barToday([], () => false), 0);
});

test('no habits, no bars', () => {
  assert.deepEqual(weekHabitSummary([], () => [], monday, wednesday), { bars: [], pct: 0 });
});

test('a day a habit is not for is no miss, and a habit not for today still counts on the days it was for', () => {
  // Work days only: Monday and Tuesday done, Wednesday (set as a day off) not for it, and no auto mark yet.
  const workOnly = { ...daily, id: 'work' };
  const restOnly = { ...daily, id: 'rest' };
  const logs: Record<string, HabitLog[]> = { work: [log('work', '2026-11-23'), log('work', '2026-11-24')], rest: [log('rest', '2026-11-25')] };
  const isWork = (date: string) => date !== '2026-11-25';
  const scheduled = (habit: { id: string }, date: string) => (habit.id === 'work' ? isWork(date) : !isWork(date));
  const { bars, pct } = weekHabitSummary([workOnly, restOnly], (habit) => logs[habit.id], monday, wednesday, scheduled);
  assert.equal(pct, 100);
  assert.deepEqual(bars.slice(0, 3).map((bar) => [bar.met, bar.eligible]), [[1, 1], [1, 1], [1, 1]]);
  // Checked in on a day it was not for: on that day's bar, never a miss in the %.
  const extra = { work: [...logs.work, log('work', '2026-11-25')], rest: logs.rest };
  const withExtra = weekHabitSummary([workOnly, restOnly], (habit) => extra[habit.id], monday, wednesday, scheduled);
  assert.equal(withExtra.pct, 100);
  assert.deepEqual([withExtra.bars[2].met, withExtra.bars[2].eligible], [2, 2]);
  // Without the schedule (as before), the work habit's day off read as a miss.
  assert.equal(weekHabitSummary([workOnly], (habit) => logs[habit.id], monday, wednesday).pct, 67);
});

test('Sunday startOfWeek counts Sunday weekly-habit check-ins inside the Sunday-started week', () => {
  const sunday = Temporal.PlainDate.from('2026-11-22');
  const logs = [log('w', '2026-11-22'), log('w', '2026-11-24')];
  const { bars, pct } = weekHabitSummary([weekly], () => logs, sunday, wednesday, () => true, 'sunday');
  assert.equal(bars[0].key, '2026-11-22');
  assert.equal(bars[0].met, 1);
  // 2 of 3 weekly check-ins counted (including Sunday 11-22).
  assert.equal(pct, 67);
});
