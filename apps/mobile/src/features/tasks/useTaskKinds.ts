import { useIsRestoring, useMutationState, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { api } from '@/lib/api';
import type { Tag, TaskTag } from '@/lib/shared';

import { pendingKind, projectKinds, type TaskKind } from './taskKind';

export const TaskKinds = createContext(projectKinds(undefined, undefined, []));
export const useTaskKinds = () => useContext(TaskKinds);

export function useKindProjection() {
  const restoring = useIsRestoring();
  const { data: tags } = useQuery({ queryKey: keys.tags, queryFn: api.tags });
  const { data: links } = useQuery({ queryKey: keys.taskTags, queryFn: api.taskTags });
  const pending = useMutationState({
    filters: { mutationKey: ['write', 'task'], status: 'pending' },
    select: m => pendingKind(m.options.mutationKey?.[2], m.state.variables),
  });
  return useMemo(() => projectKinds(restoring ? undefined : tags, links, pending), [restoring, tags, links, pending]);
}

/** For action boundaries only. React may not yet have committed the latest write. */
export function liveKinds() {
  const pending = queryClient.getMutationCache().findAll({ mutationKey: ['write', 'task'], status: 'pending' });
  return projectKinds(queryClient.getQueryData<Tag[]>(keys.tags), queryClient.getQueryData<TaskTag[]>(keys.taskTags),
    pending.map(m => pendingKind(m.options.mutationKey?.[2], m.state.variables)));
}

/** Snapshot once per copy operation, including descendants. */
export function kindReader() {
  const { checks } = liveKinds();
  return (id: string): TaskKind => checks.has(id) ? 'check' : 'focus';
}
