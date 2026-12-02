// The decisions behind SortableList's gesture, kept free of React Native so node:test can check them.
// The gesture itself (react-native-gesture-handler Pan with `activateAfterLongPress`) only reports numbers; these
// functions turn them into "which slot", "how far to slide" and "was that a hold, a drop or nothing".

/** How long a finger must stay still before a row is picked up (Pan `activateAfterLongPress`, ms). */
export const HOLD_DELAY_MS = 280;

/**
 * How far (dp) a finger may wander while it waits for the pick-up. Wider than Android's touch slop (8 dp, where Pan's own
 * `activateAfterLongPress` gives up): a real fingertip shifts a few dp while held, and the system's touch resampling
 * can stretch the first move further. A larger, faster move before the pick-up is a scroll or a swipe instead. Past
 * the ScrollView's own slop a vertical move scrolls whatever this allows, as everywhere on Android.
 */
export const HOLD_TOLERANCE = 12;

/** Whether a finger that moved (dx, dy) since touch-down has left the hold (before the row was picked up). */
export const leftHold = (dx: number, dy: number, tolerance = HOLD_TOLERANCE): boolean => Math.hypot(dx, dy) > tolerance;

/**
 * Released after travelling less than this (dp) since the row was picked up: a hold, not a drag. Pan resets its
 * translation when it activates, so this is measured from the pick-up point, not from touch-down.
 */
export const HOLD_SLOP = 8;

/** After a hold or a drop, taps on the rows of that list are ignored this long (ms), so the release never opens a row. */
export const TAP_GUARD_MS = 120;

/**
 * The slot a row at `index` would land in after moving `translation` dp: walk outward from its own slot, crossing a
 * neighbour once past that neighbour's midpoint.
 */
export function slotFor(sizes: readonly number[], index: number, count: number, translation: number): number {
  let slot = index;
  let travelled = 0;
  if (translation > 0) {
    while (slot < count - 1 && translation > travelled + (sizes[slot + 1] ?? 0) / 2) travelled += sizes[++slot] ?? 0;
  } else {
    while (slot > 0 && -translation > travelled + (sizes[slot - 1] ?? 0) / 2) travelled += sizes[--slot] ?? 0;
  }
  return slot;
}

/** How far (dp) the row at `index` travels to rest exactly in `slot`. */
export function settleDistance(sizes: readonly number[], index: number, slot: number): number {
  let distance = 0;
  for (let i = index + 1; i <= slot; i++) distance += sizes[i] ?? 0;
  for (let i = slot; i < index; i++) distance -= sizes[i] ?? 0;
  return distance;
}

export type ReleaseOutcome = 'hold' | 'drop' | 'cancel';

/**
 * What a picked-up row's release means.
 * - `cancel`: the gesture did not end normally (`success` false: the system or another handler took the touch).
 * - `hold`: it never moved more than `HOLD_SLOP` from where it was picked up (and the list listens for holds).
 * - `drop`: anything else; the row lands in the slot under it.
 */
export function classifyRelease({ success, maxTravel, translationX, translationY, canHold }: {
  success: boolean;
  /** The largest distance from the pick-up point seen while active (dp). */
  maxTravel: number;
  translationX: number;
  translationY: number;
  canHold: boolean;
}): ReleaseOutcome {
  if (!success) return 'cancel';
  const still = maxTravel < HOLD_SLOP && Math.abs(translationX) < HOLD_SLOP && Math.abs(translationY) < HOLD_SLOP;
  if (still) return canHold ? 'hold' : 'cancel';
  return 'drop';
}

export const travelOf = (translationX: number, translationY: number) => Math.hypot(translationX, translationY);

/** Where a list's hold/drag stands, for the tap guard. `activeIndex` is -1 when no row is held. */
export interface PressGuardState {
  activeIndex: number;
  /** When the last hold or drag ended (ms since epoch); 0 before any. */
  endedAt: number;
}

/** Whether a tap on a row of the list should be ignored right now: a row is held, or one was just released. */
export function isPressBlocked(state: PressGuardState, now: number, guardMs = TAP_GUARD_MS): boolean {
  return state.activeIndex !== -1 || (state.endedAt > 0 && now - state.endedAt < guardMs);
}

/** The order after moving the item at `from` to `to`; the same array when nothing moves or an index is out of range. */
export function moveItem<T>(items: readonly T[], from: number, to: number): readonly T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
