/**
 * Pure layout math for the horizontal 60-minute-per-row Timeline grid.
 *
 * Each hour (0..23) is a horizontal row spanning 00..60 minutes from left to right.
 * Any task or focus interval is sliced strictly into the exact minute span(s) it occupies
 * within each hour row, so e.g. 12:10–12:40 occupies 16.67%–66.67% of the 12시 row.
 */

export interface HourSlice {
  hour: number;
  startInHour: number;
  endInHour: number;
  leftPct: number;
  widthPct: number;
  isFirst: boolean;
  isLast: boolean;
}

export interface TrackedItem<T> {
  item: T;
  track: number;
  trackCount: number;
}

export const BASE_HOUR_HEIGHT = 56;
export const EXTRA_TRACK_HEIGHT = 36;
export const FOCUS_STRIP_HEIGHT = 20;
export const MIN_SLICE_MINUTES = 5;

/** Splits an interval `[startMinutes, startMinutes + durationMinutes)` into exact per-hour horizontal slices. */
export function sliceIntervalByHour(
  startMinutes: number,
  durationMinutes: number,
  minVisualMinutes = MIN_SLICE_MINUTES,
): HourSlice[] {
  if (!Number.isFinite(startMinutes) || !Number.isFinite(durationMinutes)) return [];
  const clampedStart = Math.max(0, Math.min(1439, Math.floor(startMinutes)));
  const effectiveDuration = Math.max(minVisualMinutes, durationMinutes);
  const clampedEnd = Math.min(1440, Math.max(clampedStart + 1, clampedStart + effectiveDuration));

  const firstHour = Math.floor(clampedStart / 60);
  const lastHour = Math.floor((clampedEnd - 1) / 60);
  const slices: HourSlice[] = [];

  for (let hour = firstHour; hour <= lastHour; hour++) {
    const startInHour = Math.max(0, clampedStart - hour * 60);
    const endInHour = Math.min(60, clampedEnd - hour * 60);
    if (endInHour <= startInHour) continue;
    slices.push({
      hour,
      startInHour,
      endInHour,
      leftPct: (startInHour / 60) * 100,
      widthPct: ((endInHour - startInHour) / 60) * 100,
      isFirst: hour === firstHour,
      isLast: hour === lastHour,
    });
  }
  return slices;
}

/** Assigns non-overlapping vertical track indices within a single hour row without changing horizontal bounds. */
export function assignRowTracks<T extends { startInHour: number; endInHour: number }>(
  items: T[],
): TrackedItem<T>[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort(
    (a, b) => a.startInHour - b.startInHour || (b.endInHour - b.startInHour) - (a.endInHour - a.startInHour),
  );
  const trackEnds: number[] = [];
  const assigned: { item: T; track: number }[] = [];

  for (const item of sorted) {
    let track = trackEnds.findIndex((end) => end <= item.startInHour);
    if (track === -1) {
      track = trackEnds.length;
      trackEnds.push(item.endInHour);
    } else {
      trackEnds[track] = item.endInHour;
    }
    assigned.push({ item, track });
  }

  const trackCount = Math.max(1, trackEnds.length);
  return assigned.map(({ item, track }) => ({ item, track, trackCount }));
}

/** Computes the height of an hour row given its vertical task tracks and focus track count (or boolean). */
export function hourRowHeight(taskTrackCount: number, focusTracks: boolean | number): number {
  const focusTrackCount = typeof focusTracks === 'number' ? Math.max(0, focusTracks) : (focusTracks ? 1 : 0);
  const extraTaskTracks = Math.max(0, taskTrackCount - 1);
  if (focusTrackCount === 0) {
    return BASE_HOUR_HEIGHT + extraTaskTracks * EXTRA_TRACK_HEIGHT;
  }
  const focusStep = FOCUS_STRIP_HEIGHT + 4;
  if (taskTrackCount > 0) {
    return BASE_HOUR_HEIGHT + extraTaskTracks * EXTRA_TRACK_HEIGHT + focusTrackCount * focusStep;
  }
  return BASE_HOUR_HEIGHT + Math.max(0, focusTrackCount - 1) * focusStep;
}

/** Computes cumulative Y offsets for each visible hour row. */
export function computeHourOffsets(
  visibleHours: number[],
  heightsByHour: Map<number, number>,
): { offsets: Map<number, number>; totalHeight: number } {
  const offsets = new Map<number, number>();
  let y = 0;
  for (const hour of visibleHours) {
    offsets.set(hour, y);
    y += heightsByHour.get(hour) ?? BASE_HOUR_HEIGHT;
  }
  return { offsets, totalHeight: y };
}

/** Resolves start minute-of-day for a repeat preview from `recurrence_local_time`, falling back to `fallbackDueMinutes`. */
export function previewStartMinutes(
  task: { all_day?: boolean; recurrence_local_time?: string | null },
  fallbackDueMinutes: number | null,
): number | null {
  if (task.all_day) return null;
  if (task.recurrence_local_time) {
    const match = /^(\d{1,2}):(\d{2})/.exec(task.recurrence_local_time.trim());
    if (match) {
      const hour = Number(match[1]);
      const minute = Number(match[2]);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return hour * 60 + minute;
      }
    }
  }
  return fallbackDueMinutes;
}

/**
 * Whether an open timed block on a timeline day is past due relative to logical today:
 * - past day (`dayOrder < 0`): true
 * - future day (`dayOrder > 0`): false
 * - today (`dayOrder === 0`): true when `startMinutes < nowMinutes` (or post-midnight within `dayStartHour` shift).
 */
export function isTimelinePastDue(
  dayOrder: number,
  startMinutes: number,
  nowMinutes: number,
  isPostMidnightLogicalToday = false,
): boolean {
  if (dayOrder > 0) return false;
  if (dayOrder < 0) return true;
  const effectiveNow = isPostMidnightLogicalToday ? 1440 + nowMinutes : nowMinutes;
  return startMinutes < effectiveNow;
}

/** Converts a 2D drag (horizontal = minutes within hour, vertical = hours) into a snapped minute-of-day. */
export function snapMinutesFromDrag(
  startMinutes: number,
  deltaX: number,
  deltaY: number,
  laneWidth: number,
  rowHeight: number,
  snapMinutes = 10,
  minMinutes = 0,
): number {
  const safeLane = Math.max(60, laneWidth);
  const safeRow = Math.max(30, rowHeight);
  const hourDelta = Math.round(deltaY / safeRow);
  const minuteDelta = (deltaX / safeLane) * 60;
  const raw = startMinutes + hourDelta * 60 + minuteDelta;
  const snapped = Math.round(raw / snapMinutes) * snapMinutes;
  return Math.max(minMinutes, Math.min(24 * 60 - snapMinutes, snapped));
}

/**
 * Converts a 2D drag (`deltaX` = minutes within hour, `deltaY` = vertical travel including scroll delta) into a
 * snapped minute-of-day using `computeHourOffsets`, handling variable-height multi-track and focus hour rows accurately.
 * Pass `anchorHour` when dragging a continuation slice rendered on a later hour row than `Math.floor(startMinutes / 60)`.
 */
export function snapMinutesFromOffsets({
  startMinutes,
  deltaX,
  deltaY,
  laneWidth,
  visibleHours,
  offsets,
  heightsByHour,
  anchorHour,
  startRowOffset,
  snapMinutes = 10,
  minMinutes = 0,
}: {
  startMinutes: number;
  deltaX: number;
  deltaY: number;
  laneWidth: number;
  visibleHours: readonly number[];
  offsets: ReadonlyMap<number, number>;
  heightsByHour: ReadonlyMap<number, number>;
  /** Hour row where the dragged slice is rendered (defaults to `Math.floor(startMinutes / 60)`). */
  anchorHour?: number;
  /** Center Y of the dragged bar inside its starting hour row (defaults to row center). */
  startRowOffset?: number;
  snapMinutes?: number;
  minMinutes?: number;
}): number {
  const safeLane = Math.max(60, laneWidth);
  const baseHour = anchorHour ?? Math.floor(startMinutes / 60);
  const startOffset = offsets.get(baseHour);
  if (visibleHours.length === 0 || startOffset === undefined) {
    return snapMinutesFromDrag(startMinutes, deltaX, deltaY, laneWidth, BASE_HOUR_HEIGHT, snapMinutes, minMinutes);
  }
  const startHeight = heightsByHour.get(baseHour) ?? BASE_HOUR_HEIGHT;
  const anchorInRow = startRowOffset ?? startHeight / 2;
  const targetY = startOffset + anchorInRow + deltaY;

  let targetHour = visibleHours[visibleHours.length - 1];
  const firstHour = visibleHours[0];
  const firstTop = offsets.get(firstHour) ?? 0;
  if (targetY < firstTop) {
    targetHour = firstHour;
  } else {
    for (const hour of visibleHours) {
      const top = offsets.get(hour) ?? 0;
      const height = heightsByHour.get(hour) ?? BASE_HOUR_HEIGHT;
      if (targetY < top + height) {
        targetHour = hour;
        break;
      }
    }
  }

  const minuteDelta = (deltaX / safeLane) * 60;
  const hourShift = targetHour - baseHour;
  const raw = startMinutes + hourShift * 60 + minuteDelta;
  const snapped = Math.round(raw / snapMinutes) * snapMinutes;
  return Math.max(minMinutes, Math.min(24 * 60 - snapMinutes, snapped));
}

/** The fallback block length is for layout and collision avoidance, never a user estimate. */
export function estimatedTimelineMinutes(items: readonly { task: { duration_minutes: number | null }; preview?: boolean }[]) {
  return items.reduce((sum, item) => sum + (item.preview ? 0 : item.task.duration_minutes ?? 0), 0);
}

/** Keep the whole task within the selected day. A full calendar must not move an item. */
export function findNextFreeSlot(
  placed: readonly { start: number; duration: number }[], startMinutes: number, duration = 30, bufferMinutes = 5,
): number | null {
  const first = Math.ceil((startMinutes + bufferMinutes) / 30) * 30;
  for (let slot = first; slot + duration <= 1440; slot += 30) {
    if (!placed.some((b) => slot < b.start + b.duration && slot + duration > b.start)) return slot;
  }
  return null;
}
