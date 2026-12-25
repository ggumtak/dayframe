import { useIsRestoring } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { checkpointWrites, queryClient } from '@/data/client';
import { writes } from '@/data/keys';
import { completedTasksOnce, type CompleteTaskVars } from '@/data/tasks';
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

/** The tasks still waiting, which a sign-out would forget. Rejects when that cannot be told. */
export const lateDoneIds = async () => (await lateDone.getWhenReady()).map((item) => item.taskId);

const taken = new Set<string>();

/** Checks off the tasks left waiting as soon as there is a list, each of them once. */
export function useFinishLateDone(tasks: readonly Task[] | undefined, complete: ReturnType<typeof useTaskFlow>['complete']): void {
  const waiting = lateDone.useValue();
  const hydrated = lateDone.useHydrated();
  const restoring = useIsRestoring();
  const latest = useRef(tasks);
  useEffect(() => {
    latest.current = tasks;
    if (!hydrated || restoring || !tasks) return;
    for (const done of waiting) {
      // The same for every try, so a second one after a restart changes nothing on the server.
      const requestId = stableUuid(`focus-done|${done.taskId}|${done.at}`);
      if (taken.has(requestId)) continue;
      taken.add(requestId);
      const finish = () => {
        // Signed out while the completed tasks were read.
        if (!lateDone.get().includes(done)) return;
        const queued = queryClient.getMutationCache().findAll({ mutationKey: writes.completeTask, status: 'pending' })
          .some((mutation) => (mutation.state.variables as CompleteTaskVars).id === done.taskId);
        const task = queued ? undefined : lateDoneTask(done, latest.current ?? []);
        if (task) complete(task, { doneAt: new Date(done.at).toISOString(), requestId });
        // Forgotten only once the queue that holds the completion is on the disk.
        void checkpointWrites().catch(() => {}).then(() => lateDone.set((list) => withoutLateDone(list, done)));
      };
      // A repeating checklist starts its next round with every subtask open, so its checked ones have to be known.
      if (lateDoneTask(done, tasks)?.recurrence_rule) void completedTasksOnce().then(finish);
      else finish();
    }
  }, [complete, hydrated, restoring, tasks, waiting]);
}
