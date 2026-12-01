import { createContext } from 'react';

import { createLocalStore } from '@/lib/localStore';

import type { TaskLink } from './taskChain';

/**
 * Which task starts after which task or habit ("명상하기 완료 후"). The server has no such field, so the links
 * travel with the account's records, keyed by the id of the task that waits.
 */
export const taskLinks = createLocalStore<Record<string, TaskLink>>({
  key: 'dayframe-task-links-v1', initial: {}, accountScoped: true,
  parse: raw => {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const links: Record<string, TaskLink> = {};
    for (const [id, link] of Object.entries(value as Record<string, Partial<TaskLink> | null>)) {
      if (link && (link.kind === 'task' || link.kind === 'habit') && typeof link.id === 'string') links[id] = { kind: link.kind, id: link.id };
    }
    return links;
  },
});

export function setTaskLink(taskId: string, link: TaskLink | undefined): void {
  taskLinks.set((previous) => {
    const next = { ...previous };
    if (link) next[taskId] = link;
    else delete next[taskId];
    return next;
  });
}

/** For 오늘 rows: the label of each task that still waits ("명상하기 완료 후"), by task id. */
export const TaskWaitContext = createContext<ReadonlyMap<string, string>>(new Map());
