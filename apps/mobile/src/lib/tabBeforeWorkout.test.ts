import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rememberTab, tabBeforeWorkout } from './tabBeforeWorkout.ts';

test('← on a live workout goes to the last tab that is not 운동, or 할 일', () => {
  assert.equal(tabBeforeWorkout(), '/');
  rememberTab('workout');
  assert.equal(tabBeforeWorkout(), '/');
  for (const name of ['habits', 'workout', undefined, 'skin']) rememberTab(name);
  assert.equal(tabBeforeWorkout(), '/habits');
  rememberTab('index');
  rememberTab('workout');
  assert.equal(tabBeforeWorkout(), '/');
});
