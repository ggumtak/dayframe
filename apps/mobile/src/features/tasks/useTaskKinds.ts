import { useIsRestoring, useMutationState, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { forgetCompleted, isTaskHidden, readTaskTags } from '@/data/tasks';
import { runCopy } from '../taskRun/copy';
import { showToast } from '@/lib/toast';
import { api } from '@/lib/api';
import type { Tag, Task, TaskTag } from '@/lib/shared';

import { openTree } from './subtaskPromotion';
import { completedRows, pendingKind, projectKinds, readKinds, sourceIds } from './taskKind';

export const TaskKinds = createContext(projectKinds(undefined, undefined, []));
export const useTaskKinds = () => useContext(TaskKinds);

export function useKindProjection(tasks: Task[] | undefined, failed: boolean) {
  const restoring = useIsRestoring();
  const { data: tags, isError: tagsFailed } = useQuery({ queryKey: keys.tags, queryFn: api.tags });
  const { data: links, isError: linksFailed } = useQuery({ queryKey: keys.taskTags, queryFn: readTaskTags });
  const pending = useMutationState({
    // Other writes would only change the length of this list, and with it every reader of the kinds.
    filters: { mutationKey: ['write', 'task'], status: 'pending', predicate: m => !!pendingKind(m.options.mutationKey?.[2], m.state.variables) },
    select: m => pendingKind(m.options.mutationKey?.[2], m.state.variables),
  });
  const unavailable = restoring || !tasks;
  const stale = failed || tagsFailed || linksFailed;
  return useMemo(() => projectKinds(unavailable ? undefined : tags, links, pending, tasks, stale),
    [unavailable, tags, links, pending, tasks, stale]);
}

/** For action boundaries only. React may not yet have committed the latest write. */
export function liveKinds(includeCompleted = false) {
  const pending = queryClient.getMutationCache().findAll({ mutationKey: ['write', 'task'], status: 'pending' });
  const open = queryClient.getQueryData<Task[]>(keys.tasks);
  const tasks = open && includeCompleted
    ? [...completedRows(queryClient), ...open]
    : open;
  const failed = [keys.tasks, keys.tags, keys.taskTags].some(key => queryClient.getQueryState(key)?.status === 'error');
  return projectKinds(tasks && queryClient.getQueryData<Tag[]>(keys.tags), queryClient.getQueryData<TaskTag[]>(keys.taskTags),
    pending.map(m => pendingKind(m.options.mutationKey?.[2], m.state.variables)), tasks, failed);
}

export function refreshKinds() {
  showToast(runCopy.loading, { actionLabel: '새로고침', onAction: () => {
    forgetCompleted();
    for (const key of [keys.tasks, keys.completedTasks, keys.tags, keys.taskTags]) {
      void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'all' });
    }
  } });
}

/** The open tasks to copy from (see openTree), without those deleted behind an undo. Null when that cannot be told yet. */
export const copySources = () => openTree(queryClient.getQueryData<Task[]>(keys.tasks) ?? [], queryClient.getQueryData<Task[]>(keys.completedTasks))
  ?.filter(task => !isTaskHidden(task.id)) ?? null;

/** Snapshot the exact copy sources before any changes, including descendants. */
export function kindReader(roots: readonly Pick<Task, 'id'>[], children?: 'open' | ((id: string) => readonly Task[])) {
  const byParent = new Map<string, Task[]>();
  if (children === 'open') {
    const open = copySources();
    if (!open) {
      refreshKinds();
      return null;
    }
    for (const task of open) {
      if (!task.parent_task_id) continue;
      const list = byParent.get(task.parent_task_id) ?? [];
      list.push(task);
      byParent.set(task.parent_task_id, list);
    }
  }
  const ids = sourceIds(roots, children === 'open' ? id => byParent.get(id) ?? [] : children);
  const reader = readKinds(liveKinds(true), ids);
  if (!reader) refreshKinds();
  return reader;
}
