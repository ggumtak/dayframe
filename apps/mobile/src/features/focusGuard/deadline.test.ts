import assert from 'node:assert/strict';
import { test } from 'node:test';

import { guardDeadline } from './deadline.ts';

test('guard follows extensions and pauses, includes short breaks, and releases at a long break', () => {
  const run = { started_at: new Date(0).toISOString(), planned_seconds: 60 };
  const mod = { pausedAt: null, pausedMs: 1000, extraSeconds: 5 };
  assert.equal(guardDeadline(run, 'pomodoro', mod, { seconds: 10, long: false }, null), 76_000);
  assert.equal(guardDeadline(run, 'pomodoro', mod, { seconds: 10, long: true }, null), 66_000);
  assert.equal(guardDeadline(run, 'pomodoro', { ...mod, pausedAt: 0 }, null, null), Number.MAX_SAFE_INTEGER);
  assert.equal(guardDeadline(run, 'stopwatch', mod, null, null), 0);
  assert.equal(guardDeadline(null, 'pomodoro', mod, null, { endsAt: 9000, long: false }), 9000);
  assert.equal(guardDeadline(null, 'pomodoro', mod, null, { endsAt: 9000, long: true }), 0);
  assert.equal(guardDeadline(null, 'pomodoro', mod, null, null), 0);
});
