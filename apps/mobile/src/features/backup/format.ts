import { ApiFailure, isUnreachable } from '../../lib/apiErrors.ts';
import type {
  CompleteTaskInput, FocusSession, Habit, HabitLog, HabitLogInput, Project, Section, Tag, Task, TaskCompletion, TaskInput,
  TaskTag, User, UserPatch,
} from '../../lib/shared.ts';
import { retiredRecordKeys } from '../sync/records.ts';

// The backup file and the rules for restoring it, free of React Native so they can be tested with node:test.

export const BACKUP_FORMAT = 'dayframe-backup';
export const BACKUP_VERSION = 1;

export interface BackupServerData {
  profile: User | null;
  projects: Project[];
  sections: Section[];
  tags: Tag[];
  /** Open and completed. */
  tasks: Task[];
  task_tags: TaskTag[];
  task_completions: TaskCompletion[];
  habits: Habit[];
  habit_logs: HabitLog[];
  focus_sessions: FocusSession[];
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exported_at: string;
  app: { version: string; update: string };
  server: BackupServerData;
  /** AsyncStorage rows that live only on this device (preferences, screen choices, local metadata). */
  device: Record<string, string>;
}

// Rows that belong to the session, to this install, or to transient local queues, never to a backup: the sign-in,
// the query cache (which also holds queued writes), the owner check, the widget's snapshot and pending quick-add
// queue, pending undo deletes, active focus pause/rest state, OS permission prompts, diagnostic logs, and routines
// not yet recorded (`ROUTINE_PENDING_KEY`: restored, they would be recorded twice). Retired quest rows are excluded.
const DEVICE_EXCLUDED = new Set([
  'dayframe-query-cache', 'dayframe-account', 'dayframe-widget', 'dayframe-widget-pending-adds',
  'dayframe-error-log', 'dayframe-last-sync', 'dayframe-backup-folder', 'dayframe-routine-pending-v1',
  'dayframe-pending-deletes-v1', 'dayframe-focus-session-mod', 'dayframe-focus-rest-v1',
  'dayframe-notification-permission-asked', ...retiredRecordKeys,
]);

/** AsyncStorage keys a backup carries. */
export function isDeviceStoreKey(key: string): boolean {
  return key.startsWith('dayframe-') && !key.startsWith('dayframe-auth') && !DEVICE_EXCLUDED.has(key);
}

export function buildBackup(server: BackupServerData, device: Record<string, string>, app: BackupFile['app'], now: Date): BackupFile {
  const kept = Object.fromEntries(Object.entries(device).filter(([key]) => isDeviceStoreKey(key)));
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exported_at: now.toISOString(), app, server, device: kept };
}

/** `dayframe-backup-2026-11-28-1530.json`, in local time. */
export function backupFileName(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `dayframe-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

export type ParseResult = { ok: true; backup: BackupFile } | { ok: false; reason: 'not-json' | 'not-backup' | 'newer-version' };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hasId = (row: unknown): boolean => isRecord(row) && typeof row.id === 'string' && row.id.length > 0;

function rows<T>(value: unknown, valid: (row: unknown) => boolean): T[] {
  return Array.isArray(value) ? (value.filter(valid) as T[]) : [];
}

/** Reads a backup file, keeping only well-formed rows. */
export function parseBackup(text: string): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (!isRecord(value) || value.format !== BACKUP_FORMAT || typeof value.version !== 'number' || !isRecord(value.server)) {
    return { ok: false, reason: 'not-backup' };
  }
  if (value.version > BACKUP_VERSION) return { ok: false, reason: 'newer-version' };
  if (value.version !== BACKUP_VERSION) return { ok: false, reason: 'not-backup' };
  const server = value.server;
  const named = (row: unknown) => hasId(row) && typeof (row as { name?: unknown }).name === 'string';
  const device = isRecord(value.device)
    ? Object.fromEntries(Object.entries(value.device).filter(([key, raw]) => isDeviceStoreKey(key) && typeof raw === 'string')) as Record<string, string>
    : {};
  const app = isRecord(value.app) ? value.app : {};
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT, version: BACKUP_VERSION,
      exported_at: typeof value.exported_at === 'string' ? value.exported_at : '',
      app: { version: String(app.version ?? ''), update: String(app.update ?? '') },
      device,
      server: {
        profile: isRecord(server.profile) ? (server.profile as unknown as User) : null,
        projects: rows<Project>(server.projects, named),
        sections: rows<Section>(server.sections, (row) => named(row) && typeof (row as Section).project_id === 'string'),
        tags: rows<Tag>(server.tags, named),
        tasks: rows<Task>(server.tasks, (row) => hasId(row) && typeof (row as Task).title === 'string'),
        task_tags: rows<TaskTag>(server.task_tags, (row) => isRecord(row) && typeof row.task_id === 'string' && typeof row.tag_id === 'string'),
        task_completions: rows<TaskCompletion>(server.task_completions, (row) => isRecord(row) && isRecord(row.task)),
        habits: rows<Habit>(server.habits, named),
        habit_logs: rows<HabitLog>(server.habit_logs, (row) => isRecord(row) && typeof row.habit_id === 'string' && typeof row.log_date === 'string'),
        focus_sessions: rows<FocusSession>(server.focus_sessions, (row) => hasId(row) && typeof (row as FocusSession).started_at === 'string'),
      },
    },
  };
}

/** What the server holds now, in the same shape (completions are not compared). */
export type ServerSnapshot = Omit<BackupServerData, 'profile' | 'task_completions'>;

export interface RestorePlan {
  /** Backup ID → server ID, for lists, sections and tags found on the server (by ID, else by name). */
  projectIds: Map<string, string>;
  sectionIds: Map<string, string>;
  tagIds: Map<string, string>;
  /** Rows the server lacks. Lists, sections and tags get new IDs; everything else keeps its own. */
  projects: Project[];
  sections: Section[];
  tags: Tag[];
  /** Parents before their subtasks. */
  tasks: Task[];
  taskTags: TaskTag[];
  habits: Habit[];
  habitLogs: HabitLog[];
  focusSessions: FocusSession[];
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function matchByIdOrName<T extends { id: string; name: string }>(
  backup: T[], server: T[], sameScope: (backupRow: T, serverRow: T) => boolean = () => true,
): { ids: Map<string, string>; missing: T[] } {
  const ids = new Map<string, string>();
  const missing: T[] = [];
  const byId = new Set(server.map((row) => row.id));
  for (const row of backup) {
    if (byId.has(row.id)) ids.set(row.id, row.id);
    else {
      const twin = server.find((candidate) => sameName(candidate.name, row.name) && sameScope(row, candidate));
      if (twin) ids.set(row.id, twin.id);
      else missing.push(row);
    }
  }
  return { ids, missing };
}

/** Parents first, so every subtask's parent exists by the time it is created. */
function parentsFirst(tasks: Task[]): Task[] {
  const ids = new Set(tasks.map((task) => task.id));
  const placed = new Set<string>();
  const ordered: Task[] = [];
  let remaining = tasks;
  while (remaining.length) {
    const ready = remaining.filter((task) => !task.parent_task_id || !ids.has(task.parent_task_id) || placed.has(task.parent_task_id));
    // A cycle cannot come from the server; place whatever is left rather than loop.
    const batch = ready.length ? ready : remaining;
    for (const task of batch) {
      ordered.push(task);
      placed.add(task.id);
    }
    remaining = remaining.filter((task) => !placed.has(task.id));
  }
  return ordered;
}

/** The rows a backup has that the server does not. Nothing on the server is ever changed or removed. */
export function planRestore(backup: BackupServerData, server: ServerSnapshot): RestorePlan {
  const projects = matchByIdOrName(backup.projects, server.projects);
  const sections = matchByIdOrName(
    backup.sections.filter((section) => backup.projects.some((project) => project.id === section.project_id)
      || server.projects.some((project) => project.id === section.project_id)),
    server.sections,
    (row, candidate) => (projects.ids.get(row.project_id) ?? row.project_id) === candidate.project_id,
  );
  const tags = matchByIdOrName(backup.tags, server.tags);

  const serverTaskIds = new Set(server.tasks.map((task) => task.id));
  const tasks = parentsFirst(backup.tasks.filter((task) => !serverTaskIds.has(task.id)));
  const knownTasks = new Set([...serverTaskIds, ...tasks.map((task) => task.id)]);
  const knownTags = new Set(backup.tags.map((tag) => tag.id));
  const linked = new Set(server.task_tags.map((link) => link.task_id + ':' + link.tag_id));
  const taskTags = backup.task_tags.filter((link) => knownTasks.has(link.task_id) && knownTags.has(link.tag_id)
    && !linked.has(link.task_id + ':' + (tags.ids.get(link.tag_id) ?? link.tag_id)));

  const serverHabitIds = new Set(server.habits.map((habit) => habit.id));
  const habits = backup.habits.filter((habit) => !serverHabitIds.has(habit.id));
  const knownHabits = new Set([...serverHabitIds, ...habits.map((habit) => habit.id)]);
  const logged = new Set(server.habit_logs.map((log) => log.habit_id + ':' + log.log_date));
  const habitLogs = backup.habit_logs.filter((log) => knownHabits.has(log.habit_id) && !logged.has(log.habit_id + ':' + log.log_date));

  const serverFocusIds = new Set(server.focus_sessions.map((session) => session.id));
  // A session still running in the backup is not a record yet; bringing it back would restart a stale timer.
  const focusSessions = backup.focus_sessions.filter((session) => !serverFocusIds.has(session.id) && session.status !== 'running');

  return {
    projectIds: projects.ids, sectionIds: sections.ids, tagIds: tags.ids,
    projects: projects.missing, sections: sections.missing, tags: tags.missing,
    tasks, taskTags, habits, habitLogs, focusSessions,
  };
}

export const planSize = (plan: RestorePlan): number => plan.projects.length + plan.sections.length + plan.tags.length
  + plan.tasks.length + plan.taskTags.length + plan.habits.length + plan.habitLogs.length + plan.focusSessions.length;

/**
 * The create request for a task from the backup, with list and section IDs moved to the server's and links to
 * rows that no longer exist anywhere dropped.
 */
export function taskInputFor(task: Task, plan: Pick<RestorePlan, 'projectIds' | 'sectionIds'>, knownTaskIds: ReadonlySet<string>): TaskInput {
  const parent = task.parent_task_id && knownTaskIds.has(task.parent_task_id) ? task.parent_task_id : null;
  return {
    id: task.id, title: task.title, notes: task.notes, priority: task.priority, position: task.position,
    due_at: task.due_at, all_day: task.all_day, timezone: task.timezone,
    recurrence_rule: task.recurrence_rule, recurrence_mode: task.recurrence_mode ?? 'schedule',
    recurrence_local_time: task.recurrence_local_time, duration_minutes: task.duration_minutes,
    parent_task_id: parent,
    project_id: parent ? null : (task.project_id ? plan.projectIds.get(task.project_id) ?? null : null),
    section_id: parent ? null : (task.section_id ? plan.sectionIds.get(task.section_id) ?? null : null),
  };
}

/** A habit check-in as the API accepts it: completed days need a positive count, others zero. */
export function habitLogInputFor(log: HabitLog): HabitLogInput {
  return log.status === 'completed' ? { status: 'completed', count: Math.max(1, Math.min(100, log.count || 1)) } : { status: log.status, count: 0 };
}

/** Planned length inside what the API accepts (1 minute to 8 hours). */
export const plannedSecondsFor = (session: FocusSession): number => Math.max(60, Math.min(28_800, Math.round(session.planned_seconds || 60)));

/** Errors that must abort a restore rather than silently skipping rows (network loss, 5xx, auth expiry, rate limit). */
export function isAbortingRestoreError(error: unknown): boolean {
  return isUnreachable(error)
    || (error instanceof ApiFailure && (error.status >= 500 || error.status === 401 || error.status === 429));
}

/** Profile fields from a backup that should be restored onto the signed-in account, or null when nothing differs. */
export function profilePatchFor(backupProfile: User | null, currentProfile: User | null): UserPatch | null {
  if (!backupProfile) return null;
  const patch: UserPatch = {};
  if (typeof backupProfile.display_name === 'string' && backupProfile.display_name !== currentProfile?.display_name) {
    patch.display_name = backupProfile.display_name;
  }
  if (typeof backupProfile.timezone === 'string' && backupProfile.timezone.trim() && backupProfile.timezone !== currentProfile?.timezone) {
    patch.timezone = backupProfile.timezone;
  }
  if ((backupProfile.new_task_date === 'today' || backupProfile.new_task_date === 'none')
    && backupProfile.new_task_date !== currentProfile?.new_task_date) {
    patch.new_task_date = backupProfile.new_task_date;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Builds a `completeTask` payload for a restored completed task, omitting `completed_at` if malformed. */
export function completeTaskInputFor(
  completedAt: string | null | undefined,
  expectedUpdatedAt: string,
  requestId: string,
): CompleteTaskInput {
  const validTimestamp = typeof completedAt === 'string' && completedAt.trim().length > 0 && !Number.isNaN(Date.parse(completedAt));
  return {
    request_id: requestId,
    expected_updated_at: expectedUpdatedAt,
    ...(validTimestamp ? { completed_at: completedAt } : {}),
  };
}
