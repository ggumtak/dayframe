import { isHiddenTag, pendingKind } from '../tasks/taskKind.ts';
import type { QueryClient } from '@tanstack/react-query';

import { inheritHistory, staleHistory } from '../../data/habitHistory.ts';
import { keys } from '../../data/keys.ts';
import type { HabitLog, Task, TaskCompletion } from '../../lib/shared.ts';
import type { BackupServerData } from './format.ts';
import { type CompletionArchive, historyKey, mergeCompletions } from './offlineHistory.ts';

export function emptyData(): BackupServerData {
  return {
    profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [],
  };
}

export const tables = Object.keys(emptyData()).filter((key) => key !== 'profile') as Exclude<keyof BackupServerData, 'profile'>[];

export function assertOwner(owner: string, data: BackupServerData): void {
  const foreign = !owner || (data.profile && data.profile.id !== owner)
    || tables.some((key) => key === 'task_completions'
      ? data.task_completions.some((row) => row.task.user_id !== owner)
      : data[key].some((row) => row.user_id !== owner));
  if (foreign) throw new Error('owner');
}

function unique<T>(rows: T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const id = key(row);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const id = (row: { id: string }) => row.id;
const logKey = (row: HabitLog) => row.habit_id + ':' + row.log_date;
const linkKey = (row: { task_id: string; tag_id: string }) => row.task_id + ':' + row.tag_id;

// Match list/section/tag uniqueness in the database and keep links when two IDs share a name.
function named<T extends { id: string; name: string }>(current: T[], incoming: T[], scope = (_: T) => '') {
  const name = (row: T) => scope(row) + ':' + row.name.trim().toLowerCase();
  const byName = new Map(current.map((row) => [name(row), row.id]));
  const seen = new Set(current.map(id));
  const aliases = new Map<string, string>();
  const rows = [...current];
  for (const row of incoming) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const match = byName.get(name(row));
    if (match) aliases.set(row.id, match);
    else {
      rows.push(row);
      byName.set(name(row), row.id);
    }
  }
  return { rows, aliases };
}

export function mergeSnapshots(current: BackupServerData, incoming: BackupServerData): BackupServerData {
  const projects = named(current.projects, incoming.projects);
  const sections = named(current.sections, incoming.sections.map(row => projects.aliases.has(row.project_id)
    ? { ...row, project_id: projects.aliases.get(row.project_id)! } : row), row => row.project_id);
  const tags = named(current.tags, incoming.tags);
  const tasks = projects.aliases.size || sections.aliases.size ? incoming.tasks.map(row => ({
    ...row, project_id: projects.aliases.get(row.project_id ?? '') ?? row.project_id,
    section_id: sections.aliases.get(row.section_id ?? '') ?? row.section_id,
  })) : incoming.tasks;
  const existing = new Set(current.tasks.map(id));
  const hidden = new Set([...current.tags, ...incoming.tags].filter(t => isHiddenTag(t.name)).map(id));
  const allowed = incoming.task_tags.filter(l => !hidden.has(l.tag_id) || !existing.has(l.task_id));
  const links = tags.aliases.size ? allowed.map(row => ({
    ...row, tag_id: tags.aliases.get(row.tag_id) ?? row.tag_id,
  })) : allowed;
  return {
    profile: current.profile ?? incoming.profile,
    projects: projects.rows, sections: sections.rows, tags: tags.rows,
    tasks: unique([...current.tasks, ...tasks], id),
    task_tags: unique([...current.task_tags, ...links], linkKey),
    task_completions: mergeCompletions(current.task_completions, incoming.task_completions),
    habits: unique([...current.habits, ...incoming.habits], id),
    habit_logs: unique([...current.habit_logs, ...incoming.habit_logs], logKey),
    focus_sessions: unique([...current.focus_sessions, ...incoming.focus_sessions.filter((row) => row.status !== 'running')], id),
  };
}

export const countRows = (data: BackupServerData) => tables.reduce((n, key) => n + data[key].length, 0);

/** The authenticated cache may contain optimistic rows with a blank user_id. Never infer ownership of file rows. */
export function cachedData(client: QueryClient, owner: string, purpose: 'backup' | 'restore' = 'backup'): BackupServerData {
  const normalize = <T extends { user_id: string }>(row: T) => row.user_id === '' ? { ...row, user_id: owner } : row;
  const queries = <T>(key: readonly string[]) => client.getQueriesData<T[]>({ queryKey: key }).flatMap(([, rows]) => rows ?? []);
  const done = queries<TaskCompletion>(keys.done).map((row) => ({ ...row, task: normalize(row.task) }));
  const tasks = [
    ...(client.getQueryData<Task[]>(keys.tasks) ?? []),
    ...queries<Task>(keys.completedTasks),
    ...done.filter((row) => row.task.completed_at).map((row) => row.task),
  ];
  const data: BackupServerData = {
    profile: client.getQueryData(keys.me) ?? null,
    projects: client.getQueryData(keys.projects) ?? [],
    sections: client.getQueryData(keys.sections) ?? [],
    tags: client.getQueryData(keys.tags) ?? [],
    tasks: unique(tasks.map(normalize), id),
    task_tags: (client.getQueryData<BackupServerData['task_tags']>(keys.taskTags) ?? []).map(normalize),
    task_completions: mergeCompletions(done, client.getQueryData<CompletionArchive>(historyKey)?.rows ?? []),
    habits: (client.getQueryData<BackupServerData['habits']>(keys.habits) ?? []).map(normalize),
    habit_logs: unique(queries<HabitLog>(['habit-logs']).map(normalize), logKey),
    focus_sessions: (client.getQueryData<BackupServerData['focus_sessions']>(keys.focus) ?? [])
      .filter((row) => row.status !== 'running').map(normalize),
  };
  if (purpose === 'backup') assertPendingTasksIncluded(client, data);
  applyKindMetadata(client, owner, data);
  assertOwner(owner, data);
  return data;
}

function assertPendingTasksIncluded(client: QueryClient, data: BackupServerData) {
  // The outbox is stored separately and survives eviction of the entire open query.
  // A backup contains no outbox, so a missing draft (or a still unresolved list) cannot round-trip.
  const present = new Set(data.tasks.map(id));
  for (const mutation of client.getMutationCache().findAll({ mutationKey: ['write', 'task', 'create'], status: 'pending' })) {
    const draft = mutation.state.variables as { id: string; projectName?: string; input?: { project_id?: string } };
    if (!present.has(draft.id) || (draft.projectName && !draft.input?.project_id)) throw new Error('pending-task');
  }
}

/** Apply pending changes last, including when an online export also has a server row. */
export function applyKindMetadata(client: QueryClient, owner: string, data: BackupServerData) {
  // Joined reads and queued writes can precede the first tags refresh. Store check
  // metadata on the actual task ID, never a made-up FK. Latest queued choice wins.
  const hidden = new Set(data.tags.filter(t => isHiddenTag(t.name)).map(id));
  const tagId = hidden.values().next().value;
  const changes = new Map<string, boolean>();
  for (const task of data.tasks) if (task.kind) changes.set(task.id, task.kind === 'check');
  for (const mutation of client.getMutationCache().findAll({ mutationKey: ['write', 'task'], status: 'pending' })) {
    const change = pendingKind(mutation.options.mutationKey?.[2], mutation.state.variables);
    if (change && (!change.initial || !changes.has(change.taskId))) changes.set(change.taskId, change.kind === 'check');
  }
  if (changes.size) {
    data.task_tags = data.task_tags.filter(link => !hidden.has(link.tag_id) || !changes.has(link.task_id));
    data.tasks = data.tasks.map(task => {
      if (!changes.has(task.id)) return task;
      const { kind: _kind, ...row } = task;
      if (!changes.get(task.id)) return row;
      if (!tagId) return { ...row, kind: 'check' };
      data.task_tags.push({ user_id: owner, task_id: task.id, tag_id: tagId });
      return row;
    });
  }
}

/** Compute additions only. Keep the first row on collision, including conflicts between completed and open tasks. */
export function additions(current: BackupServerData, incoming: BackupServerData): BackupServerData {
  const merged = mergeSnapshots(current, incoming);
  const out = emptyData();
  if (!current.profile) out.profile = merged.profile;
  for (const key of tables) {
    if (key === 'task_completions') continue;
    Object.assign(out, { [key]: merged[key].slice(current[key].length) });
  }
  // A tag already present on this device may not be part of the staged delta.
  const hidden = new Set(merged.tags.filter(t => isHiddenTag(t.name)).map(id));
  const checks = new Set(out.task_tags.filter(l => hidden.has(l.tag_id)).map(l => l.task_id));
  out.tasks = out.tasks.map(task => checks.has(task.id) ? { ...task, kind: 'check' } : task);
  const existing = new Set(current.task_completions);
  out.task_completions = merged.task_completions.filter((row) => !existing.has(row));
  return out;
}

/**
 * While waiting for manual upload, successful network reads replace the cache. Reappend only the missing
 * rows for the refreshed query. Never issue requests or intercept manual (optimistic) cache edits.
 */
export function showTransfer(
  client: QueryClient, owner: string, data: BackupServerData, claimed: () => string | null, loadOlder?: () => Promise<void>,
) {
  assertOwner(owner, data);
  client.setQueryDefaults(keys.completedTasks, { meta: { persist: false } });
  if (data.task_completions.length) {
    client.setQueryDefaults(historyKey, { gcTime: Infinity, meta: { persist: false } });
    client.setQueryData<CompletionArchive>(historyKey, { rows: data.task_completions, loadOlder });
    // The logbook waits for the completed-task query, even for a file containing only repeat occurrences.
    if (!client.getQueryData(keys.completedTasks)) client.setQueryData(keys.completedTasks, [], { updatedAt: 1 });
  }
  if (countRows(data) === data.task_completions.length) return;
  const handlers = new Map<string, () => void>();
  function bind<T>(key: readonly unknown[], rows: T[], identity: (row: T) => string, order?: (a: T, b: T) => number) {
    if (!rows.length) return;
    const apply = () => {
      const previous = client.getQueryData<T[]>(key) ?? [];
      const seen = new Set(previous.map(identity));
      const missing = rows.filter(row => !seen.has(identity(row)));
      if (!missing.length) return;
      const next = [...previous, ...missing];
      const stored = client.setQueryData<T[]>(key, order ? next.sort(order) : next, { updatedAt: client.getQueryState(key)?.dataUpdatedAt || 1 });
      if (key[0] === 'habit-logs' && stored) {
        // An import can fill holes, but cannot prove that other dates were empty on the server.
        inheritHistory(previous, stored);
        staleHistory(stored);
      }
    };
    apply();
    handlers.set(JSON.stringify(key), apply);
  }

  // The account profile stays authoritative. Installing a profile can trigger a timezone write.
  bind(keys.projects, data.projects, id);
  bind(keys.sections, data.sections, id);
  bind(keys.tags, data.tags, id);
  // Use row metadata for staged checks. A subsequent server refresh may replace
  // our placeholder with an existing focus task, even before manual upload.
  const hidden = new Set((client.getQueryData<BackupServerData['tags']>(keys.tags) ?? []).filter(t => isHiddenTag(t.name)).map(id));
  const checks = new Set(data.task_tags.filter(l => hidden.has(l.tag_id)).map(l => l.task_id));
  bind(keys.taskTags, data.task_tags.filter(l => !hidden.has(l.tag_id)), linkKey);
  bind(keys.habits, data.habits, id);
  const groups = new Map<string, HabitLog[]>();
  for (const log of data.habit_logs) {
    const group = groups.get(log.habit_id) ?? [];
    group.push(log);
    groups.set(log.habit_id, group);
  }
  for (const [id, logs] of groups) bind(keys.habitLogs(id), logs, logKey, (a, b) => b.log_date.localeCompare(a.log_date));
  bind(keys.focus, data.focus_sessions, id, (a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));

  if (data.tasks.length) {
    // A server row can have moved to the opposite list. Only remove our own unedited placeholder in that case.
    const staged = data.tasks.map(task => ({ ...task, kind: task.kind ?? (checks.has(task.id) ? 'check' as const : 'focus' as const) }));
    const inserted = new WeakSet<Task>();
    const showTasks = () => {
      const open = client.getQueryData<Task[]>(keys.tasks) ?? [];
      const completed = client.getQueryData<Task[]>(keys.completedTasks) ?? [];
      const existing = new Set([...open, ...completed].filter(task => !inserted.has(task)).map(id));
      const missing = staged.filter(task => !existing.has(task.id));
      function show(key: readonly string[], before: Task[], done: boolean) {
        const kept = before.filter(task => !inserted.has(task));
        const added = missing.filter(task => !!task.completed_at === done);
        if (!added.length && kept.length === before.length && client.getQueryData(key)) return;
        const next = [...kept, ...added];
        if (done) next.sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!));
        const result = client.setQueryData<Task[]>(key, next, { updatedAt: client.getQueryState(key)?.dataUpdatedAt || 1 });
        for (const task of result ?? []) if (!existing.has(task.id)) inserted.add(task);
      }
      show(keys.tasks, open, false);
      show(keys.completedTasks, completed, true);
    };
    showTasks();
    handlers.set(JSON.stringify(keys.tasks), showTasks);
    handlers.set(JSON.stringify(keys.completedTasks), showTasks);
  }
  const detach = client.getQueryCache().subscribe(event => {
    if (claimed() !== owner) {
      detach();
      return;
    }
    if (event.type === 'updated' && event.action.type === 'success' && !event.action.manual) {
      handlers.get(event.query.queryHash)?.();
    }
  });
  return detach;
}
