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

test('no habits, no bars', () => {
  assert.deepEqual(weekHabitSummary([], () => [], monday, wednesday), { bars: [], pct: 0 });
});
