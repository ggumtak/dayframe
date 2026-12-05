import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BREAK_GRACE_MS, PAUSE_QUIET_MS, quietDeadline } from './quietDeadline.ts';

const run = { started_at: new Date(0).toISOString(), planned_seconds: 60 };
const going = { pausedAt: null, pausedMs: 1000, extraSeconds: 5 };
const shortBreak = { seconds: 300 };

test('off is never quiet', () => {
  assert.equal(quietDeadline(false, true, run, going, false, shortBreak, null), 0);
  assert.equal(quietDeadline(false, false, run, going, false, null, null), 0);
});

test('by default only the focus stretch is quiet: not a pause, not a break', () => {
  assert.equal(quietDeadline(true, false, run, going, false, shortBreak, null), 66_000);
  assert.equal(quietDeadline(true, false, run, { ...going, pausedAt: 500 }, false, shortBreak, null), 0);
  assert.equal(quietDeadline(true, false, null, going, false, null, { endsAt: 9_000_000 }), 0);
});

test('spanning breaks: through short breaks and capped pauses, but long breaks always release', () => {
  const longBreak = { seconds: 900, long: true };
  // The round's end, plus the short break it earns, plus the grace for the next round.
  assert.equal(quietDeadline(true, true, run, going, false, shortBreak, null), 66_000 + 300_000 + BREAK_GRACE_MS);
  // A round earning a long break ends quiet mode right when the focus stretch finishes.
  assert.equal(quietDeadline(true, true, run, going, false, longBreak, null), 66_000);
  // A timer or stopwatch earns no break.
  assert.equal(quietDeadline(true, true, run, going, false, null, null), 66_000);
  // A pause keeps it quiet for an hour from when it began, then lets go.
  assert.equal(quietDeadline(true, true, run, { ...going, pausedAt: 40_000 }, false, shortBreak, null), 40_000 + PAUSE_QUIET_MS);
  // On a short break: until it ends, plus the grace.
  assert.equal(quietDeadline(true, true, null, going, false, null, { endsAt: 9_000_000, long: false }), 9_000_000 + BREAK_GRACE_MS);
  // On a long break: immediately released even when spanBreaks is enabled.
  assert.equal(quietDeadline(true, true, null, going, false, null, { endsAt: 9_000_000, long: true }), 0);
  // Nothing going on.
  assert.equal(quietDeadline(true, true, null, going, false, null, null), 0);
});

test('a stopwatch spans to its 8-hour ceiling, which extensions do not move', () => {
  const watch = { started_at: new Date(0).toISOString(), planned_seconds: 28_800 };
  assert.equal(quietDeadline(true, true, watch, { pausedAt: null, pausedMs: 0, extraSeconds: 300 }, true, null, null), 28_800_000);
});
