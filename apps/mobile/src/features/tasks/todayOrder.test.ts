import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manualRank, withSectionOrder } from './todayOrder.ts';

test('dragging a Today section preserves the other sections and handles new tasks', () => {
  const ids = withSectionOrder(['past','current','A','B','evening'], ['B','A']);
  assert.deepEqual(ids, ['past','current','B','A','evening']);
  assert.deepEqual(['C','A','B'].map(id => ({ id })).sort(manualRank(ids)).map(t => t.id), ['B','A','C']);
});
