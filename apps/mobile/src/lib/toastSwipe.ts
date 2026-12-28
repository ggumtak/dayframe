/** All in dp and dp a second, counted from where the finger came down. Sideways needs more than down. */
const DOWN = { far: 30, fast: 400 };
const ASIDE = { far: 56, fast: 600 };
/** A quick flick must still have gone this far. This far to the other side before is a swipe taken back. */
const FLICK = 12;
/** So much nearer to where it began than at its farthest, or on its way back this fast, a swipe was taken back. */
const BACK = { far: 16, fast: 400 };

/** The farthest a finger went to each side, and from where it began. A way upwards is no way. `back`: it was pulled back. */
export interface SwipePath { left: number; right: number; away: number; back: boolean }

const away = (x: number, y: number) => Math.hypot(x, Math.max(0, y));

export const swipeStart = (): SwipePath => ({ left: 0, right: 0, away: 0, back: false });

export function swipeOn(path: SwipePath, x: number, y: number): SwipePath {
  const now = away(x, y);
  return {
    left: Math.max(path.left, -x), right: Math.max(path.right, x), away: Math.max(path.away, now),
    back: path.back || path.away - now > BACK.far,
  };
}

/**
 * Whether a finger that lets go at `x`, `y` closes the message: down, left or right, with whatever curve a thumb draws.
 * One that was pulled back closes nothing, wherever the finger goes from there.
 */
export function swipeCloses(before: SwipePath, x: number, y: number, velocityX: number, velocityY: number): boolean {
  const now = away(x, y);
  const path = swipeOn(before, x, y);
  if (now === 0 || path.back) return false;
  if ((x * velocityX + Math.max(0, y) * velocityY) / now < -BACK.fast) return false;
  // A thumb that goes down may sway to both sides.
  if (y > DOWN.far || (y > FLICK && velocityY > DOWN.fast)) return true;
  if ((x < 0 ? path.right : path.left) > FLICK) return false;
  const side = Math.abs(x);
  return side > ASIDE.far || (side > FLICK && (x < 0 ? -velocityX : velocityX) > ASIDE.fast);
}
