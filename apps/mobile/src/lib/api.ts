import type { Resolution, Settlement } from '../../../../packages/shared/meditation';
import { addHistory, readHabitHistory } from '../data/habitHistory';

import { ApiFailure } from './apiErrors';
import { accessToken, refreshedToken } from './auth';
import { backupPages, type BackupRows, type BackupTable, prepareInsert } from './backupAccess';
import { apiBase, env } from './env';
import type {
  ApiError, AppVersion, CompleteTaskInput, FinishFocusInput, FocusInput, FocusSession, Habit, HabitInput, HabitLog,
  HabitLogInput, HabitPatch, HabitStats, McpConnection, NewMcpConnection, Page, Project, ProjectInput, RescheduleResult,
  Section, SectionInput, SectionPatch, Tag, Task, TaskCompletion, TaskInput, TaskPatch, TaskTag, User, UserPatch,
} from './shared';
import { fetchText } from './supabaseFetch';
import { changedRows, refusedRead, tableRows } from './tableRows';
import { tokenOwner } from './tokenOwner';

export {
  ApiFailure, isPermanentFailure, isServerError, isUnreachable, MutationAbortedError, rejectsField, shouldRetryWrite,
  STALLED_WRITE_FAILURES, writeRetryDelay, WriteStallTracker,
} from './apiErrors';

/** A request that has not finished by then is abandoned and counts as unreachable, so a queued write retries. */
export const REQUEST_TIMEOUT_MS = 20_000;

const messages: Record<string, string> = {
  INVALID_INPUT: '입력한 내용을 확인해 주세요.',
  INVALID_SCHEDULE: '날짜나 시간 형식이 올바르지 않습니다.',
  INVALID_REFERENCE: '연결된 목록이나 할 일을 찾을 수 없습니다.',
  NOT_FOUND: '항목을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.',
  CONFLICT: '이미 같은 항목이 있거나 진행 중입니다.',
  STALE_RESOURCE: '다른 곳에서 내용이 변경되었습니다. 화면을 당겨 새로고침한 뒤 다시 시도해 주세요.',
  UNAUTHORIZED: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
  SERVER: '일시적인 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.',
  NETWORK: '연결할 수 없습니다. 네트워크 상태를 확인해 주세요.',
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiFailure) {
    return messages[error.code] ?? (error.status >= 500 ? messages.SERVER : '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  return messages.NETWORK;
}

type Query = Record<string, string | number | undefined>;
interface Options {
  method?: string; body?: object; query?: Query; anonymous?: boolean; timeoutMs?: number;
  /** A table read, by the account's own rules there, instead of a request to the app's endpoint. */
  readTable?: 'tasks_with_kind' | 'task_tags' | 'habit_logs';
  /** A table row changed by the account's own rules there. `prefer` asks for the rows it changed. */
  writeTable?: 'tasks'; prefer?: string;
  owner?: string; insertTable?: BackupTable | 'rpc/create_tasks_with_kind'; retryUnauthorized?: boolean;
}

function parsePayload(text: string): unknown {
  try { return text ? JSON.parse(text) : undefined; }
  catch { return undefined; }
}

function apiFailure(status: number, text: string, insert?: Options['insertTable']): ApiFailure {
  const payload = parsePayload(text);
  if (insert) {
    // A foreign-key rejection and a duplicate can both be HTTP 409. Only 23505 is a duplicate.
    const code = (payload as { code?: string } | null)?.code;
    if (code === '23505') return new ApiFailure(409, 'CONFLICT', 'Already exists');
    if (status === 409) return new ApiFailure(400, 'INVALID_REFERENCE', 'Rejected relation');
    return new ApiFailure(status, 'HTTP_' + status, 'Insert rejected');
  }
  const detail = (payload as ApiError | undefined)?.error;
  return new ApiFailure(status, detail?.code ?? 'HTTP_' + status, detail?.message ?? 'Request failed', detail?.fields);
}

/**
 * One HTTP round trip, body included, abandoned after `REQUEST_TIMEOUT_MS`. A stalled request would otherwise
 * hold up every write queued behind it. The abort surfaces as a plain error, which callers treat as unreachable.
 */
async function send(path: string, options: Options, token: string | null) {
  const search = Object.entries(options.query ?? {})
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(String(value)))
    .join('&');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const table = options.readTable ?? options.writeTable ?? options.insertTable;
    const url = table ? env.supabaseUrl + '/rest/v1/' + table : apiBase + path;
    return await fetchText(url + (search ? '?' + search : ''), {
      method: options.method ?? 'GET',
      headers: {
        apikey: env.supabaseKey,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.prefer ? { Prefer: options.prefer } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    }, fetch, (status, text) => apiFailure(status, text, options.insertTable));
  } finally {
    clearTimeout(timer);
  }
}

async function request<T>(path: string, options: Options = {}): Promise<T> {
  let token = options.anonymous ? null : await accessToken(options.owner);
  if (!options.anonymous && !token) throw new ApiFailure(401, 'UNAUTHORIZED', 'No session');
  let response = await send(path, options, token);
  if (response.status === 401 && !options.anonymous && options.retryUnauthorized !== false) {
    // The token can expire between the local check and the server's; refresh once and retry.
    // The retry must go to the same account: the owner may have signed out and someone else in while this waited.
    token = await refreshedToken(options.owner ?? (token ? tokenOwner(token) : undefined));
    if (token) response = await send(path, options, token);
  }
  if (response.failure) throw response.failure;
  return parsePayload(response.text) as T;
}

/** A manual transfer must never pick up a different account's session between pages or writes. */
export function accountRead<T>(owner: string, path: string, query?: Query): Promise<T> {
  if (!owner) throw new ApiFailure(401, 'UNAUTHORIZED', 'Missing account');
  return request<T>(path, { owner, query });
}

export function settleMeditation(owner: string, body: Settlement) {
  if (!owner) throw new ApiFailure(401, 'UNAUTHORIZED', 'Missing account');
  return request<{ result: Resolution }>('/meditations/settle', { owner, method: 'POST', body });
}

/** PostgREST defaults to a plain INSERT. Never send an upsert preference or an on_conflict query. */
export async function accountInsert<K extends BackupTable>(
  owner: string, table: K, rows: BackupRows[K] | readonly BackupRows[K][],
): Promise<void> {
  const checked = prepareInsert(owner, table, rows);
  if (table === 'tasks' && (checked as Task[]).some(t => t.kind === 'check')) {
    const p_tasks = (checked as Task[]).map(t => ({ ...t, kind: t.kind ?? 'focus' }));
    return request<void>('', { owner, insertTable: 'rpc/create_tasks_with_kind', method: 'POST', body: { p_tasks } });
  }
  return request<void>('', { owner, insertTable: table, method: 'POST', body: checked });
}

/** Follows `nextOffset` until the collection is exhausted. */
async function all<T>(path: string, query: Query = {}): Promise<T[]> {
  const items: T[] = [];
  let offset: number | null = 0;
  while (offset !== null && items.length < 5000) {
    const page: Page<T> = await request<Page<T>>(path, { query: { ...query, limit: 100, offset } });
    items.push(...page.items);
    offset = page.nextOffset;
  }
  return items;
}

/** Follows `nextOffset` up to `maxItems` items (for newest-first endpoints where only recent rows are needed). */
async function firstPages<T>(path: string, query: Query = {}, maxItems = 100): Promise<T[]> {
  const items: T[] = [];
  let offset: number | null = 0;
  while (offset !== null && items.length < maxItems) {
    const limit = Math.min(100, maxItems - items.length);
    const page: Page<T> = await request<Page<T>>(path, { query: { ...query, limit, offset } });
    items.push(...page.items);
    if (page.items.length < limit) break;
    offset = page.nextOffset;
  }
  return items;
}

/**
 * Fetches pages from a newest-first endpoint until an item falls outside the window (`stopBefore` returns true)
 * or `maxItems` is reached, returning only rows matching `keep`.
 */
async function sincePages<T>(
  path: string,
  query: Query,
  keep: (item: T) => boolean,
  stopBefore: (item: T) => boolean,
  maxItems = 400,
): Promise<T[]> {
  const items: T[] = [];
  let offset: number | null = 0;
  let scanned = 0;
  while (offset !== null && scanned < maxItems) {
    const limit = Math.min(100, maxItems - scanned);
    const page: Page<T> = await request<Page<T>>(path, { query: { ...query, limit, offset } });
    let reachedOlder = false;
    for (const item of page.items) {
      if (keep(item)) items.push(item);
      if (stopBefore(item)) reachedOlder = true;
    }
    scanned += page.items.length;
    if (reachedOlder || page.items.length < limit) break;
    offset = page.nextOffset;
  }
  return items;
}

const json = <T>(path: string, method: string, body?: object) => request<T>(path, { method, body: body ?? {} });

/**
 * What creating a task touches, bound to the account that wrote it: every page, conflict read and link stops, 401
 * retries included, once another account is signed in. Used by the app's own task writes and by the widget.
 */
export function accountApi(owner: string) {
  if (!owner) throw new ApiFailure(401, 'UNAUTHORIZED', 'Missing account');
  const pages = <T>(path: string) => backupPages<T>((offset, limit) => accountRead(owner, path, { offset, limit }));
  return {
    projects: () => pages<Project>('/projects'),
    createProject: (input: ProjectInput) => request<Project>('/projects', { owner, method: 'POST', body: input }),
    tags: () => pages<Tag>('/tags'),
    createTag: (name: string) => request<Tag>('/tags', { owner, method: 'POST', body: { name } }),
    task: (id: string) => accountRead<Task>(owner, '/tasks/' + id, { include_kind: 'true' }),
    /** The tasks right beneath these, finished ones too. */
    async subtasks(parents: readonly string[]): Promise<Task[]> {
      const found: Task[] = [];
      for (let i = 0; i < parents.length; i += PARENTS_AT_ONCE) {
        const some = parents.slice(i, i + PARENTS_AT_ONCE);
        found.push(...await wholeTable<Task>('tasks_with_kind', { parent_task_id: 'in.(' + some.join(',') + ')', order: TASK_ORDER },
          async () => (await Promise.all(some.map(id => backupPages<Task>((offset, limit) =>
            accountRead(owner, '/tasks', { include_kind: 'true', parent_task_id: id, offset, limit }))))).flat(), owner));
      }
      return found;
    },
    createTask: (input: TaskInput) => request<Task>('/tasks', { owner, method: 'POST', body: input }),
    createHabit: (input: HabitInput) => request<Habit>('/habits', { owner, method: 'POST', body: input }),
    updateTask: (id: string, patch: TaskPatch) => request<Task>('/tasks/' + id, { owner, method: 'PATCH', body: patch }),
    rescheduleOverdue: () => request<RescheduleResult>('/tasks/reschedule-overdue', { owner, method: 'POST' }),
    /**
     * Saves a note only while the task is still the one written at `at`, or undefined when it changed since. The app's
     * endpoint has no such condition; the table itself has, and every write there moves `updated_at` on.
     */
    async updateNoteAt(id: string, notes: string | null, at: string): Promise<Task | undefined> {
      try {
        const rows = await request<Task[]>('', { owner, writeTable: 'tasks', method: 'PATCH', body: { notes },
          query: { id: 'eq.' + id, updated_at: 'eq.' + at }, prefer: 'return=representation' });
        if (!Array.isArray(rows)) throw new ApiFailure(502, 'SERVER', 'Invalid table answer');
        return rows[0];
      } catch (error) {
        // Some servers say 404 when no row fits. That must never lead to a save without the condition.
        if (error instanceof ApiFailure && error.status === 404) return undefined;
        // An expired session is not about the table: the save waits for a new one and looks again then.
        if (!refusedRead(error) || (error as ApiFailure).status === 401) throw error;
        return request<Task>('/tasks/' + id, { owner, method: 'PATCH', body: { notes } });
      }
    },
    attachTag: (id: string, tag: string) => request<void>('/tasks/' + id + '/tags/' + tag, { owner, method: 'PUT' }),
    detachTag: (id: string, tag: string) => request<void>('/tasks/' + id + '/tags/' + tag, { owner, method: 'DELETE' }),
    focusSessions: () => pages<FocusSession>('/focus-sessions'),
    startFocus: (input: FocusInput) => request<FocusSession>('/focus-sessions', { owner, method: 'POST', body: input }),
    finishFocus: (id: string, input: FinishFocusInput) =>
      request<FocusSession>('/focus-sessions/' + id + '/finish', { owner, method: 'POST', body: input }),
  };
}

let tablesRefused = false;
/** Ten times the rows of an ordinary page may take a slow connection longer. */
const TABLE_TIMEOUT_MS = 60_000;
/**
 * A whole list straight from its table: a thousand rows for each request instead of a hundred, which is what years of
 * records need. The same session and the same rows. Should the server refuse, `old` asks the app's endpoint.
 */
async function wholeTable<T>(table: NonNullable<Options['readTable']>, query: Query, old: () => Promise<T[]>, owner?: string): Promise<T[]> {
  if (tablesRefused) return old();
  try {
    return await tableRows<T>((offset, limit) => request<T[]>('', { owner, readTable: table, timeoutMs: TABLE_TIMEOUT_MS, query: { ...query, limit, offset } }));
  } catch (error) {
    if (!refusedRead(error)) throw error;
    // An expired session is not about the table. The other way asks for a new sign-in where that is due.
    if ((error as ApiFailure).status !== 401) tablesRefused = true;
    return old();
  }
}
const TASK_ORDER = 'position.asc,id.asc';
/** As many ids as an address takes safely. */
const PARENTS_AT_ONCE = 50;

export const api = {
  me: () => request<User>('/me'),
  updateMe: (patch: UserPatch) => json<User>('/me', 'PATCH', patch),

  projects: () => all<Project>('/projects'),
  createProject: (input: ProjectInput) => json<Project>('/projects', 'POST', input),
  updateProject: (id: string, patch: Partial<ProjectInput>) => json<Project>('/projects/' + id, 'PATCH', patch),
  deleteProject: (id: string) => request<void>('/projects/' + id, { method: 'DELETE' }),
  sections: () => all<Section>('/sections'),
  createSection: (input: SectionInput) => json<Section>('/sections', 'POST', input),
  updateSection: (id: string, patch: SectionPatch) => json<Section>('/sections/' + id, 'PATCH', patch),
  deleteSection: (id: string) => request<void>('/sections/' + id, { method: 'DELETE' }),
  tags: () => backupPages<Tag>((offset, limit) => request('/tags', { query: { offset, limit } })),
  createTag: (name: string) => json<Tag>('/tags', 'POST', { name }),
  updateTag: (id: string, name: string) => json<Tag>('/tags/' + id, 'PATCH', { name }),
  deleteTag: (id: string) => request<void>('/tags/' + id, { method: 'DELETE' }),

  openTasks: () => wholeTable<Task>('tasks_with_kind', { completed_at: 'is.null', order: TASK_ORDER }, () => backupPages((offset, limit) =>
    request('/tasks', { query: { include_kind: 'true', state: 'open', offset, limit } }))),
  // Listed by position, not by date: stopping early would leave out any finished task, even today's.
  completedTasks: () => wholeTable<Task>('tasks_with_kind', { completed_at: 'not.is.null', order: TASK_ORDER }, () => backupPages((offset, limit) =>
    request('/tasks', { query: { include_kind: 'true', state: 'completed', offset, limit } }))),
  /** Tasks written at or after `since`, or undefined when there are too many, or no way to ask. */
  async tasksChanged(since: string): Promise<Task[] | undefined> {
    if (tablesRefused) return;
    return changedRows((from, limit) => request<Task[]>('', { readTable: 'tasks_with_kind',
      query: { updated_at: 'gte.' + from, order: 'updated_at.asc,id.asc', limit } }), since);
  },
  completedFrom: (offset: number) => request<Pick<Task, 'id'>[]>('', { readTable: 'tasks_with_kind',
    query: { select: 'id', completed_at: 'not.is.null', order: TASK_ORDER, limit: 2, offset } }),
  completedSubtasks: (parentId: string) => all<Task>('/tasks', { include_kind: 'true', state: 'completed', parent_task_id: parentId }),
  completionsSince: (from: string) => all<TaskCompletion>('/task-completions', { from }),
  task: (id: string) => request<Task>('/tasks/' + id, { query: { include_kind: 'true' } }),
  createTask: (input: TaskInput) => json<Task>('/tasks', 'POST', input),
  updateTask: (id: string, patch: TaskPatch) => json<Task>('/tasks/' + id, 'PATCH', patch),
  deleteTask: (id: string) => request<void>('/tasks/' + id, { method: 'DELETE' }),
  completeTask: (id: string, input: CompleteTaskInput) => json<TaskCompletion>('/tasks/' + id + '/complete', 'POST', input),
  reopenTask: (id: string) => request<Task>('/tasks/' + id + '/reopen', { method: 'POST' }),
  rescheduleOverdue: () => request<RescheduleResult>('/tasks/reschedule-overdue', { method: 'POST' }),
  taskTags: () => wholeTable<TaskTag>('task_tags', { order: 'task_id.asc,tag_id.asc' }, () =>
    backupPages((offset, limit) => request('/task-tags', { query: { offset, limit } }))),
  attachTag: (taskId: string, tagId: string) => request<void>('/tasks/' + taskId + '/tags/' + tagId, { method: 'PUT' }),
  detachTag: (taskId: string, tagId: string) => request<void>('/tasks/' + taskId + '/tags/' + tagId, { method: 'DELETE' }),

  habits: () => all<Habit>('/habits'),
  createHabit: (input: HabitInput) => json<Habit>('/habits', 'POST', input),
  updateHabit: (id: string, patch: HabitPatch) => json<Habit>('/habits/' + id, 'PATCH', patch),
  deleteHabit: (id: string) => request<void>('/habits/' + id, { method: 'DELETE' }),
  habitLogs: async (id: string) => addHistory(id, [], await wholeTable<HabitLog>('habit_logs', { habit_id: 'eq.' + id, order: 'log_date.desc' }, () =>
    readHabitHistory(id, (offset, limit) => request<Page<HabitLog>>('/habits/' + id + '/logs', { query: { offset, limit } })))),
  recentHabitLogs: (id: string, limit = 90) => firstPages<HabitLog>('/habits/' + id + '/logs', {}, limit),
  insertStepLog: (owner: string, id: string, date: string) =>
    request<unknown>('/habits/' + id + '/step-logs/' + date, { owner, retryUnauthorized: false, method: 'PUT' }),
  undoStepLog: (owner: string, id: string, date: string, receipt: { created_at: string; version: string }) =>
    request<unknown>('/habits/' + id + '/step-logs/' + date, { owner, retryUnauthorized: false, method: 'DELETE', query: receipt }),
  setHabitLog: (id: string, date: string, input: HabitLogInput) => json<HabitLog>('/habits/' + id + '/logs/' + date, 'PUT', input),
  deleteHabitLog: (id: string, date: string) => request<void>('/habits/' + id + '/logs/' + date, { method: 'DELETE' }),
  habitStats: (id: string, through?: string) =>
    request<HabitStats>('/habits/' + id + '/stats', through ? { query: { through } } : {}),

  focusSessions: () => all<FocusSession>('/focus-sessions'),
  recentFocusSessions: (sinceIso: string, maxItems = 400) =>
    sincePages<FocusSession>(
      '/focus-sessions',
      {},
      (session) => session.status === 'running' || session.started_at >= sinceIso,
      (session) => session.status !== 'running' && session.started_at < sinceIso,
      maxItems,
    ),
  focusSession: (id: string) => request<FocusSession>('/focus-sessions/' + id),
  startFocus: (input: FocusInput) => json<FocusSession>('/focus-sessions', 'POST', input),
  finishFocus: (id: string, input: FinishFocusInput) => json<FocusSession>('/focus-sessions/' + id + '/finish', 'POST', input),
  deleteFocus: (id: string) => request<void>('/focus-sessions/' + id, { method: 'DELETE' }),

  mcpConnections: () => request<Page<McpConnection>>('/mcp-connections').then((page) => page.items),
  createMcpConnection: (label: string) => json<NewMcpConnection>('/mcp-connections', 'POST', { label }),
  deleteMcpConnection: (id: string) => request<void>('/mcp-connections/' + id, { method: 'DELETE' }),

  appVersion: () => request<AppVersion>('/app/version', { anonymous: true, timeoutMs: 10_000 }),
};
