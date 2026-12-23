import assert from 'node:assert/strict';
import { test } from 'node:test';

import { litRepeatDays, toggleRepeatDay } from './repeatDays.ts';

test('a weekly repeat without weekdays lights the day it starts from, and another day joins it', () => {
  assert.deepEqual(litRepeatDays([], 4), ['TH']);
  assert.deepEqual(toggleRepeatDay([], 4, 'MO'), ['TH', 'MO']);
  assert.deepEqual(toggleRepeatDay(['TH', 'MO'], 4, 'TH'), ['MO']);
  // The last day cannot be taken away: the rule falls back on its first day, which stays lit.
  assert.deepEqual(litRepeatDays(toggleRepeatDay([], 4, 'TH'), 4), ['TH']);
});

test('named weekdays stand by themselves, and a repeat counted from completion lights none', () => {
  assert.deepEqual(litRepeatDays(['MO', 'WE'], 4), ['MO', 'WE']);
  assert.deepEqual(litRepeatDays([], null), []);
  assert.deepEqual(toggleRepeatDay([], null, 'SU'), ['SU']);
});
