import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyEdgeInsets, clampDragOffset, classifyRelease, DRAG_BOUND_OVERSHOOT, DROP_SETTLE_MS, EDGE_SPEED_MAX, EDGE_SPEED_MIN, EDGE_START_SLOP, EDGE_ZONE, edgeScrollStep, HOLD_SLOP, HOLD_TOLERANCE, isListBoundaryReached, isPressBlocked, leftHold, moveItem, nextScroll, releaseMotion, resolvePendingMove, settleDistance, slotFor, TAP_GUARD_MS, travelOf,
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

test('clampDragOffset bounds lifted row visual travel near list ends', () => {
  assert.equal(clampDragOffset(rows, 1, rows.length, 0), 0);
  assert.equal(clampDragOffset(rows, 1, rows.length, -500), -50 - DRAG_BOUND_OVERSHOOT);
  assert.equal(clampDragOffset(rows, 1, rows.length, 500), 80 + 50 + DRAG_BOUND_OVERSHOOT);
  assert.equal(clampDragOffset([], 0, 0, 100), 0);
});

test('API 37 releases Echo at y=229 even when the last update overshot to y=217', () => {
  const sizes = [48, 48, 48, 48, 47, 47];
  const lift = { startX: 38, startY: 387, startScroll: 0, maxTravel: 170 };
  const slot = (dy: number) => slotFor(sizes, 4, sizes.length, clampDragOffset(sizes, 4, sizes.length, dy));
  assert.equal(slot(217 - lift.startY), 0);
  const up = { absoluteX: 38, absoluteY: 229, translationY: -131 };
  const release = releaseMotion(lift, up, 0);
  assert.deepEqual(release, { translationX: 0, translationY: -158, maxTravel: 170 });
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd', 'e', 'f'], 4, slot(release.translationY)), ['a', 'e', 'b', 'c', 'd', 'f']);
});

test('smoke run 5 lands Echo between Alpha and Bravo across observed API 37 release offsets', () => {
  const sizes = [45, 45, 45, 45, 53, 47];
  const lift = { startX: 38, startY: 377, startScroll: 0, maxTravel: 164 };
  const order = (absoluteY: number) => {
    const { translationY } = releaseMotion(lift, { absoluteX: 38, absoluteY }, 0);
    const slot = slotFor(sizes, 4, sizes.length, clampDragOffset(sizes, 4, sizes.length, translationY));
    return moveItem(['a', 'b', 'c', 'd', 'e', 'f'], 4, slot).join(',');
  };
  assert.equal(order(225), 'a,e,b,c,d,f');
  for (const y of [213, 214]) assert.equal(order(y), 'e,a,b,c,d,f');
  const target = lift.startY - sizes[1] - sizes[2] - sizes[3];
  assert.equal(target, lift.startY + settleDistance(sizes, 4, 1));
  for (let offset = -12; offset <= 12; offset++) assert.equal(order(target + offset), 'a,e,b,c,d,f');
});

test('release counts final finger motion and edge scroll once, preserving hold and cancel', () => {
  const lift = { startX: 20, startY: 120, startScroll: 50, maxTravel: 0 };
  const end = { absoluteX: 23, absoluteY: 124 };
  const still = releaseMotion(lift, end, 50);
  assert.equal(classifyRelease({ ...still, success: true, canHold: true }), 'hold');
  const scrolled = releaseMotion(lift, end, 90);
  assert.equal(scrolled.translationY, 44);
  assert.equal(scrolled.translationX, 3);
  assert.equal(classifyRelease({ ...scrolled, success: true, canHold: true }), 'drop');
  assert.equal(classifyRelease({ ...scrolled, success: false, canHold: true }), 'cancel');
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

test('taps are blocked while a row is held and at least until the drop settles', () => {
  assert.ok(TAP_GUARD_MS >= DROP_SETTLE_MS, 'tap guard must outlast drop settle timer');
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

test('resolvePendingMove maps a pending drop by keys across concurrent list edits', () => {
  assert.deepEqual(resolvePendingMove(['x', 'a', 'b', 'c'], 'a', 'c'), { from: 1, to: 3 });
  assert.equal(resolvePendingMove(['a', 'b'], 'a', 'a'), null);
  assert.equal(resolvePendingMove(['b', 'c'], 'a', 'c'), null);
});

test('a finger may wander up to HOLD_TOLERANCE before the pick-up, more than the 8 dp touch slop', () => {
  assert.ok(HOLD_TOLERANCE >= 10);
  assert.equal(leftHold(5, 4), false); // the smoke test's jitter
  assert.equal(leftHold(8, 6), false); // the same jitter after Android 17's touch resampling (10 dp)
  assert.equal(leftHold(0, 12), false);
  assert.equal(leftHold(0, 12.5), true);
  assert.equal(leftHold(-20, 0), true); // a swipe
});

test('a row held near an edge of the list scrolls it, faster towards the edge, capped', () => {
  assert.equal(EDGE_ZONE, 88);
  assert.equal(EDGE_SPEED_MIN, 3.0);
  assert.equal(EDGE_SPEED_MAX, 15.5);
  assert.equal(EDGE_START_SLOP, 4);
  const top = 100;
  const bottom = 500;
  assert.equal(edgeScrollStep(300, top, bottom), 0); // the middle
  assert.equal(edgeScrollStep(top + EDGE_ZONE + 1, top, bottom), 0); // just outside the top zone
  // At the zone's inner border: the slowest speed, up.
  assert.ok(Math.abs(edgeScrollStep(top + EDGE_ZONE - 0.01, top, bottom) + EDGE_SPEED_MIN) < 0.01);
  const near = edgeScrollStep(top + 10, top, bottom);
  const nearer = edgeScrollStep(top + 2, top, bottom);
  assert.ok(near < 0 && nearer < near, 'faster towards the top edge');
  assert.equal(edgeScrollStep(top - 40, top, bottom), -EDGE_SPEED_MAX); // above the frame: capped
  assert.equal(edgeScrollStep(bottom + 40, top, bottom), EDGE_SPEED_MAX); // below it: capped, down
  assert.ok(edgeScrollStep(bottom - 5, top, bottom) > edgeScrollStep(bottom - 50, top, bottom));
  // A frame shorter than two zones splits in half rather than scrolling everywhere.
  assert.equal(edgeScrollStep(150, 100, 200), 0);
});

test('applyEdgeInsets shrinks usable viewport edges without inverting short viewports', () => {
  assert.deepEqual(applyEdgeInsets(100, 700, { top: 20, bottom: 64 }), { top: 120, bottom: 636 });
  assert.deepEqual(applyEdgeInsets(100, 200, { top: 60, bottom: 60 }), { top: 100, bottom: 200 });
  assert.deepEqual(applyEdgeInsets(100, 700), { top: 100, bottom: 700 });
});

test('isListBoundaryReached stops auto-scroll once the first or last slot is comfortably inside the viewport', () => {
  // Still scrolling down to reveal off-screen last slot -> must keep scrolling.
  assert.equal(isListBoundaryReached({
    step: 8, slot: 15, count: 16, rawDistance: 700, minOffset: -74, maxOffset: 668,
    boundarySlotY: 440, top: 100, bottom: 460, margin: 88,
  }), false);
  // Last slot has scrolled cleanly inside viewport and row hit bottom bound -> stop scrolling into sibling cards.
  assert.equal(isListBoundaryReached({
    step: 8, slot: 15, count: 16, rawDistance: 700, minOffset: -74, maxOffset: 668,
    boundarySlotY: 360, top: 100, bottom: 460, margin: 88,
  }), true);
  // Top boundary: stops only once slot 0 is cleanly below top + margin.
  assert.equal(isListBoundaryReached({
    step: -8, slot: 0, count: 16, rawDistance: -300, minOffset: -254, maxOffset: 500,
    boundarySlotY: 140, top: 100, bottom: 460, margin: 88,
  }), false);
  assert.equal(isListBoundaryReached({
    step: -8, slot: 0, count: 16, rawDistance: -300, minOffset: -254, maxOffset: 500,
    boundarySlotY: 192, top: 100, bottom: 460, margin: 88,
  }), true);
  // Never stops while still on an interior slot.
  assert.equal(isListBoundaryReached({
    step: 8, slot: 8, count: 16, rawDistance: 700, minOffset: -74, maxOffset: 668,
    boundarySlotY: 200, top: 100, bottom: 460, margin: 88,
  }), false);
});

test('auto-scroll stops at the ends of the content', () => {
  assert.equal(nextScroll(5, -14, 600), 0);
  assert.equal(nextScroll(595, 14, 600), 600);
  assert.equal(nextScroll(300, 14, 600), 314);
  assert.equal(nextScroll(0, 14, 0), 0); // nothing to scroll
});

test('minSlot = 1 keeps rows below a leading section header while allowing entry into empty groups', () => {
  // [0: H:아침(36), 1: H:오후(36), 2: HabitA(56), 3: H:저녁(36)]
  const grouped = [36, 36, 56, 36];
  // Dragging HabitA (index 2) up past H:오후 (index 1) lands in slot 1 (inside empty 아침).
  assert.equal(slotFor(grouped, 2, grouped.length, -20, 1), 1);
  // Dragging far upward still clamps at slot 1, never crossing above H:아침 (slot 0).
  assert.equal(slotFor(grouped, 2, grouped.length, -500, 1), 1);
  // Dragging HabitA (index 2) down past H:저녁 (index 3) lands in slot 3 (inside 저녁).
  assert.equal(slotFor(grouped, 2, grouped.length, 20, 1), 3);

  // First habit right under H:아침 ([0: H:아침, 1: HabitA, 2: H:오후, 3: H:저녁]) cannot cross above slot 1.
  const firstMorning = [36, 56, 36, 36];
  assert.equal(slotFor(firstMorning, 1, firstMorning.length, -200, 1), 1);
  assert.equal(slotFor(firstMorning, 1, firstMorning.length, 20, 1), 2);
  assert.equal(slotFor(firstMorning, 1, firstMorning.length, 36 + 20, 1), 3);

  // clampDragOffset respects minSlot = 1.
  assert.equal(clampDragOffset(grouped, 2, grouped.length, -500, DRAG_BOUND_OVERSHOOT, 1), -36 - DRAG_BOUND_OVERSHOOT);
  assert.equal(clampDragOffset(firstMorning, 1, firstMorning.length, -500, DRAG_BOUND_OVERSHOOT, 1), -DRAG_BOUND_OVERSHOOT);
  assert.equal(clampDragOffset(firstMorning, 1, firstMorning.length, 500, DRAG_BOUND_OVERSHOOT, 1), 36 + 36 + DRAG_BOUND_OVERSHOOT);

  // isListBoundaryReached treats minSlot as the top boundary for auto-scroll.
  assert.equal(isListBoundaryReached({
    step: -8, slot: 1, count: 4, rawDistance: -100, minOffset: -60, maxOffset: 100,
    boundarySlotY: 200, top: 100, bottom: 460, margin: 88, minSlot: 1,
  }), true);
  assert.equal(isListBoundaryReached({
    step: -8, slot: 2, count: 4, rawDistance: -100, minOffset: -60, maxOffset: 100,
    boundarySlotY: 200, top: 100, bottom: 460, margin: 88, minSlot: 1,
  }), false);
});

