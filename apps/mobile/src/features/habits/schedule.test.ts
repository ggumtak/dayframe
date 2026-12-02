import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Habit, HabitLog } from '@/lib/shared';
import { periodProgress } from './goal.ts';
import { habitDayStatus, scheduledOn, showsToday } from './schedule.ts';

const WED = '2026-12-02';

function habit(cadence: Habit['cadence'], target_count = 1, start_date = '2026-11-01') {
  return { cadence, target_count, start_date };
}

function log(date: string, status: HabitLog['status'] = 'completed', count = status === 'completed' ? 1 : 0): HabitLog {
  return { user_id: 'u', habit_id: 'h', log_date: date, status, count, created_at: '2026-12-01T00:00:00Z' };
}

const onDay = (logs: HabitLog[], date: string) => logs.find((item) => item.log_date === date);

test('a daily habit is open until its goal is met, and done once it is', () => {
  const daily = habit('daily');
  assert.equal(habitDayStatus(daily, undefined, undefined, WED, 'work'), 'open');
  assert.equal(habitDayStatus(daily, undefined, log(WED), WED, 'work'), 'done');
  const water = habit('daily', 8);
  assert.equal(habitDayStatus(water, undefined, log(WED, 'completed', 5), WED, 'work'), 'open');
  assert.equal(habitDayStatus(water, undefined, log(WED, 'completed', 8), WED, 'work'), 'done');
});

test('skipping or resting a habit today takes it off the to-do set without counting it as done', () => {
  for (const status of ['skipped', 'frozen'] as const) {
    for (const item of [habit('daily'), habit('daily', 8), habit('weekly', 1), habit('weekly', 3)]) {
      const state = habitDayStatus(item, undefined, log(WED, status), WED, 'rest');
      assert.equal(state, 'excused');
      assert.equal(showsToday(state), false);
    }
  }
});

test('a weekly-count habit skipped today leaves today and counts nothing toward its week', () => {
  const laundry = habit('weekly', 1);
  const logs = [log(WED, 'skipped')];
  assert.equal(habitDayStatus(laundry, undefined, onDay(logs, WED), WED, 'rest'), 'excused');
  assert.equal(periodProgress(laundry, logs, WED), 0);
  // The next day it is back on the list: one skip covers one day.
  assert.equal(habitDayStatus(laundry, undefined, onDay(logs, '2026-12-03'), '2026-12-03', 'work'), 'open');
});

test('a weekly habit already met this week stays on the list until ticked today, as before', () => {
  const gym = habit('weekly', 1);
  const logs = [log('2026-11-30')];
  assert.equal(periodProgress(gym, logs, WED), 1);
  assert.equal(habitDayStatus(gym, undefined, onDay(logs, WED), WED, 'work'), 'open');
  assert.equal(habitDayStatus(gym, undefined, log(WED), WED, 'work'), 'done');
});

test('a habit of the other kind of day, or not started yet, is off that day whatever was logged', () => {
  const workOnly = { days: 'work' as const };
  assert.equal(scheduledOn(habit('daily'), workOnly, WED, 'rest'), false);
  assert.equal(habitDayStatus(habit('daily'), workOnly, undefined, WED, 'rest'), 'off');
  assert.equal(habitDayStatus(habit('daily'), workOnly, log(WED, 'frozen'), WED, 'rest'), 'off');
  assert.equal(habitDayStatus(habit('daily'), workOnly, undefined, WED, 'work'), 'open');
  assert.equal(habitDayStatus(habit('daily'), { days: 'rest' }, undefined, WED, 'rest'), 'open');
  assert.equal(habitDayStatus(habit('daily', 1, '2026-12-03'), undefined, undefined, WED, 'work'), 'off');
  assert.equal(showsToday('off'), false);
});

test('undoing a skip puts back what was there, and the habit returns to the list', () => {
  const laundry = habit('weekly', 1);
  const before: HabitLog[] = [];
  const skipped = [log(WED, 'skipped')];
  assert.equal(showsToday(habitDayStatus(laundry, undefined, onDay(skipped, WED), WED, 'rest')), false);
  // 실행 취소 restores the previous record: none.
  assert.equal(habitDayStatus(laundry, undefined, onDay(before, WED), WED, 'rest'), 'open');
  // A partial daily count that was skipped and then restored is open again with its count.
  const water = habit('daily', 8);
  assert.equal(habitDayStatus(water, undefined, log(WED, 'completed', 3), WED, 'rest'), 'open');
});
