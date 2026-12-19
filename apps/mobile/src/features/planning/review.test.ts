import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Task } from '../../lib/shared.ts';
import { EMPTY_DAILY_FOCUS, toggleMit } from '../tasks/mit.ts';
import { applyPlanningSetting, canFinishPlanning, describePlanning } from './assistant.ts';
import { reviewTasks } from './review.ts';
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
