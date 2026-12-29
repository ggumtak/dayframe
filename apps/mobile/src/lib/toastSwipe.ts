/** All in dp and dp a second, counted from where the finger came down. Sideways needs more than down. */
const DOWN = { far: 30, fast: 400 };
const ASIDE = { far: 56, fast: 600 };
/** A quick flick must still have gone this far. */
const FLICK = 12;
/** So much nearer to where it began than before, or on its way back this fast, a swipe was taken back. */
const BACK = { far: 12, fast: 400 };

/** Where the finger is (a way upwards is no way), the farthest it was from where it began, and whether it was pulled back. */
export interface SwipePath { x: number; y: number; away: number; back: boolean }

export const swipeStart = (): SwipePath => ({ x: 0, y: 0, away: 0, back: false });

export function swipeOn(path: SwipePath, x: number, up: number): SwipePath {
  const y = Math.max(0, up);
  // Android tells only some points of the way: between two of them the finger may have come back past where it began.
  const dx = x - path.x, dy = y - path.y, length = dx * dx + dy * dy;
  const at = length ? Math.min(1, Math.max(0, -(path.x * dx + path.y * dy) / length)) : 0;
  const nearest = Math.hypot(path.x + at * dx, path.y + at * dy);
  return { x, y, away: Math.max(path.away, Math.hypot(x, y)), back: path.back || path.away - nearest > BACK.far };
}

/**
 * Whether a finger that lets go at `x`, `y` closes the message: down, left or right, with whatever curve a thumb draws.
 * One that was pulled back closes nothing, wherever the finger goes from there.
 */
export function swipeCloses(before: SwipePath, x: number, y: number, velocityX: number, velocityY: number): boolean {
  const path = swipeOn(before, x, y);
  const now = Math.hypot(path.x, path.y);
  if (now === 0 || path.back) return false;
  if ((path.x * velocityX + path.y * velocityY) / now < -BACK.fast) return false;
  if (y > DOWN.far || (y > FLICK && velocityY > DOWN.fast)) return true;
  const side = Math.abs(x);
  return side > ASIDE.far || (side > FLICK && (x < 0 ? -velocityX : velocityX) > ASIDE.fast);
}
