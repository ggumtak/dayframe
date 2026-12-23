import { useEffect } from 'react';

import { hideTasks, useTaskActions, whenOriginalKept } from '@/data/tasks';
import { createLocalStore } from '@/lib/localStore';

import { parsePending, withoutPending, withPending } from './pendingDeletesModel';

/**
 * Deletes waiting behind an undo toast. A delete hides the task at once and is sent when the toast closes; if the app
 * is closed or killed first, the toast never closes, so the ids are kept here and the delete is finished on the next
 * start (useFinishPendingDeletes) instead of the task coming back.
 */
const pendingDeletes = createLocalStore<string[]>({
  key: 'dayframe-pending-deletes-v1', initial: [], accountScoped: true, parse: parsePending,
});

// Originals whose copy was refused while their toast was up: they stay.
const kept = new Set<string>();
whenOriginalKept((id) => {
  kept.add(id);
  pendingDeletes.set((pending) => withoutPending(pending, [id]));
});

/**
 * A delete that waits for its undo toast: `undo` drops it, `commit` sends it (on the toast's close). Either way it is
 * forgotten here; until then it survives the app closing.
 */
export function deferDelete(rootIds: readonly string[], remove: (id: string) => void) {
  for (const id of rootIds) kept.delete(id);
  pendingDeletes.set((pending) => withPending(pending, rootIds));
  return {
    undo: () => pendingDeletes.set((pending) => withoutPending(pending, rootIds)),
    commit: () => {
      for (const id of rootIds) if (!kept.has(id)) remove(id);
      pendingDeletes.set((pending) => withoutPending(pending, rootIds));
    },
  };
}

/** Finishes the deletes an earlier run left waiting (signed in, once the saved list has been read). */
export function useFinishPendingDeletes(): void {
  const ready = pendingDeletes.useHydrated();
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
