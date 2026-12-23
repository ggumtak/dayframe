import { normalizePomodoro, type PomodoroStep, type PomodoroSubject } from './durations.ts';
import { MAX_ROTATION_FOCUS_STEPS } from './plan.ts';
import type { PomodoroRotationGroup } from './rotationsModel.ts';

/**
 * Pure daily Pomodoro set-progress model for interleaved rotation groups and finite multi-round Pomodoro habits.
 * Keeps completed set counts when a run stops midway so:
 * 1) finished sets remain recognized,
 * 2) unfinished groups/habits display how many sets were completed vs left today, and
 * 3) the next focus/routine start runs ONLY the remaining sets.
 *
 * Kept free of React Native so Node can test every transition directly.
 */

export interface GroupProgressEntry {
  completedSlots: number;
  totalSlots: number | null;
  completedByItem: Record<string, number>;
  totalByItem?: Record<string, number>;
}

export interface HabitSetProgressEntry {
  completedSets: number;
  totalSets: number;
}

export interface DailyPomodoroProgress {
  /** Logical date `YYYY-MM-DD`; entries from older dates reset automatically. */
  date: string;
  groups: Record<string, GroupProgressEntry>;
  habits: Record<string, HabitSetProgressEntry>;
}

export const EMPTY_POMODORO_PROGRESS: DailyPomodoroProgress = {
  date: '',
  groups: {},
  habits: {},
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const nonNegInt = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;

/** Stable per-item key inside a rotation group (`habitId` when linked, else normalized subject name). */
export const rotationItemKey = (subject: Pick<PomodoroSubject, 'habitId' | 'name'>): string =>
  subject.habitId && subject.habitId.trim() ? subject.habitId.trim() : subject.name.trim();

/** Planned total focus slots for a saved rotation group, or `null` for endless `loop` mode. */
export function groupPlannedTotalSlots(group: Pick<PomodoroRotationGroup, 'items' | 'repeatMode' | 'cycles'>): number | null {
  if (group.items.length < 2) return null;
  if (group.repeatMode !== 'cycles') return null;
  const cycles = Math.max(1, Math.min(12, Math.round(group.cycles ?? 1)));
  return Math.min(MAX_ROTATION_FOCUS_STEPS, group.items.length * cycles);
}

/** Planned focus slots per item key inside a finite `cycles` rotation group (respecting `MAX_ROTATION_FOCUS_STEPS`). */
export function groupPlannedByItem(group: Pick<PomodoroRotationGroup, 'items' | 'repeatMode' | 'cycles'>): Record<string, number> | undefined {
  const totalSlots = groupPlannedTotalSlots(group);
  if (totalSlots === null) return undefined;
  const counts: Record<string, number> = {};
  for (let slot = 0; slot < totalSlots; slot += 1) {
    const key = rotationItemKey(group.items[slot % group.items.length]);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Total configured sets for a habit's Pomodoro config, or `null` when endless / non-Pomodoro. */
export function habitPlannedTotalSets(pomodoro: PomodoroStep | null | undefined): number | null {
  const normalized = pomodoro ? normalizePomodoro(pomodoro) : null;
  if (!normalized || normalized.rounds === undefined) return null;
  if (normalized.subjects && normalized.subjects.length >= 2) {
    return Math.min(MAX_ROTATION_FOCUS_STEPS, normalized.subjects.length * normalized.rounds);
  }
  return normalized.rounds;
}

/** Defensively parses persisted daily progress; resets if date does not match `activeDate` (when provided). */
export function normalizePomodoroProgress(raw: unknown, activeDate?: string): DailyPomodoroProgress {
  if (!raw || typeof raw !== 'object') {
    return activeDate ? { date: activeDate, groups: {}, habits: {} } : EMPTY_POMODORO_PROGRESS;
  }
  const source = raw as Partial<DailyPomodoroProgress>;
  const date = typeof source.date === 'string' && DATE_RE.test(source.date) ? source.date : '';
  if (!date || (activeDate && date !== activeDate)) {
    return activeDate ? { date: activeDate, groups: {}, habits: {} } : EMPTY_POMODORO_PROGRESS;
  }

  const groups: Record<string, GroupProgressEntry> = {};
  if (source.groups && typeof source.groups === 'object') {
    for (const [id, entry] of Object.entries(source.groups)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const candidate = entry as Partial<GroupProgressEntry>;
      const completedSlots = nonNegInt(candidate.completedSlots);
      const totalSlots = candidate.totalSlots === null
        ? null
        : (typeof candidate.totalSlots === 'number' && Number.isFinite(candidate.totalSlots) && candidate.totalSlots > 0
          ? Math.floor(candidate.totalSlots)
          : null);
      const completedByItem: Record<string, number> = {};
      if (candidate.completedByItem && typeof candidate.completedByItem === 'object') {
        for (const [k, v] of Object.entries(candidate.completedByItem)) {
          const count = nonNegInt(v);
          if (k && count > 0) completedByItem[k] = count;
        }
      }
      let totalByItem: Record<string, number> | undefined;
      if (candidate.totalByItem && typeof candidate.totalByItem === 'object') {
        const parsed: Record<string, number> = {};
        for (const [k, v] of Object.entries(candidate.totalByItem)) {
          const count = nonNegInt(v);
          if (k && count > 0) parsed[k] = count;
        }
        if (Object.keys(parsed).length > 0) totalByItem = parsed;
      }
      if (completedSlots > 0 || Object.keys(completedByItem).length > 0) {
        groups[id] = {
          completedSlots,
          totalSlots,
          completedByItem,
          ...(totalByItem ? { totalByItem } : {}),
        };
      }
    }
  }

  const habits: Record<string, HabitSetProgressEntry> = {};
  if (source.habits && typeof source.habits === 'object') {
    for (const [id, entry] of Object.entries(source.habits)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const candidate = entry as Partial<HabitSetProgressEntry>;
      const completedSets = nonNegInt(candidate.completedSets);
      const totalSets = Math.max(1, nonNegInt(candidate.totalSets));
      if (completedSets > 0) {
        habits[id] = { completedSets, totalSets };
      }
    }
  }

  return { date, groups, habits };
}

function ensureDateState(state: DailyPomodoroProgress, date: string): DailyPomodoroProgress {
  if (state.date === date) return state;
  return { date, groups: {}, habits: {} };
}

/** Records one completed focus slot inside a rotation group. */
export function recordGroupSlot(
  state: DailyPomodoroProgress,
  params: {
    date: string;
    groupId: string;
    itemKey: string;
    totalSlots: number | null;
    totalByItem?: Record<string, number>;
  },
): DailyPomodoroProgress {
  if (!params.groupId || !DATE_RE.test(params.date)) return state;
  const base = ensureDateState(state, params.date);
  const prev = base.groups[params.groupId];
  const nextSlots = (prev?.completedSlots ?? 0) + 1;
  const clampedSlots = params.totalSlots !== null ? Math.min(params.totalSlots, nextSlots) : nextSlots;
  const nextByItem: Record<string, number> = { ...(prev?.completedByItem ?? {}) };
  if (params.itemKey) {
    const itemTarget = params.totalByItem?.[params.itemKey];
    const nextItemCount = (nextByItem[params.itemKey] ?? 0) + 1;
    nextByItem[params.itemKey] = itemTarget ? Math.min(itemTarget, nextItemCount) : nextItemCount;
  }
  return {
    ...base,
    groups: {
      ...base.groups,
      [params.groupId]: {
        completedSlots: clampedSlots,
        totalSlots: params.totalSlots,
        completedByItem: nextByItem,
        ...(params.totalByItem ? { totalByItem: params.totalByItem } : {}),
      },
    },
  };
}

/** Records one completed Pomodoro focus set for a habit with finite planned sets. */
export function recordHabitSet(
  state: DailyPomodoroProgress,
  params: {
    date: string;
    habitId: string;
    totalSets: number;
  },
): DailyPomodoroProgress {
  if (!params.habitId || !DATE_RE.test(params.date)) return state;
  const totalSets = Math.max(1, Math.floor(params.totalSets));
  const base = ensureDateState(state, params.date);
  const prev = base.habits[params.habitId];
  const completedSets = Math.min(totalSets, (prev?.completedSets ?? 0) + 1);
  return {
    ...base,
    habits: {
      ...base.habits,
      [params.habitId]: { completedSets, totalSets },
    },
  };
}

/** Resets today's saved set count for a single rotation group (and optionally its linked habits). */
export function resetGroupProgressInState(
  state: DailyPomodoroProgress,
  date: string,
  groupId: string,
  linkedHabitIds?: readonly string[],
): DailyPomodoroProgress {
  if (state.date !== date) return state;
  const hasGroup = groupId in state.groups;
  const hasHabits = !!linkedHabitIds?.some((id) => id in state.habits);
  if (!hasGroup && !hasHabits) return state;
  const groups = { ...state.groups };
  delete groups[groupId];
  const habits = { ...state.habits };
  if (linkedHabitIds) {
    for (const id of linkedHabitIds) delete habits[id];
  }
  return { ...state, groups, habits };
}

/** Undoes `resetGroupProgressInState`: puts back what `before` held, but never over sets recorded since. */
export function restoreGroupProgressInState(
  state: DailyPomodoroProgress,
  before: DailyPomodoroProgress,
  groupId: string,
  linkedHabitIds: readonly string[],
): DailyPomodoroProgress {
  if (state.date !== before.date) return state;
  const groups = { ...state.groups };
  if (before.groups[groupId]) groups[groupId] ??= before.groups[groupId];
  const habits = { ...state.habits };
  for (const id of linkedHabitIds) if (before.habits[id]) habits[id] ??= before.habits[id];
  return { ...state, groups, habits };
}

/** Resets today's saved set count for a single habit. */
export function resetHabitProgressInState(
  state: DailyPomodoroProgress,
  date: string,
  habitId: string,
): DailyPomodoroProgress {
  if (state.date !== date || !(habitId in state.habits)) return state;
  const habits = { ...state.habits };
  delete habits[habitId];
  return { ...state, habits };
}

export interface ResolvedGroupProgress {
  completedSlots: number;
  totalSlots: number | null;
  remainingSlots: number | null;
  completedByItem: Record<string, number>;
  totalByItem?: Record<string, number>;
  /** True when at least 1 set is done today and more finite sets remain. */
  isPartial: boolean;
  /** True when every finite planned set in this group is completed today. */
  isComplete: boolean;
}

/** Resolves today's live progress for a saved rotation group against its current definition. */
export function getGroupProgress(
  state: DailyPomodoroProgress,
  date: string,
  group: Pick<PomodoroRotationGroup, 'id' | 'items' | 'repeatMode' | 'cycles'>,
): ResolvedGroupProgress {
  const totalSlots = groupPlannedTotalSlots(group);
  const totalByItem = groupPlannedByItem(group);
  if (state.date !== date || !state.groups[group.id]) {
    return {
      completedSlots: 0,
      totalSlots,
      remainingSlots: totalSlots,
      completedByItem: {},
      ...(totalByItem ? { totalByItem } : {}),
      isPartial: false,
      isComplete: false,
    };
  }
  const entry = state.groups[group.id];
  const completedSlots = totalSlots !== null ? Math.min(totalSlots, entry.completedSlots) : entry.completedSlots;
  const remainingSlots = totalSlots !== null ? Math.max(0, totalSlots - completedSlots) : null;
  const isComplete = totalSlots !== null && completedSlots >= totalSlots;
  const isPartial = totalSlots !== null && completedSlots > 0 && completedSlots < totalSlots;
  return {
    completedSlots,
    totalSlots,
    remainingSlots,
    completedByItem: entry.completedByItem,
    ...(totalByItem ? { totalByItem } : {}),
    isPartial,
    isComplete,
  };
}

export interface ResolvedHabitSetProgress {
  completedSets: number;
  totalSets: number;
  remainingSets: number;
  isPartial: boolean;
  isComplete: boolean;
}

/** Resolves today's partial/completed Pomodoro set progress for one habit. */
export function getHabitSetProgress(
  state: DailyPomodoroProgress,
  date: string,
  habitId: string,
  configuredTotalSets?: number | null,
): ResolvedHabitSetProgress | null {
  const stored = state.date === date ? state.habits[habitId] : undefined;
  const totalSets = configuredTotalSets && configuredTotalSets > 1
    ? Math.floor(configuredTotalSets)
    : stored && stored.totalSets > 1
      ? stored.totalSets
      : null;
  if (!totalSets) return null;
  const completedSets = Math.min(totalSets, stored?.completedSets ?? 0);
  const remainingSets = Math.max(0, totalSets - completedSets);
  return {
    completedSets,
    totalSets,
    remainingSets,
    isPartial: completedSets > 0 && completedSets < totalSets,
    isComplete: completedSets >= totalSets,
  };
}

/** Compact Korean progress text for a saved rotation group row, or `''` when not started today. */
export function formatGroupProgressSummary(progress: ResolvedGroupProgress): string {
  if (progress.completedSlots <= 0) return '';
  if (progress.totalSlots !== null) {
    if (progress.isComplete) return `오늘 ${progress.totalSlots}/${progress.totalSlots}세트 완료`;
    return `오늘 ${progress.completedSlots}/${progress.totalSlots}세트 · ${progress.remainingSlots}세트 남음`;
  }
  return `오늘 ${progress.completedSlots}세트 완료`;
}

/** Per-subject breakdown for a rotation group when at least one slot was completed today (e.g. `영어 1/3 · 일본어 1/3`). */
export function formatGroupItemBreakdown(
  group: Pick<PomodoroRotationGroup, 'items'>,
  progress: ResolvedGroupProgress,
): string {
  if (progress.completedSlots <= 0) return '';
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const item of group.items) {
    const key = rotationItemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    const done = progress.completedByItem[key] ?? 0;
    const total = progress.totalByItem?.[key];
    parts.push(total !== undefined ? `${item.name} ${done}/${total}` : `${item.name} ${done}세트`);
  }
  return parts.join(' · ');
}

/** Short partial set badge for a habit row/card (e.g. `1/3세트`), or `''` when not partially done. */
export function formatHabitSetBadge(progress: ResolvedHabitSetProgress | null): string {
  if (!progress || !progress.isPartial) return '';
  return `${progress.completedSets}/${progress.totalSets}세트`;
}

/** Summary toast shown when a rotation or multi-round Pomodoro stops midway after completing ≥1 set. */
export function buildStopSummaryToast(completedSets: number, remainingSets: number | null): string {
  if (completedSets <= 0) return '';
  if (remainingSets !== null && remainingSets > 0) {
    return `완료한 ${completedSets}세트는 기록했고, 남은 ${remainingSets}세트는 다음에 이어서 할 수 있어요.`;
  }
  return `완료한 ${completedSets}세트는 기록했어요.`;
}
