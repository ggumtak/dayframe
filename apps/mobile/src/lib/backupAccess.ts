import { canonicalTagName } from '../features/tasks/taskKind.ts';
import { checkedServer, validId } from '../features/backup/serverRows.ts';
import type { BackupServerData } from '../features/backup/format.ts';
import { ApiFailure } from './apiErrors.ts';
import type { Page } from './shared.ts';

// Manual backups must never silently stop at the screen queries' 5,000-row cap. Every next
// offset has to follow the rows just returned, and the file's row limit bounds a runaway server.
export async function backupPages<T>(read: (offset: number, limit: number) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  const limit = 100;
  for (;;) {
    const page = await read(rows.length, limit);
    if (!page || !Array.isArray(page.items)) throw new ApiFailure(502, 'SERVER', 'Invalid backup page');
    const { items, nextOffset } = page;
    if (items.length > limit ||
      (nextOffset !== null && (!items.length || nextOffset !== rows.length + items.length))) {
      throw new ApiFailure(502, 'SERVER', 'Invalid backup page');
    }
    rows.push(...items);
    if (rows.length > 250_000 || (rows.length === 250_000 && nextOffset !== null)) {
      throw new ApiFailure(413, 'TOO_LARGE', 'too-large');
    }
    if (nextOffset === null) return rows;
  }
}

const tables = ['projects', 'sections', 'tags', 'tasks', 'task_tags', 'habits', 'habit_logs', 'focus_sessions'] as const;
export type BackupTable = typeof tables[number];
export type BackupRows = { [K in BackupTable]: BackupServerData[K][number] };

/** The same column contract as the file, even if a caller supplies rows with extra fields.
 * Neither account settings nor the server-managed task completion log is writable here. */
export function prepareInsert<K extends BackupTable>(
  owner: string, table: K, input: BackupRows[K] | readonly BackupRows[K][],
): BackupServerData[K] {
  const rows = Array.isArray(input) ? input : [input];
  if (!tables.includes(table) || !rows.length || rows.length > 50) throw new ApiFailure(400, 'INVALID_INPUT', 'Invalid batch');
  if (!validId(owner) || rows.some(row => row?.user_id !== owner)) throw new ApiFailure(401, 'UNAUTHORIZED', 'Wrong owner');
  const checked = checkedServer({
    profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [], [table]: rows,
  }, owner)[table];
  if (checked.length !== rows.length) throw new ApiFailure(400, 'INVALID_INPUT', 'Invalid row');
  if (table === 'tags') for (const row of checked as BackupRows['tags'][]) row.name = canonicalTagName(row.name);
  return checked;
}
