import { queryClient } from '@/data/client';
import { keys, writes } from '@/data/keys';
import { hideTasks, isTaskHidden, openFamily, unhideTasks, type useTaskActions } from '@/data/tasks';
import { setTaskReminder } from '@/features/reminders/overrides';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { sameInstant, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { deletePlan, skipTarget } from './batchUndo';
import { missedTarget, overduePlan } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deferDelete } from './pendingDeletes';
import type { TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';

// Removing several tasks behind one undo toast, shared by multi-select (BatchBar) and 지난 할 일 삭제.

type Actions = Pick<ReturnType<typeof useTaskActions>, 'remove' | 'update'>;

export function patchCachedOccurrenceAt(taskId: string, occurrenceAt: string | null, expectedDueAt: string | null) {
  setTimeout(() => {
    queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
      item.id === taskId && sameInstant(item.due_at, expectedDueAt)
        ? { ...item, occurrence_at: occurrenceAt }
        : item
    )));
  }, 0);
}

/** Hides `selected` with everything beneath them; `commit` (the toast's close) deletes them, `undo` shows them again. */
export function holdDelete(selected: readonly Task[], remove: Actions['remove']) {
  const { rootIds, hiddenIds } = deletePlan(selected, openFamily);
  const deletedSet = new Set(hiddenIds);
  hideTasks(hiddenIds);
  const pending = deferDelete(rootIds, remove);
  return {
    count: rootIds.length,
    nested: hiddenIds.length - rootIds.length,
    undo: () => {
      pending.undo();
      unhideTasks(hiddenIds);
    },
    commit: () => {
      pending.commit();
      taskLinks.set((previous) => {
        let changed = false;
        const next: Record<string, TaskLink> = {};
        for (const [ownerId, link] of Object.entries(previous)) {
          if (deletedSet.has(ownerId) || (link.kind === 'task' && deletedSet.has(link.id))) {
            changed = true;
            continue;
          }
          next[ownerId] = link;
        }
        return changed ? next : previous;
      });
      for (const id of hiddenIds) setTaskReminder(id, null);
    },
  };
}

/** Moves each repeating task on to its `target`, its series untouched. One whose rule gives none stays as it is. */
export function skipOccurrences(
  tasks: readonly Task[], update: Actions['update'], target: (task: Task) => string | null = (task) => skipTarget(task),
) {
  const skipped: { id: string; previousDueAt: string; previousOccurrenceAt: string | null; nextDueAt: string; status: () => string | undefined }[] = [];
  for (const task of tasks) {
    const nextDueAt = target(task);
    if (!nextDueAt || !task.due_at) continue;
    update(task.id, { due_at: nextDueAt, expected_due_at: task.due_at, preserve_recurrence: true });
    const write = queryClient.getMutationCache().findAll({ mutationKey: writes.updateTask }).at(-1);
    skipped.push({
      id: task.id, previousDueAt: task.due_at, previousOccurrenceAt: task.occurrence_at, nextDueAt, status: () => write?.state.status,
    });
  }
  return {
    count: skipped.length,
    undo: () => {
      const cached = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
      for (const entry of skipped) {
        const current = cached.find((item) => item.id === entry.id);
        const status = entry.status();
        // Refused: it never moved, or was moved on the other phone first.
        if (!current || status === 'error') continue;
        // Right after the tap the list may not show the move yet. Any other date was set elsewhere since.
        const waiting = status !== 'success' && sameInstant(current.due_at, entry.previousDueAt);
        if (!waiting && !sameInstant(current.due_at, entry.nextDueAt)) continue;
        update(entry.id, {
          due_at: entry.previousDueAt,
          expected_due_at: entry.nextDueAt,
          preserve_recurrence: true,
        });
        patchCachedOccurrenceAt(entry.id, entry.previousOccurrenceAt, entry.previousDueAt);
      }
    },
  };
}

/** A second tap this soon belongs to the first one. */
export const SECOND_TAP_MS = 600;
/** The usual 5.5 seconds are short for an undo that covers this many tasks. */
const UNDO_MS = 10_000;
let deletedAllAt = -Infinity;

/** 모두 삭제: every one of the `listed` tasks, at one tap. */
export function deleteAllOverdue(listed: readonly string[], actions: Actions): void {
  const now = performance.now();
  if (now - deletedAllAt < SECOND_TAP_MS) return;
  deletedAllAt = now;
  deleteOverdue(listed, new Set(listed), actions, true);
}

/**
 * Removes the `ticked` ones of `listed`, looking each up again, with one toast whose undo takes back both parts.
 * `everything` also says how many were kept, since no list showed them.
 */
export function deleteOverdue(listed: readonly string[], ticked: ReadonlySet<string>, actions: Actions, everything = false): void {
  const now = Temporal.Now.instant();
  const { dayStartHour } = getPersonalPrefs();
  const { remove, skip, left } = overduePlan(listed, ticked, {
    open: (queryClient.getQueryData<Task[]>(keys.tasks) ?? []).filter((task) => !isTaskHidden(task.id)),
    completed: queryClient.getQueryData<Task[]>(keys.completedTasks),
    now,
    dayStartHour,
  });
  if (!remove.length && !skip.length) {
    showToast(left ? copy.kept(left) : copy.none, { why: 'blocked' });
    return;
  }
  haptic.warning();
  const skipped = skipOccurrences(skip, actions.update, (task) => missedTarget(task, now, dayStartHour));
  const held = remove.length ? holdDelete(remove, actions.remove) : null;
  const deleted = held?.count ?? 0;
  const done = everything && !skipped.count ? copy.doneAll(deleted) : copy.done(deleted, skipped.count);
  showToast(everything && left ? `${done} · ${copy.kept(left)}` : done, {
    duration: UNDO_MS,
    errorsWait: true,
    actionLabel: '실행 취소',
    onAction: () => {
      held?.undo();
      skipped.undo();
    },
    onDismiss: held?.commit,
  });
}
