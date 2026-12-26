import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Task } from '../../lib/shared.ts';

import { leadTask } from './nextTask.ts';

const row = (id: string, more: Partial<Task> = {}) => ({ id, due_at: '2026-01-05T00:00:00Z', completed_at: null, parent_task_id: null, ...more }) as Task;

test('지금 is the first row that can be started, never one that still waits', () => {
  const rows = [row('waits'), row('check'), row('sub', { parent_task_id: 'x' }), row('a'), row('b')];
  const focusable = new Set(['waits', 'sub', 'a', 'b']);
  assert.equal(leadTask(rows, focusable, new Map([['waits', 'waiting'], ['a', 'ready']])), 'a');
  assert.equal(leadTask(rows, focusable, new Map()), 'waits');
  assert.equal(leadTask([row('waits')], focusable, new Map([['waits', 'waiting']])), undefined);
  assert.equal(leadTask([], focusable, new Map()), undefined);
});
