import { queryClient } from '@/data/client';
import { keys, writes } from '@/data/keys';
import type { UpdateTaskVars, useTaskActions } from '@/data/tasks';
import { sameInstant, Temporal } from '@/lib/dates';
import { nextOccurrence, occurrenceFloor, type Task } from '@/lib/shared';

import { occurrenceBack } from './scheduleUndo';

export function patchCachedOccurrenceAt(taskId: string, occurrenceAt: string | null, expectedDueAt: string | null) {
  setTimeout(() => {
    queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
      item.id === taskId && sameInstant(item.due_at, expectedDueAt)
        ? { ...item, occurrence_at: occurrenceAt }
        : item
    )));
  }, 0);
}

type SkipPatch = Extract<UpdateTaskVars['patch'], { preserve_recurrence: true }>;

/** 이번만 건너뛰기. The caller shows the toast, possibly together with a deferred delete. */
export function batchSkip(recurringSelected: readonly Task[], actions: Pick<ReturnType<typeof useTaskActions>, 'update'>) {
  const skipped: { id: string; previousOccurrenceAt: string | null; patch: SkipPatch }[] = [];
  for (const task of recurringSelected) {
    if (!task.recurrence_rule || !task.due_at) continue;
    try {
      const anchorAt = task.recurrence_anchor_at ?? task.due_at;
      const mode = task.recurrence_mode ?? 'schedule';
      const floor = occurrenceFloor(task, Temporal.Now.instant());
      const nextDueAt = nextOccurrence(
        task.recurrence_rule,
        task.timezone,
        anchorAt,
        floor,
        task.all_day,
        task.recurrence_local_time,
        mode,
      );
      const patch: SkipPatch = { due_at: nextDueAt, expected_due_at: task.due_at, preserve_recurrence: true };
      actions.update(task.id, patch);
      skipped.push({ id: task.id, previousOccurrenceAt: task.occurrence_at, patch });
    } catch {
      // Ignore malformed recurrence rule on individual items.
    }
  }
  const undo = () => {
    if (!skipped.length) return;
    // update keeps the patch object. Match this exact attempt, even if another update touched the same task.
    const status = new Map(queryClient.getMutationCache().findAll({ mutationKey: writes.updateTask })
      .map(({ state }) => [(state.variables as UpdateTaskVars | undefined)?.patch, state.status]));
    const dates = new Map(queryClient.getQueryData<Task[]>(keys.tasks)?.map(t => [t.id, t.due_at]));
    for (const { id, patch, previousOccurrenceAt } of skipped) {
      const result = status.get(patch);
      // A queued skip can be undone even before its optimistic date appears.
      if (result === 'error' || (result !== 'pending' && !sameInstant(dates.get(id) ?? null, patch.due_at))) continue;
      const before = { due_at: patch.expected_due_at, occurrence_at: previousOccurrenceAt };
      for (const back of occurrenceBack(before, patch.due_at)) actions.update(id, back);
      patchCachedOccurrenceAt(id, previousOccurrenceAt, patch.expected_due_at);
    }
  };
  return { count: skipped.length, undo };
}
