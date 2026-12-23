import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withDescendants, withOpenDescendants } from './taskTree.ts';

const task = (id: string, parent_task_id: string | null = null) => ({ id, parent_task_id });

test('a delete takes the open tasks under a finished subtask, as the server does', () => {
  const open = [task('trip'), task('socks', 'pack'), task('left sock', 'socks'), task('other')];
  const completed = [task('pack', 'trip'), task('tickets', 'trip')];
  assert.deepEqual([...withOpenDescendants(open, completed, 'trip')].sort(), ['left sock', 'socks', 'trip']);
  assert.deepEqual([...withDescendants([...open, ...completed], 'trip')].sort(), ['left sock', 'pack', 'socks', 'tickets', 'trip']);
});

test('without the finished list a delete still takes what stands directly below', () => {
  assert.deepEqual([...withOpenDescendants([task('b', 'a'), task('a'), task('d', 'c')], undefined, 'a')].sort(), ['a', 'b']);
  assert.deepEqual([...withOpenDescendants([], [task('a')], 'a')], ['a']);
});
