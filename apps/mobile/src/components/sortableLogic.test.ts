import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  classifyRelease, HOLD_SLOP, HOLD_TOLERANCE, isPressBlocked, leftHold, moveItem, settleDistance, slotFor, TAP_GUARD_MS, travelOf,
} from './sortableLogic.ts';

const rows = [50, 50, 80, 50];

test('slotFor crosses a neighbour only past its midpoint', () => {
  assert.equal(slotFor(rows, 1, rows.length, 0), 1);
  assert.equal(slotFor(rows, 1, rows.length, 39), 1);
  assert.equal(slotFor(rows, 1, rows.length, 41), 2);
  assert.equal(slotFor(rows, 1, rows.length, 80 + 26), 3);
  assert.equal(slotFor(rows, 1, rows.length, 10_000), 3);
  assert.equal(slotFor(rows, 1, rows.length, -24), 1);
  assert.equal(slotFor(rows, 1, rows.length, -26), 0);
  assert.equal(slotFor(rows, 0, rows.length, -500), 0);
});

test('slotFor treats missing measurements as zero height instead of throwing', () => {
  assert.equal(slotFor([], 0, 3, 10), 2);
});

test('settleDistance is the sum of the rows passed over', () => {
  assert.equal(settleDistance(rows, 1, 1), 0);
  assert.equal(settleDistance(rows, 1, 3), 80 + 50);
  assert.equal(settleDistance(rows, 2, 0), -(50 + 50));
});

test('a release that never moved is a hold; a moved one is a drop', () => {
  const base = { success: true, translationX: 0, translationY: 0, canHold: true };
  assert.equal(classifyRelease({ ...base, maxTravel: 0 }), 'hold');
  assert.equal(classifyRelease({ ...base, maxTravel: HOLD_SLOP - 0.5, translationY: 3 }), 'hold');
  assert.equal(classifyRelease({ ...base, maxTravel: 40, translationY: 40 }), 'drop');
  // Dragged away and brought back: still a drag, so the selection does not open by surprise.
  assert.equal(classifyRelease({ ...base, maxTravel: 60, translationY: 2 }), 'drop');
  assert.equal(classifyRelease({ ...base, maxTravel: 4, translationX: 9 }), 'drop');
});

test('a cancelled gesture is never a hold or a drop', () => {
  assert.equal(classifyRelease({ success: false, maxTravel: 0, translationX: 0, translationY: 0, canHold: true }), 'cancel');
  assert.equal(classifyRelease({ success: false, maxTravel: 90, translationX: 0, translationY: 90, canHold: true }), 'cancel');
});

test('a still release with no hold listener does nothing', () => {
  assert.equal(classifyRelease({ success: true, maxTravel: 0, translationX: 0, translationY: 0, canHold: false }), 'cancel');
});

test('travelOf is the straight-line distance', () => {
  assert.equal(travelOf(3, 4), 5);
});

test('taps are blocked while a row is held and briefly after release', () => {
  assert.equal(isPressBlocked({ activeIndex: -1, endedAt: 0 }, 1_000), false);
  assert.equal(isPressBlocked({ activeIndex: 2, endedAt: 0 }, 1_000), true);
  assert.equal(isPressBlocked({ activeIndex: -1, endedAt: 1_000 }, 1_000 + TAP_GUARD_MS - 1), true);
  assert.equal(isPressBlocked({ activeIndex: -1, endedAt: 1_000 }, 1_000 + TAP_GUARD_MS), false);
});

test('moveItem moves one item and leaves bad moves alone', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
  const same = ['a', 'b'];
  assert.equal(moveItem(same, 1, 1), same);
  assert.equal(moveItem(same, 0, 5), same);
});

test('a finger may wander up to HOLD_TOLERANCE before the pick-up, more than the 8 dp touch slop', () => {
  assert.ok(HOLD_TOLERANCE >= 10);
  assert.equal(leftHold(5, 4), false); // the smoke test's jitter
  assert.equal(leftHold(8, 6), false); // the same jitter after Android 17's touch resampling (10 dp)
  assert.equal(leftHold(0, 12), false);
  assert.equal(leftHold(0, 12.5), true);
  assert.equal(leftHold(-20, 0), true); // a swipe
});
