import assert from 'node:assert/strict';
import { test } from 'node:test';

import { orderByIds } from './order.ts';

test('habits follow the saved order, and new ones stay after it in the order they came', () => {
  const habits = ['water', 'walk', 'read', 'sleep'].map((id) => ({ id }));
  assert.deepEqual(orderByIds(habits, ['read', 'gone', 'water']).map((h) => h.id), ['read', 'water', 'walk', 'sleep']);
  assert.equal(orderByIds(habits, []), habits);
  assert.equal(orderByIds(habits, ['water', 'walk']), habits);
});
