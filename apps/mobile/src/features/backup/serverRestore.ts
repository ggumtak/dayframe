import { ApiFailure } from '../../lib/apiErrors.ts';
import type { BackupApi, BackupRows } from '../../lib/backupApi.ts';
import { type BackupServerData, planRestore } from './format.ts';
import { assertOwner } from './offlineData.ts';

/**
 * No updates, deletes, or temporary running timers. Every request inserts final rows,
 * with the original IDs. After a lost response the next snapshot therefore skips them.
 * A conflict between snapshot and insert never falls back to a destructive write.
 */
export async function insertMissing(
  owner: string, incoming: BackupServerData, current: BackupServerData, api: Pick<BackupApi, 'insert'>, guard: () => void,
) {
  assertOwner(owner, incoming);
  assertOwner(owner, current);
  const plan = planRestore(incoming, current);
  let added = 0;
  let failed = 0;
  async function batch<K extends keyof BackupRows>(table: K, rows: BackupRows[K][]): Promise<void> {
    guard();
    try {
      await api.insert(table, rows);
      added += rows.length;
    } catch (error) {
      if (!(error instanceof ApiFailure) || ![400, 409].includes(error.status)) throw error;
      // PostgREST rejects the entire batch. Keep independent rows, and let the user
      // retry the remainder from a fresh snapshot (including a racing name match).
      if (rows.length === 1) {
        failed++;
        return;
      }
      const mid = rows.length >> 1;
      await batch(table, rows.slice(0, mid));
      await batch(table, rows.slice(mid));
    }
  }
  async function add<K extends keyof BackupRows>(table: K, rows: BackupRows[K][]) {
    for (let start = 0; start < rows.length; start += 50) await batch(table, rows.slice(start, start + 50));
  }

  // A link to something that is neither on the server nor in the file can never be sent. The row goes without it.
  const known = (map: Map<string, string>, rows: { id: string }[]) => {
    const ids = new Set(rows.map(row => row.id));
    return (id: string | null) => !id ? null : map.get(id) ?? (ids.has(id) ? id : null);
  };
  const same = new Map<string, string>();
  const project = known(plan.projectIds, [...current.projects, ...plan.projects]);
  // A section counts only inside its own list, as the database demands.
  const home = new Map([...plan.sections.map(row => [row.id, project(row.project_id)] as const),
    ...current.sections.map(row => [row.id, row.project_id] as const)]);
  const section = (id: string | null, list: string | null) => {
    const found = id && (plan.sectionIds.get(id) ?? id);
    return found && list && home.get(found) === list ? found : null;
  };
  const task = known(same, [...current.tasks, ...incoming.tasks]), habit = known(same, [...current.habits, ...incoming.habits]);
  await add('projects', plan.projects);
  await add('sections', plan.sections.map(row => ({
    ...row, project_id: plan.projectIds.get(row.project_id) ?? row.project_id,
  })));
  await add('tags', plan.tags);
  await add('tasks', plan.tasks.map(row => {
    const parent_task_id = task(row.parent_task_id);
    const project_id = parent_task_id ? null : project(row.project_id);
    return { ...row, parent_task_id, project_id, section_id: section(row.section_id, project_id) };
  }));
  await add('task_tags', plan.taskTags.map(row => ({ ...row, tag_id: plan.tagIds.get(row.tag_id) ?? row.tag_id })));
  await add('habits', plan.habits);
  await add('habit_logs', plan.habitLogs);
  await add('focus_sessions', plan.focusSessions.map(row => ({ ...row, task_id: task(row.task_id), habit_id: habit(row.habit_id) })));
  guard();
  return { added, failed };
}
