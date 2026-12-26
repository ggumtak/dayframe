import { useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';

import { hideTasks, useTaskActions, whenCopied } from '@/data/tasks';
import { setTaskReminder } from '@/features/reminders/overrides';
import { createLocalStore, registerAccountStoreReset } from '@/lib/localStore';

import { linksAfterCopy, parsePending, withoutPending, withPending } from './pendingDeletesModel';
import type { TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';

/**
 * Deletes waiting behind an undo toast. A delete hides the task at once and is sent when the toast closes; if the app
 * is closed or killed first, the toast never closes, so the ids are kept here and the delete is finished on the next
 * start (useFinishPendingDeletes) instead of the task coming back.
 */
const pendingDeletes = createLocalStore<string[]>({
  key: 'dayframe-pending-deletes-v1', initial: [], accountScoped: true, parse: parsePending,
});

const editLinks = (edit: (links: Record<string, TaskLink>) => Record<string, TaskLink>) =>
  void taskLinks.getWhenReady().then(() => taskLinks.set(edit), () => {});

// One per waiting toast: told when a copy was refused, so its original stays.
const waiting = new Set<(id: string) => void>();
registerAccountStoreReset(() => waiting.clear());
whenCopied({
  refused: (id, copies) => {
    for (const keep of waiting) keep(id);
    pendingDeletes.set((pending) => withoutPending(pending, [id]));
    editLinks((links) => linksAfterCopy(links, [], new Set(copies.keys()), copies));
  },
  replaced: (gone, copies) => {
    for (const id of gone) setTaskReminder(id, null);
    editLinks((links) => linksAfterCopy(links, gone, new Set(), copies));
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
      if (!waiting.delete(keep)) return;
      pendingDeletes.set((pending) => withoutPending(pending, rootIds));
    },
    commit: () => {
      if (!waiting.delete(keep)) return;
      const gone = rootIds.filter((id) => !kept.has(id));
      for (const id of gone) remove(id);
      // A kept one may wait again by now, behind a later toast.
      pendingDeletes.set((pending) => withoutPending(pending, gone));
    },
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
    const pending = pendingDeletes.get();
    if (!pending.length) return;
    hideTasks(pending);
    for (const id of pending) remove(id);
    pendingDeletes.set((current) => withoutPending(current, pending));
  }, [ready, remove]);
}
