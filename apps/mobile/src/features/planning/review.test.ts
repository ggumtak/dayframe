import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { Task } from '../../lib/shared.ts';
import { EMPTY_DAILY_FOCUS, toggleMit } from '../tasks/mit.ts';
import { applyPlanningSetting, canFinishPlanning, describePlanning } from './assistant.ts';
import { buildPlanningReview, reviewTasks } from './review.ts';
import { recordPlanningDay } from './state.ts';

const date = '2026-12-12';
const ref = Date.parse('2026-12-13T03:00:00+09:00');
function task(id: string, day: number, parent_task_id: string | null = null, all_day = false) {
  return { id, parent_task_id, timezone: 'Asia/Seoul', due_at: `2026-12-${day}T09:00:00+09:00`, all_day } as Task;
}

test('planning counts yesterday once, respects visible parents and uses logical Today before day start', () => {
  const result = reviewTasks([
    task('older', 10), task('yesterday', 11), task('nested', 11, 'yesterday'), task('scheduled', 12),
    task('untimed', 12, null, true), task('later', 13), task('moved', 14),
  ], () => 0, ref, 4, ['moved', 'scheduled']);
  assert.equal(result.yesterday, 1);
  assert.deepEqual(result.overdue.map(t => t.id), ['older', 'yesterday']);
  assert.deepEqual(result.allOverdue.map(t => t.id), ['older', 'yesterday', 'nested']);
  assert.deepEqual(result.timed.map(t => t.id), ['scheduled']);
  assert.equal(result.untimed, 1);
  assert.deepEqual(result.choices.map(t => t.id), ['moved', 'scheduled', 'untimed']);
});

test('planning accepts an empty day and shares the daily three-priority limit', () => {
  assert.deepEqual(reviewTasks([], () => 0, ref, 4, []).choices, []);
  const ids = ['a', 'b', 'c'];
  const full = ids.reduce((s, id) => toggleMit(s, date, id).state, EMPTY_DAILY_FOCUS);
  assert.equal(toggleMit(full, date, 'd').full, true);
  assert.deepEqual(ids.reduce((s, id) => toggleMit(s, date, id).state, full).mitIds, []);
});

test('assistant reads only account preferences and the target day, and revalidates edits on apply', () => {
  const enabled = applyPlanningSetting(new Map(), 'planning_enabled', 'true', 4);
  const quiet = applyPlanningSetting(enabled, 'planning_quiet_until_done', 'true', 4);
  const boot = applyPlanningSetting(quiet, 'planning_open_on_boot', 'true', 4);
  const book = applyPlanningSetting(boot, 'planning_cutoff_minutes', '241', 4);
  const info = describePlanning(book, date, 4);
  assert.deepEqual(info.settings, { planning_enabled: true, planning_quiet_until_done: true,
    planning_open_on_boot: true, planning_cutoff_minutes: 241 });
  assert.deepEqual(info.planning, { date, hour: 4, enabled: true, status: 'pending' });
  assert.equal(canFinishPlanning(info.planning, date), true);
  assert.throws(() => applyPlanningSetting(book, 'planning_cutoff_minutes', '241', 5));
  assert.throws(() => applyPlanningSetting(book, 'planning_enabled', 'yes', 4));
  const done = recordPlanningDay(book, { version: 1, date, status: 'done', at: new Date(ref).toISOString() });
  assert.equal(canFinishPlanning(describePlanning(done, date, 4).planning, date), false);
});

test('evening review separates today\'s leftovers from tomorrow, and projected repeats from real tasks', () => {
  // 03:00 with a 04:00 day start: still the 12th. Tomorrow is the 13th, not the calendar day after the clock.
  const daily = { ...task('daily', 12), title: 'daily', recurrence_rule: 'FREQ=DAILY' } as Task;
  const tasks = [task('older', 10), task('today', 12), task('nested', 12, 'today'), task('tomorrow', 13),
    task('tomorrow-sub', 13, 'tomorrow'), task('later', 14), daily];
  const next = (_rule: string, timezone: string, _anchor: string, after: Temporal.Instant) =>
    after.toZonedDateTimeISO(timezone).add({ days: 1 }).toInstant().toString();
  const today = buildPlanningReview(tasks, () => 0, ref, 4, 0, []);
  assert.deepEqual(today.overdue.map(t => t.id), ['older']);
  assert.deepEqual(today.due.map(t => t.id), ['today', 'daily']);
  assert.deepEqual(today.projected, []);
  const tomorrow = buildPlanningReview(tasks, () => 0, ref, 4, 1, [], { date: '2026-12-13', next });
  // Offset one has no overdue set: the leftovers belong to offset zero only.
  assert.deepEqual(tomorrow.overdue, []);
  assert.deepEqual(tomorrow.due.map(t => t.id), ['tomorrow']);
  assert.deepEqual(tomorrow.choices.map(t => t.id), ['tomorrow']);
  // A repeat due today shows on tomorrow as a projection, never as a choosable task.
  assert.deepEqual(tomorrow.projected.map(t => t.id), ['daily']);
  // An empty day is a valid evening: nothing to choose, nothing projected.
  const empty = buildPlanningReview([], () => 0, ref, 4, 1, [], { date: '2026-12-13', next });
  assert.deepEqual([empty.choices, empty.projected, empty.timed], [[], [], []]);
});
