import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { HabitLog } from '@/lib/shared';

import { habitRemaining } from './remaining.ts';

const day = '2026-12-12';
const daily = { cadence: 'daily' as const, target_count: 3, start_date: day, archived_at: null };
const weekly = { ...daily, cadence: 'weekly' as const, start_date: '2026-11-01', target_count: 2 };
const kinds = ['work', 'rest'];
function log(date: string, count = 1, status: HabitLog['status'] = 'completed'): HabitLog {
  return { user_id: 'u', habit_id: 'h', log_date: date, count, status, created_at: '2026-12-12T00:00:00Z' };
}

test('remaining habits include partial goals and respect the actual schedule and days off', () => {
  const open = (logs: HabitLog[]) => habitRemaining(daily, undefined, logs, day, 'rest', kinds, 'monday');
  assert.ok(open([]));
  assert.ok(open([log(day, 2)]));
  assert.ok(!open([log(day, 3)]));
  assert.ok(!open([log(day, 0, 'skipped')]));
  assert.ok(!open([log(day, 0, 'frozen')]));
  for (const schedule of [{ days: 'work' }, { weekdays: [1, 2, 3] }]) {
    assert.ok(!habitRemaining(daily, schedule, [], day, 'rest', kinds, 'monday'));
  }
  for (const target of [{ ...daily, archived_at: day }, { ...daily, start_date: '2026-12-13' }]) {
    assert.ok(!habitRemaining(target, undefined, [], day, 'rest', kinds, 'monday'));
  }
});

test('remaining habits never ask for another weekly check-in once the goal or today is done', () => {
  const logs = [log('2026-12-06'), log('2026-12-07')];
  assert.ok(!habitRemaining(weekly, undefined, [log(day)], day, 'rest', kinds, 'monday'));
  assert.ok(habitRemaining(weekly, undefined, logs, day, 'rest', kinds, 'monday'));
  assert.ok(!habitRemaining(weekly, undefined, logs, day, 'rest', kinds, 'sunday'));
});
