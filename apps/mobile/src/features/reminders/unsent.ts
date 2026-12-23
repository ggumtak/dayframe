import AsyncStorage from '@react-native-async-storage/async-storage';

import { recordStorage } from '@/features/sync/storage';
import { parsePending } from '@/features/tasks/pendingDeletesModel';

// Where data/client.ts keeps the app's lists with the writes the server has not taken (data/persistCache.ts), and
// tasks/pendingDeletes.ts the deletes still behind their undo toast. Read, never written, from here: opening those
// modules would start the whole data layer each time a widget refreshes.
const CACHE_KEY = 'dayframe-query-cache';
const PENDING_DELETES_KEY = 'dayframe-pending-deletes-v1';

/** What was changed on this phone and not sent: the tasks, and the lists whose tasks all go or change. */
export interface UnsentEdits { tasks: Set<string>; projects: Set<string> }

const idOf = (value: unknown): string | undefined => {
  const id = typeof value === 'string' ? value : (value as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : undefined;
};

/** Rejects when it cannot tell, or when a waiting change may touch any task. */
export async function unsentEdits(): Promise<UnsentEdits> {
  const deletes = await recordStorage.getItem(PENDING_DELETES_KEY);
  const edits: UnsentEdits = { tasks: new Set(deletes ? parsePending(deletes) : []), projects: new Set() };
  const row = Number(await AsyncStorage.getItem(CACHE_KEY + '/row')) || 1;
  const raw = await AsyncStorage.getItem(row === 1 ? CACHE_KEY : CACHE_KEY + '/' + row);
  // Almost always nothing waits. A quote inside a text is escaped, so this can only be the empty queue itself.
  if (!raw || raw.includes('"mutations":[]')) return edits;
  const { mutations } = JSON.parse(raw).clientState as { mutations: { mutationKey?: unknown[]; state: { variables?: unknown } }[] };
  for (const { mutationKey: [, kind, action] = [], state: { variables } } of mutations) {
    if (kind === 'project' && action !== 'create') {
      const id = idOf(variables);
      if (id) edits.projects.add(id);
    }
    if (kind !== 'task' || ['reorder', 'tags', 'attach-tag-by-name'].includes(String(action))) continue;
    const id = idOf(variables);
    if (!id) throw new Error('Unsent change to any task');
    edits.tasks.add(id);
    const original = (variables as { copyOf?: unknown }).copyOf;
    if (typeof original === 'string') edits.tasks.add(original);
  }
  return edits;
}
