import { useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, useTaskActions, whenCopied } from '@/data/tasks';
import { loadReminderOverrides, setTaskReminder } from '@/features/reminders/overrides';
import { createLocalStore } from '@/lib/localStore';
import type { Task } from '@/lib/shared';

import { copiesToWake, linksAfterCopy, parsePending, parseQuiet, type QuietCopies, withoutPending, withPending } from './pendingDeletesModel';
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

/** Copies whose alert is off only because the original they were to replace is still there and rings. */
const quietCopies = createLocalStore<QuietCopies>({
  key: 'dayframe-quiet-copies-v1', initial: {}, accountScoped: true, parse: parseQuiet,
  mergeOnHydrate: (stored, current) => ({ ...stored, ...current }),
});

/** An original that stays has what the other device wrote, so of the two it is the one to ring. */
async function quietDown(copies: Iterable<readonly [original: string, copy: string]>) {
  await quietCopies.getWhenReady();
  const { tasks: alerts } = await loadReminderOverrides();
  for (const [original, copy] of copies) {
    if (alerts[copy] === 'off') continue;
    quietCopies.set((quiet) => ({ ...quiet, [copy]: { original, reminder: alerts[copy] ?? null } }));
    setTaskReminder(copy, 'off');
  }
}

/** With each list from the server: a copy rings again once its original is done, deleted or silent, wherever that was. */
async function wakeCopies(open: readonly Task[]) {
  if (!Object.keys(await quietCopies.getWhenReady()).length) return;
  const { tasks: alerts } = await loadReminderOverrides();
  const quiet = quietCopies.get(), { wake, left } = copiesToWake(quiet, open, alerts);
  if (Object.keys(left).length === Object.keys(quiet).length) return;
  for (const [copy, reminder] of wake) setTaskReminder(copy, reminder);
  quietCopies.set(left);
}
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
  const [scope, state] = event.query.queryKey;
  if (scope === keys.tasks[0] && state === keys.tasks[1]) void wakeCopies(event.query.state.data as Task[]).catch(() => {});
});

const editLinks = (edit: (links: Record<string, TaskLink>) => Record<string, TaskLink>) =>
  void taskLinks.getWhenReady().then(() => taskLinks.set(edit), () => {});

// One per waiting toast: told when a copy was refused, so its original stays.
const waiting = new Set<(id: string) => void>();
whenCopied({
  refused: (id, copies, refusedCopy) => {
    for (const keep of waiting) keep(id);
    pendingDeletes.set((pending) => withoutPending(pending, [id]));
    editLinks((links) => linksAfterCopy(links, [], new Set(copies.keys()), copies));
    void quietDown([...copies].filter(([, copy]) => copy !== refusedCopy)).catch(() => {});
  },
  kept: (copies) => void quietDown(copies).catch(() => {}),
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
