import { useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';

import { checkpointWrites, claimedAccountId, queryClient } from '@/data/client';
import { writes } from '@/data/keys';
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
const withdrawn = new Set<string>();
const pendingDeletes = createLocalStore<string[]>({
  key: 'dayframe-pending-deletes-v1', initial: [], accountScoped: true, parse: parsePending,
  mergeOnHydrate: (stored, current) => withPending(stored.filter(id => !withdrawn.has(id)), current),
});

// A copy can fail, or the owner can undo, before the disk list arrives.
function forget(ids: readonly string[]) {
  for (const id of ids) withdrawn.add(id);
  pendingDeletes.set(pending => withoutPending(pending, ids));
  const clear = () => { for (const id of ids) withdrawn.delete(id); };
  void pendingDeletes.getWhenReady().then(clear, clear);
}

const editLinks = (edit: (links: Record<string, TaskLink>) => Record<string, TaskLink>) =>
  void taskLinks.getWhenReady().then(() => taskLinks.set(edit), () => {});

// One per waiting toast: told when a copy was refused, so its original stays.
const waiting = new Map<(id: string) => void, readonly string[]>();
const openIds = () => new Set([...waiting.values()].flat());
registerAccountStoreReset(() => {
  waiting.clear();
  withdrawn.clear();
});
whenCopied({
  refused: (id, copies) => {
    for (const keep of waiting.keys()) keep(id);
    forget([id]);
    editLinks((links) => linksAfterCopy(links, [], new Set(copies.keys()), copies));
  },
  replaced: (gone, copies) => {
    for (const id of gone) setTaskReminder(id, null);
    editLinks((links) => linksAfterCopy(links, gone, new Set(), copies));
  },
});

// Until the outbox is durable a restart needs this list. A stop after the
// checkpoint can leave both copies, so resume each delete only once.
function sendDeletes(ids: string[], remove: (id: string) => void, recovering = false) {
  if (!ids.length) return;
  const owner = claimedAccountId();
  const queued = new Set(queryClient.getMutationCache().findAll({ mutationKey: writes.deleteTask, status: 'pending' })
    .map(mutation => mutation.state.variables));
  const missing = ids.filter(id => !queued.has(id));
  if (recovering && missing.length) hideTasks(missing);
  for (const id of missing) remove(id);
  void checkpointWrites().then(saved => {
    if (!saved || claimedAccountId() !== owner) return;
    const open = openIds();
    forget(ids.filter(id => !open.has(id)));
  });
}

/**
 * A delete that waits for its undo toast: `undo` drops it, `commit` sends it (on the toast's close), but not for a task
 * that stays because a copy of it was refused. Either way it is forgotten here; until then it survives the app closing.
 */
export function deferDelete(rootIds: readonly string[], remove: (id: string) => void) {
  const kept = new Set<string>();
  const keep = (id: string) => { if (rootIds.includes(id)) kept.add(id); };
  waiting.set(keep, rootIds);
  pendingDeletes.set((pending) => withPending(pending, rootIds));
  return {
    undo: () => {
      if (!waiting.delete(keep)) return;
      forget(rootIds);
    },
    commit: () => {
      if (!waiting.delete(keep)) return;
      const gone = rootIds.filter((id) => !kept.has(id));
      // A kept one may wait again by now, behind a later toast.
      sendDeletes(gone, remove);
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
    const open = openIds();
    const pending = pendingDeletes.get().filter(id => !open.has(id));
    sendDeletes(pending, remove, true);
  }, [ready, remove]);
}
