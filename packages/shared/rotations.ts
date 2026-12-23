import {
  MAX_MINUTES, MIN_MINUTES, normalizePomodoroSubjects, pomodoroCycleMinutes, pomodoroLabel, type PomodoroSubject,
} from './durations.ts';

/**
 * Pure model, validation, and display helpers for saved interleaved Pomodoro rotation groups
 * (습관끼리 번갈아 뽀모도로). Kept free of React Native so Node can test it directly.
 */

export type RotationRepeatMode = 'loop' | 'cycles';

export interface PomodoroRotationGroup {
  id: string;
  name: string;
  items: PomodoroSubject[];
  focus: number;
  rest: number;
  repeatMode: RotationRepeatMode;
  cycles?: number;
}

const MAX_GROUP_NAME_LENGTH = 60;
const MAX_REST_MINUTES = 120;
const MAX_ROTATION_CYCLES = 12;

const isFocusMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES;

const isRestMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_REST_MINUTES;

const isCycles = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ROTATION_CYCLES;

/** Validates one rotation group defensively; returns null if id, name, ≥2 items, timing, or repeatMode is invalid. */
export function normalizeRotationGroup(value: unknown): PomodoroRotationGroup | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<PomodoroRotationGroup>;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, MAX_GROUP_NAME_LENGTH).trim() : '';
  if (!name) return null;
  const items = normalizePomodoroSubjects(raw.items);
  if (items.length < 2) return null;
  if (!isFocusMinutes(raw.focus) || !isRestMinutes(raw.rest)) return null;
  if (raw.repeatMode !== 'loop' && raw.repeatMode !== 'cycles') return null;
  if (raw.repeatMode === 'cycles') {
    if (!isCycles(raw.cycles)) return null;
    return { id, name, items, focus: raw.focus, rest: raw.rest, repeatMode: 'cycles', cycles: raw.cycles };
  }
  return { id, name, items, focus: raw.focus, rest: raw.rest, repeatMode: 'loop' };
}

/** Reads the stored list of rotation groups defensively, dropping malformed entries and duplicate IDs. */
export function normalizeRotationGroups(value: unknown): PomodoroRotationGroup[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: PomodoroRotationGroup[] = [];
  for (const item of value) {
    const group = normalizeRotationGroup(item);
    if (!group || seen.has(group.id)) continue;
    seen.add(group.id);
    result.push(group);
  }
  return result;
}

/** Inserts or updates a rotation group by id (no-op if invalid). */
export function upsertRotationGroup(
  groups: readonly PomodoroRotationGroup[],
  candidate: PomodoroRotationGroup,
): PomodoroRotationGroup[] {
  const valid = normalizeRotationGroup(candidate);
  if (!valid) return [...groups];
  const idx = groups.findIndex((item) => item.id === valid.id);
  if (idx >= 0) {
    const next = [...groups];
    next[idx] = valid;
    return next;
  }
  return [...groups, valid];
}

/** Removes a rotation group by id. */
export function deleteRotationGroup(
  groups: readonly PomodoroRotationGroup[],
  id: string,
): PomodoroRotationGroup[] {
  return groups.filter((group) => group.id !== id);
}

/** Total minutes for one full cycle across every item in the rotation group (focus + rest per slot). */
export function rotationCycleMinutes(group: PomodoroRotationGroup): number {
  return pomodoroCycleMinutes({ focus: group.focus, rest: group.rest, subjects: group.items });
}

/** Human-readable summary matching `pomodoroLabel` (e.g. "일본어 공부 ↔ 독서 · 25분/5분 · 전체 반복"). */
export function rotationSummaryLabel(group: PomodoroRotationGroup): string {
  return pomodoroLabel({
    focus: group.focus,
    rest: group.rest,
    rounds: group.repeatMode === 'cycles' ? group.cycles : undefined,
    subjects: group.items,
  });
}

/** Undo one removal without replacing concurrent changes or duplicating a restored ID. */
export function restoreRotationGroup(groups: PomodoroRotationGroup[], group: PomodoroRotationGroup, index: number) {
  if (groups.some(g => g.id === group.id)) return groups;
  const copy = groups.slice();
  copy.splice(index, 0, group);
  return copy;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/**
 * Undo one edit (`before` → `after`) of a rotation. Only what that edit changed goes back, and only while it still holds
 * what the edit wrote: anything changed since stays. `complete` is false when a part had to stay.
 */
export function undoRotationChange(groups: PomodoroRotationGroup[], before: PomodoroRotationGroup, after: PomodoroRotationGroup) {
  const now = groups.find((group) => group.id === before.id);
  if (!now) return { groups, complete: false };
  let next = now, complete = true;
  // The repeat mode and its number of rounds only mean something together.
  for (const fields of [['name'], ['items'], ['focus'], ['rest'], ['repeatMode', 'cycles']] as const) {
    const part = (group: PomodoroRotationGroup) => fields.map((field) => group[field]);
    if (same(part(before), part(after))) continue;
    if (same(part(now), part(after))) next = { ...next, ...Object.fromEntries(fields.map((field) => [field, before[field]])) };
    else if (!same(part(now), part(before))) complete = false;
  }
  return { groups: next === now ? groups : upsertRotationGroup(groups, next), complete };
}
