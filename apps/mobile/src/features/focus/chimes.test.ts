import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chimeTimes } from './chimes.ts';

const run = { started_at: new Date(0).toISOString(), planned_seconds: 60 };
const mod = { pausedAt: null, pausedMs: 1000, extraSeconds: 5 };

test('a pomodoro chimes as the round ends and again as its break ends', () => {
  assert.deepEqual(chimeTimes(run, 'pomodoro', mod, { seconds: 10 }, null, 0), [{ at: 66_000, rising: false }, { at: 76_000, rising: true }]);
  assert.deepEqual(chimeTimes(run, 'timer', mod, { seconds: 10 }, null, 0), [{ at: 66_000, rising: false }]);
  // Moments already behind are dropped.
  assert.deepEqual(chimeTimes(run, 'pomodoro', mod, { seconds: 10 }, null, 70_000), [{ at: 76_000, rising: true }]);
});

test('paused and stopwatch time is silent; a break chimes as it ends', () => {
  assert.deepEqual(chimeTimes(run, 'pomodoro', { ...mod, pausedAt: 5 }, { seconds: 10 }, null, 0), []);
  assert.deepEqual(chimeTimes(run, 'stopwatch', mod, null, null, 0), []);
  assert.deepEqual(chimeTimes(null, 'pomodoro', mod, null, { endsAt: 9000 }, 0), [{ at: 9000, rising: true }]);
  assert.deepEqual(chimeTimes(null, 'pomodoro', mod, null, null, 0), []);
});
