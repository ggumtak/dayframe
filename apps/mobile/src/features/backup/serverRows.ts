import type { BackupServerData } from './format.ts';

// Only fields in the public data contract can enter a file or the query cache.
// In particular a /me response is never a container for auth or app metadata.
type Check = (value: unknown) => boolean;
type Shape<T> = { [P in keyof T]: Check };
export const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const name = (v: unknown) => str(v) && v.trim() !== '' && !v.includes('\0');
export const validId = (v: unknown): v is string => str(v) && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
  && !Object.hasOwn(Object.prototype, v) && v !== 'prototype';
const optional = (check: Check) => (v: unknown) => v === null || check(v);
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const instant = (v: unknown) => str(v) && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const day = (v: unknown) => str(v) && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v))
  && new Date(v).toISOString().slice(0, 10) === v;
const oneOf = (...values: unknown[]) => (v: unknown) => values.includes(v);

function project<T>(value: T, fields: Shape<NoInfer<T>>): T {
  if (!object(value)) throw new Error('not-backup');
  const result = {} as T;
  for (const key of Object.keys(fields) as (keyof T)[]) {
    if (!fields[key](value[key])) throw new Error('not-backup');
    result[key] = value[key];
  }
  return result;
}

export function checkedServer(data: BackupServerData, owner: string): BackupServerData {
  const zones = new Set<string>();
  const timezone = (v: unknown) => {
    if (!str(v) || !v || v.length > 100) return false;
    if (!zones.has(v)) {
      new Intl.DateTimeFormat('en', { timeZone: v });
      zones.add(v);
    }
    return true;
  };
  const user_id = (v: unknown) => v === owner;
  const identity = { id: validId, user_id, created_at: instant };
  const list = { ...identity, name, position: finite };
  const task = (row: BackupServerData['tasks'][number]) => project<typeof row>(row, {
    ...identity, project_id: optional(validId), section_id: optional(validId), parent_task_id: optional(validId),
    title: name, notes: optional(str), priority: oneOf(1, 2, 3, 4), position: finite, due_at: optional(instant),
    all_day: oneOf(true, false), timezone, recurrence_rule: optional(str), recurrence_mode: oneOf('schedule', 'completion'),
    recurrence_anchor_at: optional(instant), recurrence_local_time: optional(v => str(v) && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)),
    occurrence_at: optional(instant), duration_minutes: optional(finite), completed_at: optional(instant), updated_at: instant,
  });
  const server: BackupServerData = {
    profile: data.profile === null ? null : project(data.profile, {
      id: user_id, display_name: optional(str), timezone, new_task_date: oneOf('today', 'none'), created_at: instant,
    }),
    projects: data.projects.map(row => project(row, list)),
    sections: data.sections.map(row => project(row, { ...list, project_id: validId })),
    tags: data.tags.map(row => project(row, { ...identity, name })),
    tasks: data.tasks.map(row => row.kind === 'check' ? { ...task(row), kind: 'check' } : task(row)),
    task_tags: data.task_tags.map(row => project(row, { user_id, task_id: validId, tag_id: validId })),
    task_completions: data.task_completions.map(row => ({
      ...project<Pick<typeof row, 'completed_at' | 'occurrence_due_at'>>(row, {
        completed_at: instant, occurrence_due_at: optional(instant),
      }), task: task(row.task),
    })),
    habits: data.habits.map(row => project(row, {
      ...identity, name, cadence: oneOf('daily', 'weekly'), target_count: v => Number.isInteger(v) && Number(v) > 0,
      timezone, start_date: day, archived_at: optional(instant),
    })),
    habit_logs: data.habit_logs.map(row => project(row, {
      user_id, habit_id: validId, log_date: day, status: oneOf('completed', 'skipped', 'frozen'),
      count: Number.isInteger, created_at: instant,
    })),
    focus_sessions: data.focus_sessions.map(row => project(row, {
      ...identity, task_id: optional(validId), habit_id: optional(validId), started_at: instant, ended_at: optional(instant),
      planned_seconds: finite, status: oneOf('completed', 'cancelled', 'running'),
    })).filter(row => row.status !== 'running'),
  };
  for (const rows of [server.projects, server.sections, server.tags, server.tasks, server.habits, server.focus_sessions]) {
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('not-backup');
  }
  const parents = new Map(server.tasks.map(row => [row.id, row.parent_task_id]));
  const visited = new Set<string>();
  for (const id of parents.keys()) {
    let cursor: string | null = id;
    const path = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      if (path.has(cursor)) throw new Error('not-backup');
      path.add(cursor);
      cursor = parents.get(cursor) ?? null;
    }
    path.forEach(key => visited.add(key));
  }
  return server;
}
