import { useCallback, useSyncExternalStore } from 'react';

import { taskAppsKey } from '@/features/sync/records';
import { createLocalStore } from '@/lib/localStore';

import { copyTaskPomos, forgetTaskPomos } from '@/features/tasks/taskPomo';

import { copyLinks, dropLinks, type LinkedApp, parseTaskApps, type TaskApps } from './model';

/**
 * The app each task opens. The server has no such field, so it travels with the account's records, by task id. The
 * package name is left out of backup files (backup/device.ts does not list this key).
 */
export const taskApps = createLocalStore<TaskApps>({
  key: taskAppsKey, initial: {}, accountScoped: true, parse: parseTaskApps,
  mergeOnHydrate: (stored, current) => ({ ...stored, ...current }),
});

export function setTaskApp(taskId: string, link: LinkedApp | undefined): void {
  if (link) taskApps.set(links => ({ ...links, [taskId]: { app: link.app, ...(link.appLabel ? { appLabel: link.appLabel } : {}) } }));
  else taskApps.set(links => dropLinks(links, [taskId]));
}

/** These two wait for the saved record, so a copy or a delete finished right after a cold start works on all of it. */
const whenRead = (edit: (links: TaskApps) => TaskApps) => void taskApps.getWhenReady().then(() => taskApps.set(edit), () => {});

/** Copies keep the link, and the 뽀모도로, of the task they came from (`[from, to]`). */
export const copyTaskApps = (from: Iterable<readonly [from: string, to: string]>) => {
  const pairs = [...from];
  whenRead(links => copyLinks(links, pairs));
  copyTaskPomos(pairs);
};

export const forgetTaskApps = (gone: Iterable<string>) => {
  const ids = [...gone];
  whenRead(links => dropLinks(links, ids));
  forgetTaskPomos(ids);
};

/** One task's link. A row that uses it renders again only when its own link changes. */
export function useTaskApp(taskId: string): LinkedApp | undefined {
  const read = useCallback(() => taskApps.get()[taskId], [taskId]);
  return useSyncExternalStore(taskApps.subscribe, read, read);
}
