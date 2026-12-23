import assert from 'node:assert/strict';
import { test } from 'node:test';

import { completionPlan } from '../../../../../packages/shared/completionPlan.ts';

const t = (id: string, parent: string | null = null, repeat = false) => ({ id, parent_task_id: parent, recurrence_rule: repeat ? 'FREQ=DAILY' : null });
const ids = (list: readonly { id: string }[]) => list.map((item) => item.id);

test('completing several selected one-off tasks takes their open subtasks along (BatchBar)', () => {
  const open = [t('a'), t('a1', 'a'), t('a1x', 'a1'), t('b'), t('b1', 'b'), t('c')];
  const plan = completionPlan([open[0], open[3]], open, []);
  assert.deepEqual(ids(plan.complete), ['a', 'a1', 'a1x', 'b', 'b1']);
  assert.equal(plan.carried, 3);
  assert.deepEqual(plan.reopen, []);
});

test('a subtask selected together with its parent is completed once', () => {
  const open = [t('a'), t('a1', 'a')];
  assert.deepEqual(ids(completionPlan([open[0], open[1]], open, []).complete), ['a', 'a1']);
});

test('a repeating checklist reopens its completed subtasks and leaves the open ones alone', () => {
  const routine = t('r', null, true);
  const plan = completionPlan([routine], [routine, t('r1', 'r')], [t('r2', 'r'), t('x2', 'x')]);
  assert.deepEqual(ids(plan.complete), ['r']);
  assert.deepEqual(ids(plan.reopen), ['r2']);
});
