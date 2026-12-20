import { useIsRestoring, useMutationState, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { runCopy } from '../taskRun/copy';
import { showToast } from '@/lib/toast';
import { api } from '@/lib/api';
import type { Tag, Task, TaskTag } from '@/lib/shared';

import { pendingKind, projectKinds, readKinds } from './taskKind';

export const TaskKinds = createContext(projectKinds(undefined, undefined, []));
export const useTaskKinds = () => useContext(TaskKinds);

export function useKindProjection(tasks: Task[] | undefined, failed: boolean) {
  const restoring = useIsRestoring();
  const { data: tags, isError: tagsFailed } = useQuery({ queryKey: keys.tags, queryFn: api.tags });
  const { data: links, isError: linksFailed } = useQuery({ queryKey: keys.taskTags, queryFn: api.taskTags });
  const pending = useMutationState({
    filters: { mutationKey: ['write', 'task'], status: 'pending' },
    select: m => pendingKind(m.options.mutationKey?.[2], m.state.variables),
  });
  const unavailable = restoring || failed || tagsFailed || linksFailed || !tasks;
  return useMemo(() => projectKinds(unavailable ? undefined : tags, links, pending, tasks),
    [unavailable, tags, links, pending, tasks]);
}

/** For action boundaries only. React may not yet have committed the latest write. */
export function liveKinds(includeCompleted = false) {
  const pending = queryClient.getMutationCache().findAll({ mutationKey: ['write', 'task'], status: 'pending' });
  const open = queryClient.getQueryData<Task[]>(keys.tasks);
  const tasks = open && includeCompleted
    ? [...queryClient.getQueriesData<Task[]>({ queryKey: keys.completedTasks }).flatMap(([, rows]) => rows ?? []), ...open]
    : open;
  const failed = [keys.tasks, keys.tags, keys.taskTags].some(key => queryClient.getQueryState(key)?.status === 'error');
  return projectKinds(!tasks || failed ? undefined : queryClient.getQueryData<Tag[]>(keys.tags), queryClient.getQueryData<TaskTag[]>(keys.taskTags),
    pending.map(m => pendingKind(m.options.mutationKey?.[2], m.state.variables)), tasks);
}

/** Snapshot once per copy operation, including descendants. */
export function kindReader() {
  const reader = readKinds(liveKinds(true));
  if (!reader) showToast(runCopy.loading);
  return reader;
}
