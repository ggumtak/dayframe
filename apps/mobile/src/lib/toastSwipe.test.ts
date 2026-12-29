import assert from 'node:assert/strict';
import test from 'node:test';

import { swipeCloses, swipeOn, swipeStart } from './toastSwipe.ts';

/** The points a finger passes, then its speed as it lets go at the last one. */
const swipe = (points: [number, number][], vx = 0, vy = 0) => {
  const [x, y] = points[points.length - 1];
  return swipeCloses(points.slice(0, -1).reduce((path, [px, py]) => swipeOn(path, px, py), swipeStart()), x, y, vx, vy);
};

test('a swipe left, right or down closes the message, slow or quick', () => {
  assert.equal(swipe([[30, 0], [70, 0]]), true);
  assert.equal(swipe([[-30, 0], [-70, 0]]), true);
  assert.equal(swipe([[0, 20], [0, 40]]), true);
  assert.equal(swipe([[20, 0]], 900), true);
  assert.equal(swipe([[-20, 0]], -900), true);
  assert.equal(swipe([[0, 15]], 0, 700), true);
});

test('the drift of a thumb does not matter', () => {
  assert.equal(swipe([[50, -10], [100, -20]], 300, -100), true);
  assert.equal(swipe([[-50, -25], [-100, -40]], -300, -200), true);
  assert.equal(swipe([[50, 30], [100, 5]], 300, -200), true);
  assert.equal(swipe([[18, 25], [0, 60]], -100, 300), true);
  assert.equal(swipe([[-18, 25], [5, 60]], 100, 300), true);
  assert.equal(swipe([[20, 18], [40, 35]], 200, 200), true);
  assert.equal(swipe([[18, 25], [-5, 60]], -100, 300), true);
  assert.equal(swipe([[-14, 12], [-11, 18], [-5, 23], [0, 28]], 500, 500), true);
  assert.equal(swipe([[14, 12], [11, 18], [5, 23], [0, 28]], -500, 500), true);
  assert.equal(swipe([[-14, 12], [-11, 18], [-5, 23], [0, 28], [64, 28]], 960), true);
  // In a bow, always farther from where it began.
  assert.equal(swipe([[60, 10], [59, 24], [54, 40], [42, 58]], -300, 500), true);
  // The last point may lie well past the one before it.
  assert.equal(swipe([[20, 0], [90, 0]], 800), true);
});

test('a short or upward move closes nothing', () => {
  assert.equal(swipe([[30, 0]], 100), false);
  assert.equal(swipe([[0, 20]], 0, 100), false);
  assert.equal(swipe([[5, 0]], 900), false);
  assert.equal(swipe([[0, -60]], 0, -900), false);
  assert.equal(swipe([[0, -60], [0, -20]], 0, 900), false);
});

test('a swipe taken back closes nothing', () => {
  // Back to near the start, past it, quickly from a short way out, across it, and slanted down on the way back.
  assert.equal(swipe([[80, 0], [15, 0]], -850), false);
  assert.equal(swipe([[80, 0], [-15, 0]], -850), false);
  assert.equal(swipe([[29, 0], [14, 0]], -800), false);
  assert.equal(swipe([[24, 0], [-28, 0]], -800), false);
  assert.equal(swipe([[80, 0], [25, 15]], -900, 450), false);
  assert.equal(swipe([[15, 0], [-15, 0]], -900), false);
  assert.equal(swipe([[40, 0], [0, 4], [-30, 19]], -900, 450), false);
  assert.equal(swipe([[60, 0], [0, 0], [-25, 16], [-50, 32]], -1000, 640), false);
  assert.equal(swipe([[15, 0], [0, 0], [-15, 7], [-30, 15]], -900, 480), false);
  // Back past where it began between two points.
  assert.equal(swipe([[18, 0], [9, 0], [-9, 0], [-45, 0], [-60, 6], [-76, 32]], -960, 900), false);
  assert.equal(swipe([[80, 40], [66, 33]], -700, -350), false);
  assert.equal(swipe([[60, 70], [58, 30]], 0, -300), false);
  assert.equal(swipe([[75, 0], [62, 0]], -900), false);
  assert.equal(swipe([[0, 60], [0, 35]], 0, -100), false);
  assert.equal(swipe([[0, 45], [0, 34]], 0, -900), false);
});
