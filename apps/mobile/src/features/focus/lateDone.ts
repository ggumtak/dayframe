import { useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';

import { checkpointWrites, queryClient } from '@/data/client';
import { writes } from '@/data/keys';
import type { CompleteTaskVars } from '@/data/tasks';
import { stableUuid } from '@/features/reminders/plan';
import type { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { createLocalStore } from '@/lib/localStore';
import type { Task } from '@/lib/shared';

import { type LateDone, lateDoneTask, parseLateDone, withLateDone, withoutLateDone } from './lateDoneModel';

/** Kept on the phone, so the app may be closed again, or stay without a connection, before the list is there. */
const lateDone = createLocalStore<LateDone[]>({
  key: 'dayframe-focus-late-done-v1', initial: [], accountScoped: true, parse: parseLateDone,
  mergeOnHydrate: (stored, current) => current.reduce(withLateDone, stored),
});

export const finishWhenListed = (done: LateDone) => lateDone.set((waiting) => withLateDone(waiting, done));

const taken = new Set<string>();

/** Checks off the tasks left waiting as soon as there is a list, each of them once. */
export function useFinishLateDone(tasks: readonly Task[] | undefined, complete: ReturnType<typeof useTaskFlow>['complete']): void {
  const waiting = lateDone.useValue();
  const hydrated = lateDone.useHydrated();
  const restoring = useIsRestoring();
  useEffect(() => {
    if (!hydrated || restoring || !tasks) return;
    for (const done of waiting) {
      // The same for every try, so a second one after a restart changes nothing on the server.
      const requestId = stableUuid(`focus-done|${done.taskId}|${done.at}`);
      if (taken.has(requestId)) continue;
      taken.add(requestId);
      const queued = queryClient.getMutationCache().findAll({ mutationKey: writes.completeTask, status: 'pending' })
        .some((mutation) => (mutation.state.variables as CompleteTaskVars).id === done.taskId);
      const task = queued ? undefined : lateDoneTask(done, tasks);
      if (task) complete(task, { doneAt: new Date(done.at).toISOString(), requestId });
      // Forgotten only once the queue that holds the completion is on the disk.
      void checkpointWrites().catch(() => {}).then(() => lateDone.set((list) => withoutLateDone(list, done)));
    }
  }, [complete, hydrated, restoring, tasks, waiting]);
}
