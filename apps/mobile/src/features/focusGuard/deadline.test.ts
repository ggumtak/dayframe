import assert from 'node:assert/strict';
import { test } from 'node:test';

import { guardDeadline, PAUSE_GUARD_MS } from './deadline.ts';

test('guard follows extensions and pauses (an hour at most), includes short breaks, and releases at a long break', () => {
  const run = { started_at: new Date(0).toISOString(), planned_seconds: 60 };
  const mod = { pausedAt: null, pausedMs: 1000, extraSeconds: 5 };
  assert.equal(guardDeadline(run, 'pomodoro', mod, { seconds: 10, long: false }, null), 76_000);
  assert.equal(guardDeadline(run, 'pomodoro', mod, { seconds: 10, long: true }, null), 66_000);
  // A pause blocks for an hour at most, as a paused routine run does.
  assert.equal(PAUSE_GUARD_MS, 60 * 60_000);
  assert.equal(guardDeadline(run, 'pomodoro', { ...mod, pausedAt: 5000 }, null, null), 5000 + PAUSE_GUARD_MS);
  assert.equal(guardDeadline(run, 'stopwatch', mod, null, null), 0);
  assert.equal(guardDeadline(null, 'pomodoro', mod, null, { endsAt: 9000, long: false }), 9000);
  assert.equal(guardDeadline(null, 'pomodoro', mod, null, { endsAt: 9000, long: true }), 0);
  assert.equal(guardDeadline(null, 'pomodoro', mod, null, null), 0);
});
