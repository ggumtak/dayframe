import { useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';

import { finishOverdue, hideTasks, previewingOverdue, previewOverdue, useTaskActions, whenCopied } from '@/data/tasks';
import { setTaskReminder } from '@/features/reminders/overrides';
import { createLocalStore } from '@/lib/localStore';

import { withoutLinks } from '../../../../../packages/shared/recordCleanup';
import type { OverdueChange } from './overdueDelete';
import { linksAfterCopy, type PendingDelete, readPending, withoutPending, withPending } from './pendingDeletesModel';
import type { TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';

/**
 * Deletes waiting behind an undo toast. A delete hides the task at once and is sent when the toast closes; if the app
 * is closed or killed first, the toast never closes, so the ids are kept here and the delete is finished on the next
 * start (useFinishPendingDeletes) instead of the task coming back.
 */
const pendingDeletes = createLocalStore<PendingDelete[]>({
  key: 'dayframe-pending-deletes-v1', initial: [], accountScoped: true, parse: readPending,
});

const editLinks = (edit: (links: Record<string, TaskLink>) => Record<string, TaskLink>) =>
  void taskLinks.getWhenReady().then(() => taskLinks.set(edit), () => {});

// One per waiting toast: told when a copy was refused, so its original stays.
const waiting = new Set<(id: string) => void>();
whenCopied({
  refused: (id, copies) => {
    for (const keep of waiting) keep(id);
    pendingDeletes.set((pending) => withoutPending(pending, [id]));
    editLinks((links) => linksAfterCopy(links, [], new Set(copies.keys()), copies));
  },
  replaced: (gone, copies) => {
    for (const id of gone) setTaskReminder(id, null);
    editLinks(links => copies.size ? linksAfterCopy(links, gone, new Set(), copies) : withoutLinks(links, 'task', new Set(gone)));
  },
});

/**
 * A delete that waits for its undo toast: `undo` drops it, `commit` sends it (on the toast's close), but not for a task
 * that stays because a copy of it was refused. Either way it is forgotten here; until then it survives the app closing.
 */
export function deferDelete(rootIds: readonly string[], remove: (id: string) => void) {
  const kept = new Set<string>();
  const keep = (id: string) => { if (rootIds.includes(id)) kept.add(id); };
  waiting.add(keep);
  pendingDeletes.set((pending) => withPending(pending, rootIds));
  return {
    undo: () => {
      waiting.delete(keep);
      pendingDeletes.set((pending) => withoutPending(pending, rootIds));
    },
    commit: () => {
      waiting.delete(keep);
      const gone = rootIds.filter((id) => !kept.has(id));
      for (const id of gone) remove(id);
      // A kept one may wait again by now, behind a later toast.
      pendingDeletes.set((pending) => withoutPending(pending, gone));
    },
  };
}

/** One persistent write per toast in either direction, regardless of how many roots were selected. */
export function deferOverdue(changes: OverdueChange[]) {
  pendingDeletes.set(current => [...current, ...changes]);
  previewOverdue(changes, true);
  const batch = new Set<PendingDelete>(changes);
  const clear = () => pendingDeletes.set(current => current.filter(item => !batch.has(item)));
  return {
    undo: () => { clear(); previewOverdue(changes, false); },
    commit: () => { finishOverdue(changes); clear(); },
  };
}

/**
 * Finishes the deletes an earlier run left waiting (signed in, once the saved list and the write queue are back:
 * the copies of a 분리 go out first).
 */
export function useFinishPendingDeletes(): void {
  const hydrated = pendingDeletes.useHydrated();
  const restoring = useIsRestoring();
  const ready = hydrated && !restoring;
  const { remove } = useTaskActions();
  useEffect(() => {
    if (!ready) return;
    const pending = pendingDeletes.get().filter(item => typeof item === 'string' || !previewingOverdue(item));
    if (!pending.length) return;
    const ids = pending.filter(item => typeof item === 'string');
    hideTasks(ids);
    for (const id of ids) remove(id);
    finishOverdue(pending.filter(item => typeof item !== 'string'));
    pendingDeletes.set(current => current.filter(item => !pending.includes(item)));
  }, [ready, remove]);
}
