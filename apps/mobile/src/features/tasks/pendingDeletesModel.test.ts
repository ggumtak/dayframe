import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePending, withoutPending, withPending } from './pendingDeletesModel.ts';

test('deletes waiting behind an undo are remembered once each and forgotten when undone or done', () => {
  let pending = withPending([], ['a', 'b']);
  pending = withPending(pending, ['b', 'c']);
  assert.deepEqual(pending, ['a', 'b', 'c']);
  assert.deepEqual(withoutPending(pending, ['b']), ['a', 'c']);
  assert.deepEqual(withoutPending(pending, ['x']), pending);
});

test('a stored list reads back strings only', () => {
  assert.deepEqual(parsePending('["a", 3, null, "b"]'), ['a', 'b']);
  assert.deepEqual(parsePending('{}'), []);
});
