import assert from 'node:assert/strict';
import { test } from 'node:test';

import { recordKeys } from '../sync/records.ts';
import { followsPlan, openSetsOf, parseSetCount, setsForStart, takesCount } from './setCountModel.ts';

const day = '2026-12-14';
const now = Date.parse('2026-12-14T21:00:00Z');
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

test('with no count chosen a start stays as it was, without an end', () => {
  assert.equal(setsForStart(null, null, null, day), null);
  assert.equal(setsForStart(null, { remainingRounds: 2, totalRounds: 3 }, { left: 1, total: 3, day }, day), null);
});

test('a chosen count is the number of sets, and a start in its break goes on with the rest of them', () => {
  assert.deepEqual(setsForStart(3, null, null, day), { targetRounds: 3, totalRounds: 3 });
  assert.deepEqual(setsForStart(3, { remainingRounds: 2, totalRounds: 3 }, null, day), { targetRounds: 2, totalRounds: 3 });
  // A break of a habit's own 5 sets, or of a count chosen before, keeps its own end.
  assert.deepEqual(setsForStart(3, { remainingRounds: 4, totalRounds: 5 }, null, day), { targetRounds: 4, totalRounds: 5 });
  // A break of a run without an end goes on without one, and the screen names no end either.
  assert.equal(setsForStart(3, {}, null, day), null);
});

test('a skipped break keeps the place in the count for today, and only for that count', () => {
  const open = openSetsOf({ remainingRounds: 1, totalRounds: 3 }, now, dayOf);
  assert.deepEqual(open, { left: 1, total: 3, day });
  assert.deepEqual(setsForStart(3, null, open, day), { targetRounds: 1, totalRounds: 3 });
  assert.deepEqual(setsForStart(4, null, open, day), { targetRounds: 4, totalRounds: 4 });
  assert.deepEqual(setsForStart(3, null, open, '2026-12-15'), { targetRounds: 3, totalRounds: 3 });
  assert.equal(openSetsOf(null, now, dayOf), null);
  assert.equal(openSetsOf({}, now, dayOf), null);
});

test('a break that ended yesterday leaves nothing for today, however late the app notices', () => {
  const morning = Date.parse('2026-12-15T07:00:00Z');
  const open = openSetsOf({ remainingRounds: 2, totalRounds: 3, endsAt: now }, morning, dayOf);
  assert.equal(open?.day, day);
  assert.deepEqual(setsForStart(3, null, open, '2026-12-15'), { targetRounds: 3, totalRounds: 3 });
  // A break skipped before its end belongs to the day it is skipped on, not to the day it would have ended.
  assert.equal(openSetsOf({ remainingRounds: 2, totalRounds: 3, endsAt: morning }, now, dayOf)?.day, day);
});

test('a habit with sets of its own runs those, not the count', () => {
  assert.deepEqual(setsForStart(2, null, null, day, { left: 4, total: 5 }), { targetRounds: 4, totalRounds: 5 });
  assert.deepEqual(setsForStart(2, null, { left: 1, total: 2, day }, day, { left: 5, total: 5 }), { targetRounds: 5, totalRounds: 5 });
  assert.equal(setsForStart(null, null, null, day, { left: 4, total: 5 }), null);
});

test('the count goes with a plain start only', () => {
  assert.equal(takesCount(undefined), true);
  assert.equal(takesCount({ mode: 'pomodoro' }), true);
  // The next set of a run without an end, a set with a number of its own, and a set a run waits for.
  assert.equal(takesCount({ mode: 'pomodoro', targetRounds: null }), false);
  assert.equal(takesCount({ targetRounds: 2 }), false);
  assert.equal(takesCount({ sessionId: 's' }), false);
});

test("a count chosen instead of a task's plan is not taken for the plan", () => {
  const plan = { rest: 5, rounds: 4 };
  assert.equal(followsPlan(plan, { totalRounds: 4, shortBreakMinutes: 5 }), true);
  assert.equal(followsPlan(plan, { totalRounds: 6, shortBreakMinutes: 5 }), false);
  assert.equal(followsPlan(plan, {}), false);
  assert.equal(followsPlan(undefined, { totalRounds: 4, shortBreakMinutes: 5 }), false);
});

test('the count is read back safely and is not a synced record', () => {
  assert.equal(parseSetCount(3), 3);
  for (const bad of [null, 0, 1, 2.5, 99, '3', {}]) assert.equal(parseSetCount(bad), null);
  assert.equal(recordKeys.includes('dayframe-focus-set-count-v1'), false);
});
