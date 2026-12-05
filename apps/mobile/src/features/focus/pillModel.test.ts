import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DISMISS_HIT_RADIUS,
  DISMISS_TARGET_BOTTOM_OFFSET,
  DISMISS_TARGET_SIZE,
  dismissTargetCenter,
  focusPillSessionKey,
  isInsideDismissZone,
  isPillDismissedForSession,
  shouldResetDismissedPill,
  togglePillExpanded,
} from './pillModel.ts';

test('focusPillSessionKey derives distinct keys for running sessions, breaks, and idle state', () => {
  assert.equal(focusPillSessionKey(null, null), null);
  assert.equal(focusPillSessionKey({ id: 'sess-1' }, null), 'sess-1');
  assert.equal(focusPillSessionKey({ id: 'sess-1' }, { endsAt: 1700000000000 }), 'sess-1');
  assert.equal(focusPillSessionKey(null, { endsAt: 1700000000000 }), 'rest:1700000000000');
});

test('isPillDismissedForSession only hides the matching session and immediately shows a new session or break', () => {
  assert.equal(isPillDismissedForSession(null, 'sess-1'), false);
  assert.equal(isPillDismissedForSession('sess-1', null), false);
  assert.equal(isPillDismissedForSession('sess-1', 'sess-1'), true);
  assert.equal(isPillDismissedForSession('sess-1', 'sess-2'), false);
  assert.equal(isPillDismissedForSession('sess-1', 'rest:1700000000000'), false);
  assert.equal(isPillDismissedForSession('rest:1700000000000', 'rest:1700000000000'), true);
});

test('shouldResetDismissedPill clears dismissal on Focus tab visit or session transition', () => {
  assert.equal(shouldResetDismissedPill(null, 'sess-1', true), false);
  assert.equal(shouldResetDismissedPill('sess-1', 'sess-1', false), false);
  assert.equal(shouldResetDismissedPill('sess-1', 'sess-1', true), true);
  assert.equal(shouldResetDismissedPill('sess-1', 'sess-2', false), true);
  assert.equal(shouldResetDismissedPill('sess-1', null, false), true);
  assert.equal(shouldResetDismissedPill('sess-1', 'rest:123', false), true);
});

test('dismissTargetCenter and isInsideDismissZone compute accurate bottom-center hit detection', () => {
  const width = 400;
  const height = 860;
  const insetsBottom = 24;
  const center = dismissTargetCenter(width, height, insetsBottom);
  assert.deepEqual(center, {
    x: 200,
    y: height - insetsBottom - DISMISS_TARGET_BOTTOM_OFFSET - DISMISS_TARGET_SIZE / 2,
  });

  // Exact center and boundary points inside the hit radius
  assert.equal(isInsideDismissZone(center, width, height, insetsBottom), true);
  assert.equal(isInsideDismissZone({ x: center.x + DISMISS_HIT_RADIUS, y: center.y }, width, height, insetsBottom), true);
  assert.equal(isInsideDismissZone({ x: center.x, y: center.y - DISMISS_HIT_RADIUS }, width, height, insetsBottom), true);

  // Just outside the hit radius
  assert.equal(isInsideDismissZone({ x: center.x + DISMISS_HIT_RADIUS + 1, y: center.y }, width, height, insetsBottom), false);
  assert.equal(isInsideDismissZone({ x: center.x + 60, y: center.y - 60 }, width, height, insetsBottom), false); // dist ~84.85 > 84
  assert.equal(isInsideDismissZone({ x: 80, y: 120 }, width, height, insetsBottom), false);
});

test('togglePillExpanded toggles when idle and collapses whenever dragging', () => {
  assert.equal(togglePillExpanded(false, false), true);
  assert.equal(togglePillExpanded(true, false), false);
  assert.equal(togglePillExpanded(true, true), false);
  assert.equal(togglePillExpanded(false, true), false);
});
