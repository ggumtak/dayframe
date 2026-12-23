import assert from 'node:assert/strict';
import { test } from 'node:test';

import { recordKeys } from '../sync/records.ts';
import { habitSetTotal, openSetsOf, parseSetCount, setsForStart } from './setCountModel.ts';

const day = '2026-12-14';

test('with no count chosen a start stays as it was, without an end', () => {
  assert.equal(setsForStart(null, null, null, day), null);
  assert.equal(setsForStart(null, { remainingRounds: 2, totalRounds: 3 }, { left: 1, total: 3, day }, day), null);
});

test('a chosen count is the number of sets, and a start in its break goes on with the rest of them', () => {
  assert.deepEqual(setsForStart(3, null, null, day), { targetRounds: 3, totalRounds: 3 });
  assert.deepEqual(setsForStart(3, { remainingRounds: 2, totalRounds: 3 }, null, day), { targetRounds: 2, totalRounds: 3 });
  // A break of a habit's own 5 sets, or of a count chosen before, keeps its own end.
  assert.deepEqual(setsForStart(3, { remainingRounds: 4, totalRounds: 5 }, null, day), { targetRounds: 4, totalRounds: 5 });
  // A break of a run without an end has no sets to keep.
  assert.deepEqual(setsForStart(3, {}, null, day), { targetRounds: 3, totalRounds: 3 });
});

test('a skipped break keeps the place in the count for today, and only for that count', () => {
  const open = openSetsOf({ remainingRounds: 1, totalRounds: 3 }, day);
  assert.deepEqual(open, { left: 1, total: 3, day });
  assert.deepEqual(setsForStart(3, null, open, day), { targetRounds: 1, totalRounds: 3 });
  assert.deepEqual(setsForStart(4, null, open, day), { targetRounds: 4, totalRounds: 4 });
  assert.deepEqual(setsForStart(3, null, open, '2026-12-15'), { targetRounds: 3, totalRounds: 3 });
  assert.equal(openSetsOf(null, day), null);
  assert.equal(openSetsOf({}, day), null);
});

test('a count never changes how many sets a habit plans', () => {
  assert.equal(habitSetTotal(null, 5, 4), 5);
  assert.equal(habitSetTotal(null, undefined, 4), 4);
  assert.equal(habitSetTotal(3, 3, 4), 4);
  assert.equal(habitSetTotal(3, 3, null), null);
});

test('the count is read back safely and is not a synced record', () => {
  assert.equal(parseSetCount(3), 3);
  for (const bad of [null, 0, 1, 2.5, 99, '3', {}]) assert.equal(parseSetCount(bad), null);
  assert.equal(recordKeys.includes('dayframe-focus-set-count-v1'), false);
});
