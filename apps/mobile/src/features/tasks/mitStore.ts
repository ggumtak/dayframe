import { useCallback, useMemo } from 'react';

import { createLocalStore } from '@/lib/localStore';

import {
  type DailyFocusState,
  EMPTY_DAILY_FOCUS,
  forLogicalDate,
  parseDailyFocus,
  pruneMitState,
  replaceMitIds,
  restoreDailyMarks,
  toggleEvening as toggleEveningState,
  toggleMit as toggleMitState,
} from './mit';

const KEY = 'dayframe-daily-focus-v1';

const store = createLocalStore<DailyFocusState>({
  key: KEY,
  initial: EMPTY_DAILY_FOCUS,
  parse: parseDailyFocus,
  accountScoped: true,
});

export function getDailyFocus(logicalDate: string): DailyFocusState {
  return forLogicalDate(store.get(), logicalDate);
}

export function toggleMitTask(logicalDate: string, taskId: string): { full?: boolean } {
  let result: { state: DailyFocusState; full?: boolean } = { state: store.get() };
  store.set((prev) => {
    result = toggleMitState(prev, logicalDate, taskId);
    return result.state;
  });
  return result.full ? { full: true } : {};
}

export function toggleEveningTask(logicalDate: string, taskId: string): void {
  store.set((prev) => toggleEveningState(prev, logicalDate, taskId));
}

/** Call before changing `ids` in one of the day's lists: returns the undo that puts just those back as they are now. */
export function dailyMarksUndo(logicalDate: string, list: 'mitIds' | 'eveningIds', ids: readonly string[]): () => void {
  const before = getDailyFocus(logicalDate)[list];
  return () => store.set((prev) => restoreDailyMarks(prev, logicalDate, list, ids, before));
}

export function pruneDailyFocus(logicalDate: string, validIds: ReadonlySet<string> | readonly string[]): void {
  store.set((prev) => pruneMitState(prev, logicalDate, validIds));
}

/** Whether the stored priorities have been read: before that the day reads as empty. */
export const useDailyFocusHydrated = () => store.useHydrated();

export class DailyFocusChanged extends Error {
  constructor() { super('Daily priorities changed'); }
}

/**
 * Writes the reviewed priorities for `date` once the stored value has loaded, resolving only when they are on disk.
 * `expected` is what the review showed: if the day's list has since changed to anything else (another device), it
 * rejects with `DailyFocusChanged` instead of replacing it unseen.
 */
export async function applyDailyPriorities(date: string, ids: readonly string[], expected?: readonly string[]): Promise<void> {
  await store.commit((prev) => {
    const now = forLogicalDate(prev, date).mitIds;
    if (expected && now.join('\n') !== expected.join('\n') && now.join('\n') !== ids.join('\n')) throw new DailyFocusChanged();
    return replaceMitIds(prev, date, ids);
  });
}

export function resetDailyFocus(): Promise<void> {
  return store.reset();
}

export interface DailyFocusHandle {
  mitIds: readonly string[];
  eveningIds: readonly string[];
  isMit: (taskId: string) => boolean;
  isEvening: (taskId: string) => boolean;
  toggleMit: (taskId: string) => { full?: boolean };
  toggleEvening: (taskId: string) => void;
  /** See `dailyMarksUndo`. */
  undoOf: (list: 'mitIds' | 'eveningIds', ids: readonly string[]) => () => void;
}

export function useDailyFocus(logicalDate: string): DailyFocusHandle {
  const raw = store.useValue();
  const active = useMemo(() => forLogicalDate(raw, logicalDate), [raw, logicalDate]);
  const mitSet = useMemo(() => new Set(active.mitIds), [active.mitIds]);
  const eveningSet = useMemo(() => new Set(active.eveningIds), [active.eveningIds]);

  const isMit = useCallback((taskId: string) => mitSet.has(taskId), [mitSet]);
  const isEvening = useCallback((taskId: string) => eveningSet.has(taskId), [eveningSet]);
  const toggleMit = useCallback((taskId: string) => toggleMitTask(logicalDate, taskId), [logicalDate]);
  const toggleEvening = useCallback((taskId: string) => toggleEveningTask(logicalDate, taskId), [logicalDate]);
  const undoOf = useCallback<DailyFocusHandle['undoOf']>((list, ids) => dailyMarksUndo(logicalDate, list, ids), [logicalDate]);

  return useMemo(
    () => ({
      mitIds: active.mitIds,
      eveningIds: active.eveningIds,
      isMit,
      isEvening,
      toggleMit,
      toggleEvening,
      undoOf,
    }),
    [active.mitIds, active.eveningIds, isMit, isEvening, toggleMit, toggleEvening, undoOf],
  );
}
