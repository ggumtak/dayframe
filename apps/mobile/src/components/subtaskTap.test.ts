import assert from 'node:assert/strict';
import test from 'node:test';

import { HOLD_DELAY_MS, HOLD_INPUT_GRACE_MS } from './sortableLogic.ts';
import { createSubtaskTap } from './subtaskTap.ts';

test('a stationary short touch waits for the press, then toggles exactly once', () => {
  const tap = createSubtaskTap();
  tap.start(30, 60, 1, 1000);
  tap.move(33, 64, 1);
  assert.equal(tap.release(1120), null);
  assert.equal(tap.release(1120, true), 'toggle');
  assert.equal(tap.release(1120, true), null);
});

test('a hold owns its release, even if the JS timer has not run yet', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tap = createSubtaskTap();
  tap.start(5, 10, 1, 1000);
  assert.equal(tap.release(1000 + HOLD_DELAY_MS - 1), null);
  assert.equal(tap.release(1000 + HOLD_DELAY_MS), 'menu');
  assert.equal(tap.release(1530, true), null);
  tap.start(5, 10, 1, 2000);
  let opened = 0;
  tap.queueMenu(() => opened++);
  t.mock.timers.tick(HOLD_INPUT_GRACE_MS);
  assert.equal(opened, 1);
  assert.equal(tap.release(2540, true), null);
});

test('a busy JS queue never converts a short tap into a hold or a hold into a check', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tap = createSubtaskTap();
  for (const duration of [120, 530]) {
    tap.start(30, 60, 1, 100);
    tap.queueMenu(() => assert.fail('the queued callback should have been cancelled'));
    t.mock.timers.tick(HOLD_INPUT_GRACE_MS - 1);
    assert.equal(tap.release(100 + duration), duration === 120 ? 'toggle' : 'menu');
    assert.equal(tap.release(100 + duration, true), null);
    t.mock.timers.tick(HOLD_INPUT_GRACE_MS);
  }
});

test('cancels, pans, swipes and extra fingers stay cancelled even if the finger comes back', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tap = createSubtaskTap();
  for (const [dx, dy, fingers] of [[8, 0, 1], [-9, 0, 1], [0, -8, 1], [7, 4, 1], [0, 0, 2], [0, 32, 0]]) {
    tap.start(30, 60, 1, 0);
    tap.queueMenu(() => assert.fail('no menu after movement'));
    tap.move(30 + dx, 60 + dy, fingers);
    tap.move(30, 60, 0);
    assert.equal(tap.consumed(), true);
    assert.equal(tap.release(120, true), null);
    assert.equal(tap.release(600, true), null);
    t.mock.timers.tick(HOLD_INPUT_GRACE_MS);
  }
  tap.start(5, 10, 1);
  tap.cancel();
  assert.equal(tap.release(150, true), null);
  tap.start(5, 10, 2);
  assert.equal(tap.release(150, true), null);
});
