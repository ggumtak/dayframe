// The decisions behind SortableList's gesture, kept free of React Native so node:test can check them.
// The gesture itself (react-native-gesture-handler Pan with `activateAfterLongPress`) only reports numbers; these
// functions turn them into "which slot", "how far to slide" and "was that a hold, a drop or nothing".

/** How long a finger must stay still before a row is picked up (Pan `activateAfterLongPress`, ms). */
export const HOLD_DELAY_MS = 280;

/** Let already queued finger-up events cancel a hold after a busy JS frame. */
export const HOLD_INPUT_GRACE_MS = 16;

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

/**
 * Minimum finger travel (dp) after a hold pick-up before edge auto-scroll engages. Small enough that picking up a row
 * already near the top/bottom edge and nudging it toward the edge immediately scrolls, while still ignoring stationary holds.
 */
export const EDGE_START_SLOP = 4;

/** Fallback row height (dp) before `onLayout` reports a row's actual height, avoiding zero-height slot teleports. */
export const DEFAULT_ROW_HEIGHT = 48;

/** Extra visual leeway (dp) past the first/last slot so a lifted row feels responsive without flying off its card. */
export const DRAG_BOUND_OVERSHOOT = 24;

/** Delay (ms) while a dropped row slides into its slot before committing the reordered array. */
export const DROP_SETTLE_MS = 150;

/** After a hold or a drop, taps on the rows of that list are ignored this long (ms), always >= DROP_SETTLE_MS so the release never opens a row mid-settle. */
export const TAP_GUARD_MS = 180;

/**
 * The slot a row at `index` would land in after moving `translation` dp: walk outward from its own slot, crossing a
 * neighbour once past that neighbour's midpoint. Never moves above `minSlot` (e.g. `1` when index 0 is a non-draggable
 * leading section header).
 */
export function slotFor(
  sizes: readonly number[],
  index: number,
  count: number,
  translation: number,
  minSlot = 0,
): number {
  const floor = Math.max(0, Math.min(minSlot, Math.max(0, count - 1)));
  let slot = index;
  let travelled = 0;
  if (translation > 0) {
    while (slot < count - 1 && translation > travelled + (sizes[slot + 1] ?? 0) / 2) travelled += sizes[++slot] ?? 0;
  } else {
    while (slot > floor && -translation > travelled + (sizes[slot - 1] ?? 0) / 2) travelled += sizes[--slot] ?? 0;
  }
  return Math.max(floor, slot);
}

/** How far (dp) the row at `index` travels to rest exactly in `slot`. */
export function settleDistance(sizes: readonly number[], index: number, slot: number): number {
  let distance = 0;
  for (let i = index + 1; i <= slot; i++) distance += sizes[i] ?? 0;
  for (let i = slot; i < index; i++) distance -= sizes[i] ?? 0;
  return distance;
}

/** Clamps a lifted row's visual vertical offset around `[settleDistance(minSlot) - overshoot, settleDistance(count - 1) + overshoot]`. */
export function clampDragOffset(
  sizes: readonly number[],
  index: number,
  count: number,
  distance: number,
  overshoot = DRAG_BOUND_OVERSHOOT,
  minSlot = 0,
): number {
  if (count <= 0) return 0;
  const floor = Math.max(0, Math.min(minSlot, count - 1));
  const min = settleDistance(sizes, index, floor) - overshoot;
  const max = settleDistance(sizes, index, count - 1) + overshoot;
  return Math.max(min, Math.min(max, distance));
}

/** Android can deliver UP without a final Pan update. Measure from the lift, as Pan translation may restart. */
export function releaseMotion(
  lift: { startX: number; startY: number; startScroll: number; maxTravel: number },
  end: { absoluteX: number; absoluteY: number },
  scrollY: number,
) {
  const translationX = end.absoluteX - lift.startX;
  const translationY = end.absoluteY - lift.startY + (scrollY - lift.startScroll);
  const maxTravel = Math.max(lift.maxTravel, travelOf(translationX, translationY));
  return { translationX, translationY, maxTravel };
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

/** Resolves a pending drop's source and destination indices by stable item keys so concurrent updates don't corrupt or discard it. */
export function resolvePendingMove(
  keys: readonly string[],
  fromKey: string,
  toKey: string,
): { from: number; to: number } | null {
  const from = keys.indexOf(fromKey);
  const to = keys.indexOf(toKey);
  if (from < 0 || to < 0 || from === to) return null;
  return { from, to };
}

/** Optional extra insets (dp) subtracted from the viewport edges for auto-scroll (e.g. FAB clearance at the bottom). */
export interface EdgeInsets {
  top?: number;
  bottom?: number;
}

/** Shrinks a viewport's `[top, bottom]` frame by optional insets without ever inverting the frame. */
export function applyEdgeInsets(top: number, bottom: number, insets?: EdgeInsets): { top: number; bottom: number } {
  const height = bottom - top;
  if (!insets || height <= 0) return { top, bottom };
  const topInset = Math.max(0, insets.top ?? 0);
  const bottomInset = Math.max(0, insets.bottom ?? 0);
  if (topInset + bottomInset >= height) return { top, bottom };
  return { top: top + topInset, bottom: bottom - bottomInset };
}

/** How deep (dp) the zones at the top and bottom of a list's visible frame are, where a held row scrolls the list. */
export const EDGE_ZONE = 88;
/** Auto-scroll speed (dp per 16.67 ms step) at the inner border of a zone, and at the edge or beyond it. */
export const EDGE_SPEED_MIN = 3.0;
export const EDGE_SPEED_MAX = 15.5;

/**
 * How far (dp, negative = up) the list scrolls in one 16.67 ms step while a held row's finger is at `y`, for a visible
 * frame from `top` to `bottom` (same coordinates as `y`). Zero outside the zones; inside, slow at the zone's inner
 * border and faster towards the edge (quadratic), capped at the edge and beyond it.
 */
export function edgeScrollStep(y: number, top: number, bottom: number, zone = EDGE_ZONE): number {
  if (bottom - top < zone * 2) zone = Math.max(0, (bottom - top) / 2);
  if (zone <= 0) return 0;
  const speed = (depth: number) => {
    const ratio = Math.min(1, Math.max(0, depth / zone));
    return EDGE_SPEED_MIN + (EDGE_SPEED_MAX - EDGE_SPEED_MIN) * ratio * ratio;
  };
  if (y < top + zone) return -speed(top + zone - y);
  if (y > bottom - zone) return speed(y - (bottom - zone));
  return 0;
}

/**
 * True when auto-scroll in `step`'s direction should stop because the dragged row has already reached `minSlot` (default
 * `0`) or `count - 1` AND that boundary slot is already cleanly inside the viewport (preventing scrolling far past the
 * list into sibling cards like 지난 일 or 완료).
 */
export function isListBoundaryReached({
  step, slot, count, rawDistance, minOffset, maxOffset, boundarySlotY, top, bottom, margin, minSlot = 0,
}: {
  step: number;
  slot: number;
  count: number;
  rawDistance: number;
  minOffset: number;
  maxOffset: number;
  boundarySlotY: number;
  top: number;
  bottom: number;
  margin: number;
  minSlot?: number;
}): boolean {
  const floor = Math.max(0, Math.min(minSlot, Math.max(0, count - 1)));
  if (step < 0 && slot <= floor) {
    return rawDistance <= minOffset && boundarySlotY >= top + margin;
  }
  if (step > 0 && slot >= count - 1) {
    return rawDistance >= maxOffset && boundarySlotY <= bottom - margin;
  }
  return false;
}

/** The next scroll offset after one step, kept inside [0, max]. */
export function nextScroll(current: number, step: number, max: number): number {
  return Math.max(0, Math.min(Math.max(0, max), current + step));
}
