export const DISMISS_TARGET_SIZE = 60;
export const DISMISS_TARGET_BOTTOM_OFFSET = 36;
export const DISMISS_HIT_RADIUS = 84;
export const PILL_AUTO_COLLAPSE_MS = 5000;

export interface Point {
  x: number;
  y: number;
}

/**
 * Identifies the active focus session or rest break for in-app pill dismissal tracking.
 * Pausing or resuming keeps the same key; starting a new session or break produces a new key.
 */
export function focusPillSessionKey(
  running: { id: string } | null,
  rest: { endsAt: number } | null,
): string | null {
  if (running) return running.id;
  if (rest) return `rest:${rest.endsAt}`;
  return null;
}

/** True when the user dismissed the floating pill for the currently active session/break key. */
export function isPillDismissedForSession(
  dismissedKey: string | null,
  sessionKey: string | null,
): boolean {
  return dismissedKey !== null && sessionKey !== null && dismissedKey === sessionKey;
}

/**
 * True when the stored dismissal key should be cleared: visiting the Focus tab explicitly restores the pill,
 * and ending or switching to a different session/break resets any prior dismissal.
 */
export function shouldResetDismissedPill(
  dismissedKey: string | null,
  sessionKey: string | null,
  onFocusTab: boolean,
): boolean {
  if (dismissedKey === null) return false;
  return onFocusTab || sessionKey !== dismissedKey;
}

/** Center point of the bottom-center circular dismiss target in window coordinates. */
export function dismissTargetCenter(
  screenWidth: number,
  screenHeight: number,
  insetsBottom: number,
): Point {
  return {
    x: screenWidth / 2,
    y: screenHeight - insetsBottom - DISMISS_TARGET_BOTTOM_OFFSET - DISMISS_TARGET_SIZE / 2,
  };
}

/** True when a touch/drag point lies within the bottom-center dismiss target's hit radius. */
export function isInsideDismissZone(
  point: Point,
  screenWidth: number,
  screenHeight: number,
  insetsBottom: number,
  radius: number = DISMISS_HIT_RADIUS,
): boolean {
  if (radius <= 0) return false;
  const center = dismissTargetCenter(screenWidth, screenHeight, insetsBottom);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return dx * dx + dy * dy <= radius * radius;
}

/** Tapping the pill body toggles expansion unless a drag is active (dragging always collapses). */
export function togglePillExpanded(current: boolean, isDragging: boolean): boolean {
  if (isDragging) return false;
  return !current;
}
