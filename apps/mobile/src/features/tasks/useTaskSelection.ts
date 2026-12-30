import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

import { onBack } from '@/lib/back';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';

import { isStartRelease, keepSelected, keepShown, toggleSelectAll, toggleSelected } from './batchUndo';

/** A screen's multi-select state. `selectedIds` is null outside selection mode (an empty set is "selecting nothing yet"). */
export interface TaskSelection {
  selectedIds: Set<string> | null;
  selecting: boolean;
  /** Tap in selection mode. */
  toggle: (task: Task) => void;
  /** Long press: selection mode with this task selected. */
  start: (task: Task) => void;
  /** "여러 개 선택" from a menu: selection mode with nothing selected. */
  enter: () => void;
  clear: () => void;
  /** "모두 선택" / "모두 해제" over the tasks in view. */
  toggleAll: (inView: readonly Task[]) => void;
  /** Drops what is not itself one of these rows. Selection mode goes on, or with `end` ends when nothing is left. */
  keepOnly: (rows: readonly Task[], end?: boolean) => void;
}

/**
 * Where `TaskRows` finds the screen's selection when its props do not name one. A screen provides it around its lists
 * and renders `SelectionBatchBar`; every row then enters selection on a long press (or a hold released in place).
 */
export const TaskSelectionContext = createContext<TaskSelection | null>(null);

export const useTaskSelectionContext = () => useContext(TaskSelectionContext);

/**
 * Multi-select for one screen. Selection belongs to the screen: Android back ends it first (instead of leaving the
 * screen), and leaving the screen or tab ends it. Usable in any component inside a screen (it uses `useFocusEffect`).
 */
export function useTaskSelection(): TaskSelection {
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
  const selecting = selectedIds !== null;

  useFocusEffect(useCallback(() => {
    if (!selecting) return undefined;
    return onBack(() => {
      setSelectedIds(null);
      return true;
    });
  }, [selecting]));
  // Blur (another tab, a pushed screen) and unmount end it.
  useFocusEffect(useCallback(() => () => setSelectedIds(null), []));

  // The long press that starts selection re-renders (and on a sortable list remounts) the rows under the finger, so
  // its release can arrive as a tap on the new row: that one tap must not deselect what was just selected.
  const started = useRef<{ id: string; at: number } | null>(null);
  const toggle = useCallback((task: Task) => {
    if (isStartRelease(started.current, task.id, Date.now())) return;
    started.current = null;
    setSelectedIds((prev) => toggleSelected(prev, task.id));
  }, []);
  // The row already gave the long-press haptic.
  const start = useCallback((task: Task) => {
    started.current = { id: task.id, at: Date.now() };
    setSelectedIds(new Set([task.id]));
  }, []);
  const enter = useCallback(() => setSelectedIds(new Set()), []);
  const clear = useCallback(() => setSelectedIds(null), []);
  const toggleAll = useCallback((inView: readonly Task[]) => {
    haptic.tap();
    setSelectedIds((prev) => toggleSelectAll(prev, inView.map((task) => task.id)));
  }, []);
  const keepOnly = useCallback((rows: readonly Task[], end = false) => {
    setSelectedIds((prev) => (end ? keepShown : keepSelected)(prev, rows.map((task) => task.id)));
  }, []);

  return useMemo(
    () => ({ selectedIds, selecting, toggle, start, enter, clear, toggleAll, keepOnly }),
    [selectedIds, selecting, toggle, start, enter, clear, toggleAll, keepOnly],
  );
}
