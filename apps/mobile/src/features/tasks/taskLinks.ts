import { createContext } from 'react';

import { createLocalStore } from '@/lib/localStore';

import { parseTaskLinks } from '../../../../../packages/shared/taskLinks';

import { taskDescendantIds, type TaskLink } from './taskChain';
import { habitKey, repositionInTodayOrder } from './todayOrder';
import { todayOrder } from './todayOrderStore';

/**
 * Which task starts after which task or habit ("명상하기 완료 후"). The server has no such field, so the links
 * travel with the account's records, keyed by the id of the task that waits.
 */
export const taskLinks = createLocalStore<Record<string, TaskLink>>({
  key: 'dayframe-task-links-v1', initial: {}, accountScoped: true,
  parse: raw => parseTaskLinks(JSON.parse(raw)),
});

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

export function setTaskLink(taskId: string, link: TaskLink | undefined): void {
  const prevLink = taskLinks.get()[taskId];
  taskLinks.set((previous) => {
    const next = { ...previous };
    if (link) next[taskId] = link;
    else delete next[taskId];
    return next;
  });
  const subtree = taskDescendantIds(taskId, taskLinks.get());
  if (link) {
    const afterKey = link.kind === 'habit' ? habitKey(link.id) : link.id;
    todayOrder.set((order) => {
      const next = repositionInTodayOrder(order, taskId, afterKey, subtree);
      return sameOrder(order, next) ? order : next;
    });
  } else if (prevLink) {
    todayOrder.set((order) => {
      const next = repositionInTodayOrder(order, taskId, null, subtree);
      return sameOrder(order, next) ? order : next;
    });
  }
}

/** Appointments on today's list whose scheduled time has already passed. */
export const TaskElapsedContext = createContext<ReadonlySet<string>>(new Set());
/** For 오늘 rows: the label of each task that still waits ("명상하기 완료 후"), by task id. */
export const TaskWaitContext = createContext<ReadonlyMap<string, string>>(new Map());
