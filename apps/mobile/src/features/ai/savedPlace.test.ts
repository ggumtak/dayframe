import assert from 'node:assert/strict';
import { test } from 'node:test';

import { savedScope } from './savedPlace.ts';

test('tasks made from a memo are shown where all of them are', () => {
  assert.equal(savedScope([null]), 'inbox');
  assert.equal(savedScope([null, null]), 'inbox');
  assert.equal(savedScope(['work', 'work']), 'work');
  assert.equal(savedScope(['work', null]), 'all');
  assert.equal(savedScope(['work', 'home']), 'all');
});
