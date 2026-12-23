import { createLocalStore } from '@/lib/localStore';

import {
  type DailyPomodoroProgress,
  EMPTY_POMODORO_PROGRESS,
  getGroupProgress,
  getHabitSetProgress,
  normalizePomodoroProgress,
  recordGroupSlot,
  recordHabitSet,
  resetGroupProgressInState,
  resetHabitProgressInState,
  restoreGroupProgressInState,
} from './pomodoroProgressModel';

export {
  buildStopSummaryToast,
  type DailyPomodoroProgress,
  formatGroupItemBreakdown,
  formatGroupProgressSummary,
  formatHabitSetBadge,
  getGroupProgress,
  getHabitSetProgress,
  type GroupProgressEntry,
  groupPlannedByItem,
  groupPlannedTotalSlots,
  habitPlannedTotalSets,
  type HabitSetProgressEntry,
  type ResolvedGroupProgress,
  type ResolvedHabitSetProgress,
  rotationItemKey,
} from './pomodoroProgressModel';

const POMODORO_PROGRESS_KEY = 'dayframe-pomodoro-progress-v1';

/** Account-scoped daily store tracking completed Pomodoro sets for rotation groups and multi-round habits. */
export const pomodoroProgressStore = createLocalStore<DailyPomodoroProgress>({
  key: POMODORO_PROGRESS_KEY,
  initial: EMPTY_POMODORO_PROGRESS,
  accountScoped: true,
  parse: (raw) => normalizePomodoroProgress(JSON.parse(raw)),
});

let emptyProgressCache: DailyPomodoroProgress = EMPTY_POMODORO_PROGRESS;

function emptyProgressForDate(today: string): DailyPomodoroProgress {
  if (emptyProgressCache.date !== today) {
    emptyProgressCache = { date: today, groups: {}, habits: {} };
  }
  return emptyProgressCache;
}

/** Subscribes to today's daily Pomodoro set progress (auto-empty on a new logical day). */
export function useTodayPomodoroProgress(today: string): DailyPomodoroProgress {
  const state = pomodoroProgressStore.useValue();
  return state.date === today ? state : emptyProgressForDate(today);
}

/** Reads today's daily Pomodoro set progress synchronously. */
export function getTodayPomodoroProgress(today: string): DailyPomodoroProgress {
  const state = pomodoroProgressStore.get();
  return state.date === today ? state : emptyProgressForDate(today);
}

/** Map of habitId -> completed Pomodoro sets today (for passing directly to `plan.ts`). */
export function getCompletedSetsByHabit(today: string): Map<string, number> {
  const state = getTodayPomodoroProgress(today);
  const map = new Map<string, number>();
  for (const [id, entry] of Object.entries(state.habits)) {
    if (entry.completedSets > 0) map.set(id, entry.completedSets);
  }
  return map;
}

export function recordGroupSlotDone(params: {
  date: string;
  groupId: string;
  itemKey: string;
  totalSlots: number | null;
  totalByItem?: Record<string, number>;
}): DailyPomodoroProgress {
  let updated: DailyPomodoroProgress = pomodoroProgressStore.get();
  pomodoroProgressStore.set((prev) => {
    updated = recordGroupSlot(prev, params);
    return updated;
  });
  return updated;
}

export function recordHabitSetDone(params: {
  date: string;
  habitId: string;
  totalSets: number;
}): DailyPomodoroProgress {
  let updated: DailyPomodoroProgress = pomodoroProgressStore.get();
  pomodoroProgressStore.set((prev) => {
    updated = recordHabitSet(prev, params);
    return updated;
  });
  return updated;
}

/** Returns the progress as it was, for `restoreGroupProgress`. */
export function clearGroupProgress(date: string, groupId: string, linkedHabitIds?: readonly string[]): DailyPomodoroProgress {
  const before = pomodoroProgressStore.get();
  pomodoroProgressStore.set((prev) => resetGroupProgressInState(prev, date, groupId, linkedHabitIds));
  return before;
}

export function restoreGroupProgress(before: DailyPomodoroProgress, groupId: string, linkedHabitIds: readonly string[]): void {
  pomodoroProgressStore.set((prev) => restoreGroupProgressInState(prev, before, groupId, linkedHabitIds));
}

export function clearHabitProgress(date: string, habitId: string): void {
  pomodoroProgressStore.set((prev) => resetHabitProgressInState(prev, date, habitId));
}

export function getGroupProgressToday(
  today: string,
  group: Parameters<typeof getGroupProgress>[2],
) {
  return getGroupProgress(getTodayPomodoroProgress(today), today, group);
}

export function getHabitProgressToday(
  today: string,
  habitId: string,
  configuredTotalSets?: number | null,
) {
  return getHabitSetProgress(getTodayPomodoroProgress(today), today, habitId, configuredTotalSets);
}
