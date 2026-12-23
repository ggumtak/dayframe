import { useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';

import { hideTasks, openFamily, useTaskActions, whenOriginalKept } from '@/data/tasks';
import { setTaskReminder } from '@/features/reminders/overrides';
import { createLocalStore } from '@/lib/localStore';

import { linksAfterCopy, parsePending, withoutPending, withPending } from './pendingDeletesModel';
import { taskLinks } from './taskLinks';

/**
 * Deletes waiting behind an undo toast. A delete hides the task at once and is sent when the toast closes; if the app
 * is closed or killed first, the toast never closes, so the ids are kept here and the delete is finished on the next
 * start (useFinishPendingDeletes) instead of the task coming back.
 */
const pendingDeletes = createLocalStore<string[]>({
  key: 'dayframe-pending-deletes-v1', initial: [], accountScoped: true, parse: parsePending,
});

// One per waiting toast: told when a copy was refused, so its original stays.
const waiting = new Set<(id: string) => void>();
whenOriginalKept((id) => {
  for (const keep of waiting) keep(id);
  pendingDeletes.set((pending) => withoutPending(pending, [id]));
});

/**
 * A delete that waits for its undo toast: `undo` drops it, `commit` sends it (on the toast's close) and returns the
 * tasks that stay because a copy of theirs was refused. Either way it is forgotten here; until then it survives the app
 * closing.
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
    commit: (): ReadonlySet<string> => {
      waiting.delete(keep);
      const gone = rootIds.filter((id) => !kept.has(id));
      for (const id of gone) remove(id);
      // A kept one may wait again by now, behind a later toast.
      pendingDeletes.set((pending) => withoutPending(pending, gone));
      return new Set([...kept].flatMap((id) => [...openFamily(id)]));
    },
  };
}

/** After 분리 or 묶기: the replaced tasks' own alerts and links go with them. Those that stay keep theirs. */
export function dropOriginals(
  hidden: Iterable<string>, stayed: ReadonlySet<string>, copies: ReadonlyMap<string, string>,
) {
  const gone = [...hidden].filter((id) => !stayed.has(id));
  for (const id of gone) setTaskReminder(id, null);
  taskLinks.set((links) => linksAfterCopy(links, gone, stayed, copies));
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
