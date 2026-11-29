import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Task } from '@/lib/shared';

import { withoutNestedSubtasks } from './dayEntries.ts';

const task = (id: string, parent: string | null = null) => ({ id, parent_task_id: parent }) as Task;

test('a subtask listed on the same day as its parent is left to the parent row', () => {
  const day = [task('a'), task('a1', 'a'), task('b1', 'b'), task('c')];
  assert.deepEqual(withoutNestedSubtasks(day).map((item) => item.id), ['a', 'b1', 'c']);
});

test('a day without parents keeps every task', () => {
  assert.deepEqual(withoutNestedSubtasks([task('x1', 'x')]).map((item) => item.id), ['x1']);
});
