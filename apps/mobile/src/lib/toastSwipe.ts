/** All in dp and dp a second, counted from where the finger came down. Sideways needs more than down. */
const DOWN = { far: 30, fast: 400 };
const ASIDE = { far: 56, fast: 600 };
/** A quick flick must still have gone this far. */
const FLICK = 12;
/** Back this far from its farthest point, or this far to the other side before, a swipe was taken back. */
const BACK = 16;

/** The farthest a finger went to each side and down, all at least 0. */
export interface SwipePath { left: number; right: number; down: number }

export const swipeStart = (): SwipePath => ({ left: 0, right: 0, down: 0 });

export function swipeOn(path: SwipePath, x: number, y: number): SwipePath {
  return { left: Math.max(path.left, -x), right: Math.max(path.right, x), down: Math.max(path.down, y) };
}

/**
 * Whether a finger that lets go at `x`, `y` closes the message: down, left or right, with whatever drift a thumb adds.
 * A swipe on its way back closes nothing.
 */
export function swipeCloses(before: SwipePath, x: number, y: number, velocityX: number, velocityY: number): boolean {
  const path = swipeOn(before, x, y);
  const side = Math.abs(x);
  const outward = x < 0 ? -velocityX : velocityX;
  const [farthest, opposite] = x < 0 ? [path.left, path.right] : [path.right, path.left];
  const sideBack = farthest - side > BACK || opposite > BACK;
  if (!sideBack && outward > -ASIDE.fast && (side > ASIDE.far || (outward > ASIDE.fast && side > FLICK))) return true;
  // Mostly sideways and taken back: that it also came down a little does not count.
  if (sideBack && Math.max(path.left, path.right) > path.down) return false;
  return path.down - y <= BACK && velocityY > -DOWN.fast && (y > DOWN.far || (velocityY > DOWN.fast && y > FLICK));
}
