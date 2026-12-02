import type { Task } from '../../lib/shared.ts';

import { completionDismissKey } from './dismissedCompletionsModel.ts';

// The model behind CompletedTaskRow / CompletedInspectSheet, free of React Native so node:test can check it.

/** One finished thing on a "완료한 일" list: a one-off task, or one checked-off occurrence of a repeating task. */
export interface CompletedEntry {
  /** Unique per row: a repeating task appears once per completion. */
  key: string;
  task: Task;
  completedAt: string;
  /** A repeating task's occurrence: it cannot be reopened, only hidden from the record. */
  isRecurring: boolean;
}

export const completedEntryKey = (taskId: string, completedAt: string) => `${taskId}|${completedAt}`;

/**
 * What deleting `entries` does: one-off tasks are hidden at once (with everything under them) and deleted when the undo
 * toast goes; a repeating task's occurrence is only dismissed from the record (the task itself stays open).
 */
export function completedDeletePlan(
  entries: readonly Pick<CompletedEntry, 'task' | 'completedAt' | 'isRecurring'>[],
  descendantsOf: (id: string) => Iterable<string>,
): { rootIds: string[]; hiddenIds: string[]; dismissKeys: string[] } {
  const rootIds: string[] = [];
  const hidden = new Set<string>();
  const dismissKeys: string[] = [];
  for (const entry of entries) {
    if (entry.isRecurring) {
      dismissKeys.push(completionDismissKey(entry.task.id, entry.completedAt));
      continue;
    }
    if (rootIds.includes(entry.task.id)) continue;
    rootIds.push(entry.task.id);
    hidden.add(entry.task.id);
    for (const id of descendantsOf(entry.task.id)) hidden.add(id);
  }
  return { rootIds, hiddenIds: [...hidden], dismissKeys };
}

/** Toast line for a completed-record delete. */
export const completedDeleteMessage = (count: number) => (count === 1 ? '완료 기록을 삭제했습니다.' : `완료 기록 ${count}개를 삭제했습니다.`);
