import { useMutationState, useQuery } from '@tanstack/react-query';
import { memo, useEffect } from 'react';

import { keys, writes } from '@/data/keys';
import type { CompleteTaskVars } from '@/data/tasks';
import { api } from '@/lib/api';

/** Watch only the linked task and only completions since this round began (a repeating task keeps its ID). */
export const TaskFocusCompletion = memo(function TaskFocusCompletion({ taskId, startedAt, onComplete }: {
  taskId: string; startedAt: string; onComplete: (at: number) => void;
}) {
  const since = Date.parse(startedAt);
  // Pending writes are visible immediately, including offline. Persisted history covers widgets, sync and restarts.
  const local = useMutationState({
    filters: { mutationKey: writes.completeTask, predicate: (mutation) => {
      const vars = mutation.state.variables as CompleteTaskVars | undefined;
      return mutation.state.status !== 'error' && vars?.id === taskId;
    } },
    select: (mutation) => {
      const vars = mutation.state.variables as CompleteTaskVars;
      return vars.completed_at ? Date.parse(vars.completed_at) : mutation.state.submittedAt;
    },
  });
  const { data: remote } = useQuery({
    queryKey: [...keys.done, 'since', startedAt],
    queryFn: () => api.completionsSince(startedAt),
    select: (rows) => rows.filter((row) => row.task.id === taskId).map((row) => Date.parse(row.completed_at)),
    gcTime: 0, meta: { persist: false },
  });
  const completedAt = [...local, ...(remote ?? [])].reduce((first, at) => at >= since ? Math.min(first, at) : first, Infinity);
  useEffect(() => {
    if (Number.isFinite(completedAt)) onComplete(completedAt);
  }, [completedAt, onComplete]);
  return null;
});
