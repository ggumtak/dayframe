import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dndDeadline } from './deadline.ts';

test('silence covers the focus stretch only: it follows extensions and stops for a pause, a break or the switch', () => {
  const run = { started_at: new Date(0).toISOString(), planned_seconds: 60 };
  const mod = { pausedAt: null, pausedMs: 1000, extraSeconds: 5 };
  assert.equal(dndDeadline(true, run, mod, false), 66_000);
  assert.equal(dndDeadline(true, run, { ...mod, pausedAt: 500 }, false), 0);
  assert.equal(dndDeadline(true, null, mod, false), 0);
  assert.equal(dndDeadline(false, run, mod, false), 0);
});

test('a stopwatch is silent up to its ceiling, which extensions do not move', () => {
  const run = { started_at: new Date(0).toISOString(), planned_seconds: 28_800 };
  assert.equal(dndDeadline(true, run, { pausedAt: null, pausedMs: 0, extraSeconds: 300 }, true), 28_800_000);
});
