import { isHiddenTag } from '../tasks/taskKind.ts';
import { isStepKey, maxStepPageLength } from '../../../../../packages/shared/habitSteps.ts';
import { ApiFailure, isUnreachable } from '../../lib/apiErrors.ts';
import type {
  CompleteTaskInput, FocusSession, Habit, HabitLog, HabitLogInput, Project, Section, Tag, Task, TaskCompletion, TaskInput,
  TaskTag, User, UserPatch,
} from '../../lib/shared.ts';
import { parseList, type BucketWish } from '../bucket/list.ts';
import { isNoteKey } from '../../../../../packages/shared/notes.ts';
import { sanitizeDevice, transferableDeviceKey } from './device.ts';
import { checkedServer, object, validId } from './serverRows.ts';

// The backup file and the rules for restoring it, free of React Native so they can be tested with node:test.

export const BACKUP_FORMAT = 'dayframe-backup';
export const BACKUP_VERSION = 2;

export interface BackupServerData {
  profile: User | null;
  projects: Project[];
  sections: Section[];
  tags: Tag[];
  /** Open and completed. An optional kind on each ID carries checks without a real tag yet.
   * Older v2 readers project away this extra metadata. Keep rows individually streamable. */
  tasks: Task[];
  task_tags: TaskTag[];
  task_completions: TaskCompletion[];
  habits: Habit[];
  habit_logs: HabitLog[];
  focus_sessions: FocusSession[];
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: 1 | typeof BACKUP_VERSION;
  exported_at: string;
  app: { version: string; update: string };
  server: BackupServerData;
  device: Record<string, string>;
  owner: string;
  bucket: BucketWish[];
  deletedIds: string[];
  /** Only the data available on the exporting device was included. */
  partial: boolean;
  /** Local decode warning. Never supplied by the file. */
  skippedSteps?: string[];
  /** Local decode warning: some notes in the file are damaged or from a newer version. */
  skippedNotes?: true;
}

export const isDeviceStoreKey = transferableDeviceKey;
type Extras = Pick<BackupFile, 'owner' | 'bucket' | 'deletedIds' | 'partial'>;

export function buildBackup(server: BackupServerData, device: Record<string, string>, app: BackupFile['app'], now: Date,
  extra: Extras = { owner: server.profile?.id ?? server.tasks[0]?.user_id ?? '', bucket: [], deletedIds: [], partial: false },
): BackupFile {
  const { owner, partial } = extra;
  if (!validId(owner)) throw new Error('owner');
  const { wishes, deletedIds } = parseList({ wishes: extra.bucket, deletedIds: extra.deletedIds });
  return {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, exported_at: now.toISOString(),
    app: { version: app.version, update: app.update }, owner, partial, bucket: wishes, deletedIds,
    server: checkedServer(server, owner), device: sanitizeDevice(device),
  };
}

export function backupFileName(now: Date, version: 1 | 2 = 1): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const name = `dayframe-backup-${date}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return version === 2 ? `${name}${pad(now.getSeconds())}-${String(now.getMilliseconds()).padStart(3, '0')}.jsonl` : name + '.json';
}

export type ParseResult = { ok: true; backup: BackupFile } | { ok: false; reason: 'not-json' | 'not-backup' | 'newer-version' };
const invalid = { ok: false, reason: 'not-backup' } as const;

export function parseBackup(text: string): ParseResult {
  try {
    return validateBackup(JSON.parse(text));
  } catch {
    return { ok: false, reason: 'not-json' };
  }
}

export function validateBackup(value: unknown): ParseResult {
  if (!object(value) || value.format !== BACKUP_FORMAT || typeof value.version !== 'number') return invalid;
  if (value.version > BACKUP_VERSION) return { ok: false, reason: 'newer-version' };
  if ((value.version !== 1 && value.version !== 2) || !object(value.server)) return invalid;
  const server = value.server;
  const app = object(value.app) ? value.app : {};
  const legacy = value.version === 1;
  const owner = legacy ? (object(server.profile) ? server.profile.id : '') : value.owner;
  try {
    if (!legacy && (!validId(owner) || typeof value.partial !== 'boolean' || typeof value.exported_at !== 'string'
      || !Number.isFinite(Date.parse(value.exported_at)) || typeof app.version !== 'string' || typeof app.update !== 'string'
      || !object(value.device) || Object.values(value.device).some(raw => typeof raw !== 'string'))) return invalid;
    const device = object(value.device)
      ? Object.fromEntries(Object.entries(value.device).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) : {};
    const skippedSteps = Object.keys(device).filter(key => isStepKey(key) && device[key].length > maxStepPageLength);
    for (const key of skippedSteps) delete device[key];
    const clean = sanitizeDevice(device);
    const skippedNotes = Object.keys(device).some(key => isNoteKey(key) && !Object.hasOwn(clean, key));
    const list = legacy ? { wishes: [], deletedIds: [] } : parseList({ wishes: value.bucket, deletedIds: value.deletedIds });
    // An ownerless legacy file can be inspected by the parser, but never accepted for import.
    let rows: BackupServerData;
    if (legacy && !owner) {
      rows = {
        profile: null, projects: [], sections: [], tags: [], tasks: Array.isArray(server.tasks)
          ? server.tasks.filter(row => object(row) && validId(row.id) && typeof row.title === 'string') : [],
        task_tags: [], task_completions: [], habits: [], habit_logs: [], focus_sessions: [],
      };
    } else {
      if (!validId(owner)) return invalid;
      rows = checkedServer(server as unknown as BackupServerData, owner);
    }
    return { ok: true, backup: {
      format: BACKUP_FORMAT, version: value.version, exported_at: typeof value.exported_at === 'string' ? value.exported_at : '',
      app: { version: String(app.version ?? ''), update: String(app.update ?? '') },
      owner: typeof owner === 'string' ? owner : '', partial: value.partial === true || !!skippedSteps.length || skippedNotes,
      ...(skippedSteps.length ? { skippedSteps } : {}), ...(skippedNotes && { skippedNotes }),
      server: rows, device: clean, bucket: list.wishes, deletedIds: list.deletedIds,
    } };
  } catch {
    return invalid;
  }
}

/** What the server holds now, in the same shape (completions are not compared). */
export type ServerSnapshot = Omit<BackupServerData, 'profile' | 'task_completions'>;

export interface RestorePlan {
  /** Backup ID → server ID, for lists, sections and tags found on the server (by ID, else by name). */
  projectIds: Map<string, string>;
  sectionIds: Map<string, string>;
  tagIds: Map<string, string>;
  /** Rows the server lacks. Missing rows retain their original IDs. */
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

function matchByIdOrName<T extends { id: string; name: string }>(
  backup: T[], server: T[], scope: (row: T, source: boolean) => string = () => '',
): { ids: Map<string, string>; missing: T[] } {
  const ids = new Map<string, string>();
  const missing: T[] = [];
  const byId = new Set(server.map(row => row.id));
  const key = (row: T, source: boolean) => scope(row, source) + ':' + row.name.trim().toLowerCase();
  const names = new Map(server.map(row => [key(row, false), row.id]));
  for (const row of backup) {
    const match = byId.has(row.id) ? row.id : names.get(key(row, true));
    if (match) ids.set(row.id, match);
    else missing.push(row);
  }
  return { ids, missing };
}

/** Linear parent-first traversal, even for a deeply nested file. */
function parentsFirst(tasks: Task[]): Task[] {
  const remaining = new Map(tasks.map(task => [task.id, task]));
  const ordered: Task[] = [];
  for (const row of tasks) {
    const chain: Task[] = [];
    let task = remaining.get(row.id);
    while (task) {
      remaining.delete(task.id);
      chain.push(task);
      task = task.parent_task_id ? remaining.get(task.parent_task_id) : undefined;
    }
    for (let i = chain.length - 1; i >= 0; i--) ordered.push(chain[i]);
  }
  return ordered;
}

/** The rows a backup has that the server does not. Nothing on the server is ever changed or removed. */
export function planRestore(backup: BackupServerData, server: ServerSnapshot): RestorePlan {
  const projects = matchByIdOrName(backup.projects, server.projects);
  const knownProjects = new Set([...backup.projects, ...server.projects].map(row => row.id));
  const sections = matchByIdOrName(
    backup.sections.filter(row => knownProjects.has(row.project_id)), server.sections,
    (row, source) => source ? projects.ids.get(row.project_id) ?? row.project_id : row.project_id,
  );
  const tags = matchByIdOrName(backup.tags, server.tags);

  const serverTaskIds = new Set(server.tasks.map((task) => task.id));
  // A hidden link is an initial value for a new ID only. Never upload it independently:
  // a retry after an interrupted batch must preserve any intervening destination edit.
  const reserved = new Set([...backup.tags, ...server.tags].filter(t => isHiddenTag(t.name)).map(t => t.id));
  const checks = new Set(backup.task_tags.filter(l => reserved.has(l.tag_id)).map(l => l.task_id));
  const tasks = parentsFirst(backup.tasks.filter(task => !serverTaskIds.has(task.id))
    .map(task => checks.has(task.id) ? { ...task, kind: 'check' as const } : task));
  const knownTasks = new Set([...serverTaskIds, ...tasks.map((task) => task.id)]);
  const knownTags = new Set([...backup.tags, ...server.tags].map((tag) => tag.id));
  const linked = new Set(server.task_tags.map((link) => link.task_id + ':' + link.tag_id));
  const taskTags = backup.task_tags.filter((link) => !reserved.has(link.tag_id) && knownTasks.has(link.task_id) && knownTags.has(link.tag_id)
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
