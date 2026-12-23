import { onlineManager } from '@tanstack/react-query';

import { queryClient, sendPendingWrites } from '@/data/client';
import { keys } from '@/data/keys';
import { api, errorMessage } from '@/lib/api';

import { type LaterUndo, undoDeletes, undoReads } from './laterUndo';
import { laterUndoCopy } from './laterUndoCopy';

const SEND_MS = 10_000, READ_MS = 15_000;

/**
 * Brings what the undo compares up to date: another device may have changed it, and the cache is read again only when a
 * screen opens. Returns why the undo has to wait, or null when it may go on.
 */
export async function refreshForUndo(undo: LaterUndo): Promise<string | null> {
  const unsent = await sendPendingWrites(SEND_MS);
  if (unsent.length || !onlineManager.isOnline()) {
    if (!undoDeletes(undo)) return null;
    return onlineManager.isOnline() ? errorMessage(undefined) : laterUndoCopy.offline;
  }
  const read = (queryKey: readonly unknown[], queryFn: () => Promise<unknown>, meta?: { persist: boolean }) =>
    queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0, ...(meta ? { meta } : {}) });
  const { tasks, habits } = undoReads(undo);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all([
        ...(tasks ? [
          read(keys.tasks, api.openTasks), read(keys.completedTasks, api.completedTasks, { persist: false }), read(keys.taskTags, api.taskTags),
          read(keys.projects, api.projects), read(keys.sections, api.sections), read(keys.tags, api.tags),
        ] : []),
        ...(habits.length ? [read(keys.habits, api.habits)] : []),
        ...habits.map((id) => read(keys.habitLogs(id), () => api.habitLogs(id))),
      ]),
      // Offline in the middle of it, a read waits for the connection. The undo must not run by itself then.
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), READ_MS); }),
    ]);
    return null;
  } catch (error) {
    return errorMessage(error);
  } finally {
    clearTimeout(timer);
  }
}
