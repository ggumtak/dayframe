import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import type { useTaskActions } from '@/data/tasks';
import { sameInstant, Temporal } from '@/lib/dates';
import { nextOccurrence, occurrenceFloor, type Task } from '@/lib/shared';

export function patchCachedOccurrenceAt(taskId: string, occurrenceAt: string | null, expectedDueAt: string | null) {
  setTimeout(() => {
    queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
      item.id === taskId && sameInstant(item.due_at, expectedDueAt)
        ? { ...item, occurrence_at: occurrenceAt }
        : item
    )));
  }, 0);
}

/** 이번 반복 건너뛰기. The caller shows the toast, possibly together with a deferred delete. */
export function batchSkip(recurringSelected: readonly Task[], actions: Pick<ReturnType<typeof useTaskActions>, 'update'>) {
  const skipped: { id: string; previousDueAt: string; previousOccurrenceAt: string | null; nextDueAt: string }[] = [];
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
      actions.update(task.id, {
        due_at: nextDueAt,
        expected_due_at: task.due_at,
        preserve_recurrence: true,
      });
      skipped.push({
        id: task.id,
        previousDueAt: task.due_at,
        previousOccurrenceAt: task.occurrence_at,
        nextDueAt,
      });
    } catch {
      // Ignore malformed recurrence rule on individual items.
    }
  }
  const undo = () => {
    const cached = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    for (const entry of skipped) {
      const current = cached.find((item) => item.id === entry.id);
      actions.update(entry.id, {
        due_at: entry.previousDueAt,
        expected_due_at: current?.due_at ?? entry.nextDueAt,
        preserve_recurrence: true,
      });
      patchCachedOccurrenceAt(entry.id, entry.previousOccurrenceAt, entry.previousDueAt);
    }
  };
  return { count: skipped.length, undo };
}
