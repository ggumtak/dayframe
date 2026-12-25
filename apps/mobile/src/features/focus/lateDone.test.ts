import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lateDoneTask, parseLateDone, withLateDone, withoutLateDone } from './lateDoneModel.ts';

const at = Date.parse('2026-12-25T01:20:00Z'), since = at - 20 * 60_000;
const done = { taskId: 'a', at, since };
const iso = (ms: number) => new Date(ms).toISOString();
const row = (more = {}) => ({ id: 'a', parent_task_id: null as string | null, updated_at: iso(since - 60_000), completed_at: null, recurrence_rule: null as string | null, ...more });

test('a task finished before the list was there is checked off only while it is surely the same one', () => {
  const task = row();
  assert.equal(lateDoneTask(done, [row({ id: 'b' }), task]), task);
  assert.equal(lateDoneTask(done, [row({ id: 'b' })]), undefined);
  assert.equal(lateDoneTask(done, [row({ completed_at: iso(at) })]), undefined);
  // Changed during the set is still what was on the pill; changed after the tap may be a new plan for it.
  assert.ok(lateDoneTask(done, [row({ updated_at: iso(at - 1000) })]));
  assert.equal(lateDoneTask(done, [row({ updated_at: iso(at + 1000) })]), undefined);
  assert.equal(lateDoneTask(done, [row({ updated_at: '' })]), undefined);
});

test('a task with a subtask added or changed after the tap stays open, unless its subtasks stay open anyway', () => {
  const late = row({ id: 'c', parent_task_id: 'b', updated_at: iso(at + 1000) });
  const early = row({ id: 'b', parent_task_id: 'a' });
  assert.ok(lateDoneTask(done, [row(), early]));
  assert.equal(lateDoneTask(done, [row(), early, late]), undefined);
  assert.ok(lateDoneTask(done, [row(), { ...late, parent_task_id: 'x' }]));
  assert.ok(lateDoneTask(done, [row({ recurrence_rule: 'FREQ=DAILY' }), early, late]));
});

test('a repeating task changed since the set began may stand at its next day, and stays open', () => {
  const recurrence_rule = 'FREQ=DAILY';
  assert.ok(lateDoneTask(done, [row({ recurrence_rule })]));
  for (const changed of [since + 1000, at + 1000]) assert.equal(lateDoneTask(done, [row({ recurrence_rule, updated_at: iso(changed) })]), undefined);
});

test('each task waits once, is forgotten by its own tap only, and a broken row is skipped', () => {
  const later = { ...done, at: at + 1000 }, other = { ...done, taskId: 'b' };
  const waiting = withLateDone(withLateDone(withLateDone([], done), other), later);
  assert.deepEqual(waiting, [other, later]);
  assert.deepEqual(withoutLateDone(waiting, done), waiting);
  assert.deepEqual(withoutLateDone(waiting, later), [other]);
  assert.deepEqual(parseLateDone(JSON.stringify([other, null, 3, { taskId: 'c' }, { ...done, at: null }])), [other]);
  assert.deepEqual(parseLateDone('{}'), []);
});
