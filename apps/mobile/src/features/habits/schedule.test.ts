import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Habit, HabitLog } from '@/lib/shared';
import { dayKindOn, freezePlan } from '../dayType/model.ts';
import { periodProgress } from './goal.ts';
import { habitDayStatus, habitsCheckableOn, habitsTabView, scheduledOn, showsToday, weekdayOrder, weekdaysLabel } from './schedule.ts';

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

// 2026-11-30 is a Monday; WED (2026-12-02) is a Wednesday.
const MON = '2026-11-30';
const TUE = '2026-12-01';
const MON_TUE = { weekdays: [1, 2] };

test('a habit set to some weekdays is on the list only on those days, for either cadence', () => {
  for (const item of [habit('daily'), habit('weekly', 1)]) {
    assert.equal(habitDayStatus(item, MON_TUE, undefined, MON, 'work'), 'open');
    assert.equal(habitDayStatus(item, MON_TUE, undefined, TUE, 'work'), 'open');
    assert.equal(habitDayStatus(item, MON_TUE, undefined, WED, 'work'), 'off');
    // Off even with a check-in that day (made from 습관): it never reads as done or to do on a day it is not set for.
    assert.equal(habitDayStatus(item, MON_TUE, log(WED), WED, 'work'), 'off');
  }
  // No weekdays, an empty list or all seven: every day.
  for (const schedule of [undefined, {}, { weekdays: [] }, { weekdays: [1, 2, 3, 4, 5, 6, 7] }]) {
    assert.equal(scheduledOn(habit('daily'), schedule, WED, 'work'), true);
  }
});

test('weekdays and 출근 / 쉬는 날 must both hold, and a skip still excuses a scheduled day', () => {
  const schedule = { days: 'rest' as const, weekdays: [3, 6] };
  assert.equal(habitDayStatus(habit('daily'), schedule, undefined, WED, 'rest'), 'open');
  assert.equal(habitDayStatus(habit('daily'), schedule, undefined, WED, 'work'), 'off');
  assert.equal(habitDayStatus(habit('daily'), schedule, undefined, TUE, 'rest'), 'off');
  assert.equal(habitDayStatus(habit('weekly', 1), schedule, log(WED, 'skipped'), WED, 'rest'), 'excused');
});

test('a check-in on a day the habit is not set for still counts toward its week', () => {
  const laundry = habit('weekly', 1);
  const logs = [log(WED)];
  assert.equal(habitDayStatus(laundry, MON_TUE, onDay(logs, WED), WED, 'work'), 'off');
  assert.equal(periodProgress(laundry, logs, WED), 1);
});

test('a daily habit is frozen on the weekdays it is not set for, so its streak counts scheduled days only', () => {
  const habits = [
    { id: 'run', cadence: 'daily' as const, start_date: '2026-11-01', days: undefined, weekdays: [1, 3, 5] },
    { id: 'laundry', cadence: 'weekly' as const, start_date: '2026-11-01', days: undefined, weekdays: [1, 2] },
  ];
  const plan = freezePlan(habits, [MON, TUE, WED], () => 'work', () => undefined, new Set());
  // Weekly habits count by the week and are never frozen.
  assert.deepEqual(plan.freeze, [{ habitId: 'run', date: TUE }]);
  // Adding Tuesday back releases the mark made for it today.
  const again = freezePlan([{ ...habits[0], weekdays: [1, 2, 3, 5] }], [TUE], () => 'work',
    (_id, date) => (date === TUE ? 'frozen' : undefined), new Set(['run|' + TUE]));
  assert.deepEqual(again.release, [{ habitId: 'run', date: TUE }]);
});

test('weekday labels stay short and follow the start of the week', () => {
  assert.equal(weekdaysLabel(undefined), '');
  assert.equal(weekdaysLabel([2, 1]), '월·화');
  assert.equal(weekdaysLabel([1, 2, 3, 4, 5]), '평일');
  assert.equal(weekdaysLabel([6, 7]), '주말');
  assert.equal(weekdaysLabel([7, 3], 'sunday'), '일·수');
  assert.equal(weekdaysLabel([7, 3], 'monday'), '수·일');
  assert.equal(weekdaysLabel([1, 2, 3, 4]), '주 4일');
  assert.deepEqual(weekdayOrder('sunday'), [7, 1, 2, 3, 4, 5, 6]);
});

test('the 습관 tab filter shows the selected day kind in main (only weekday-mismatched habits stay apart)', () => {
  const meta: Record<string, { days?: 'work' | 'rest' | readonly ('work' | 'rest' | 'c_jjang')[]; weekdays?: number[] }> = {
    commute: { days: 'work' }, nap: { days: 'rest' }, water: {}, gym: { weekdays: [6] }, combo: { days: ['work', 'rest'] },
  };
  const list = ['commute', 'nap', 'water', 'gym', 'combo'].map((id) => ({ id }));
  const view = (filter: 'all' | 'work' | 'rest', kind: 'work' | 'rest' | 'c_jjang' = 'work') => {
    const { main, apart } = habitsTabView(list, (habit) => meta[habit.id], '2026-12-02', kind, filter);
    return { main: main.map((habit) => habit.id), apart: apart.map((habit) => habit.id) };
  };
  // Wednesday, a work day: 전체 shows today's scheduled habits in main and others apart.
  assert.deepEqual(view('all'), { main: ['commute', 'water', 'combo'], apart: ['nap', 'gym'] });
  // 쉬는 날 filter on a work or custom day: shows rest-day + everyday + multi-day habits in main, only weekday-off gym apart.
  assert.deepEqual(view('rest'), { main: ['nap', 'water', 'combo'], apart: ['gym'] });
  assert.deepEqual(view('rest', 'c_jjang'), { main: ['nap', 'water', 'combo'], apart: ['gym'] });
  assert.deepEqual(view('work'), { main: ['commute', 'water', 'combo'], apart: ['gym'] });
  // On a rest day the same filter puts the rest-day habits in main as well.
  assert.deepEqual(view('rest', 'rest'), { main: ['nap', 'water', 'combo'], apart: ['gym'] });
});

test('할 일 on another day: habits scheduled by that date\'s kind; past days can be checked in, days ahead cannot', () => {
  const nap = { start_date: '2026-01-01', cadence: 'daily' as const, target_count: 1 };
  const restOnly = { days: 'rest' as const };
  const kinds = { '2026-12-09': 'rest' as const }; // a Wednesday set as a day off, ahead of time
  // Saturday 12-05 is a day off by default; Wednesday 12-09 only because it was set.
  assert.equal(habitDayStatus(nap, restOnly, undefined, '2026-12-05', dayKindOn('2026-12-05', kinds)), 'open');
  assert.equal(habitDayStatus(nap, restOnly, undefined, '2026-12-09', dayKindOn('2026-12-09', kinds)), 'open');
  assert.equal(habitDayStatus(nap, restOnly, undefined, '2026-12-10', dayKindOn('2026-12-10', kinds)), 'off');
  // A past day shows that day's log.
  assert.equal(habitDayStatus(nap, restOnly, { status: 'completed', count: 1 }, '2026-11-29', dayKindOn('2026-11-29', {})), 'done');
  assert.deepEqual([-3, -1, 0, 1, 7].map(habitsCheckableOn), [true, true, true, false, false]);
});
