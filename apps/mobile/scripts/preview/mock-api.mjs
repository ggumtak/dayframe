// In-memory stand-in for the Dayframe REST API (supabase/functions/api/routes.ts) and the bits of
// Supabase Auth the app calls. `handle(method, url, body)` returns { status, json } or null when the
// route is unknown; run.mjs turns that into a 404 and logs it.
import { randomUUID } from 'node:crypto';

import { Temporal } from '@js-temporal/polyfill';

import { CHECK_ONLY_TAG, isHiddenTag } from '../../../../packages/shared/taskKind.ts';
import { createFixtures, fakeSession, TIME_ZONE, USER_ID } from './fixtures.mjs';

const API_PREFIX = '/functions/v1/api/v1';
const AUTH_PREFIX = '/auth/v1';

export const isApiPath = (pathname) => pathname.includes(API_PREFIX + '/') || pathname.endsWith(API_PREFIX);
export const isTablePath = (pathname) => /^\/rest\/v1\/(tasks_with_kind|tasks|task_tags|habit_logs)$/.test(pathname);
export const isAuthPath = (pathname) => pathname.includes(AUTH_PREFIX + '/');

const ok = (json, status = 200) => ({ status, json });
const noContent = () => ({ status: 204, json: undefined });
const problem = (status, code, message) => ({ status, json: { error: { code, message } } });
const notFoundItem = () => problem(404, 'NOT_FOUND', 'Not found');

function page(items, params) {
  const limit = Math.min(Math.max(Number(params.get('limit') ?? 50) || 50, 1), 100);
  const offset = Math.max(Number(params.get('offset') ?? 0) || 0, 0);
  const slice = items.slice(offset, offset + limit);
  return { items: slice, nextOffset: offset + limit < items.length ? offset + limit : null };
}

const byPosition = (a, b) => a.position - b.position || (a.id < b.id ? -1 : 1);
let ahead = 0; // how far the shot's own clock is from the machine's
const nowIso = () => new Date(Date.now() + ahead).toISOString();

/** Rough next occurrence for a repeating task: enough for a tap to look right, not a reimplementation of schedule.ts. */
/** The next occurrence after the one it has and, as on the server, after `done`. */
function advance(task, done) {
  if (!task.due_at) return null;
  const due = Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone || TIME_ZONE);
  const rule = task.recurrence_rule ?? '';
  const interval = Number(/INTERVAL=(\d+)/.exec(rule)?.[1] ?? 1);
  let next;
  if (rule.includes('FREQ=DAILY')) next = due.add({ days: interval });
  else if (rule.includes('FREQ=MONTHLY')) next = rule.includes('BYMONTHDAY=-1')
    ? due.add({ months: interval }).with({ day: 31 }, { overflow: 'constrain' }) : due.add({ months: interval });
  else if (rule.includes('FREQ=YEARLY')) next = due.add({ years: interval });
  else {
    const days = /BYDAY=([A-Z,]+)/.exec(rule)?.[1]?.split(',') ?? [];
    const names = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
    next = due.add({ days: 1 });
    if (days.length) while (!days.includes(names[next.dayOfWeek - 1])) next = next.add({ days: 1 });
    else next = due.add({ weeks: interval });
  }
  const due_at = next.toInstant().toString();
  return Date.parse(due_at) <= Date.parse(done) ? advance({ ...task, due_at }, done) : due_at;
}

function habitStats(habit, logs, today) {
  const done = new Map();
  const neutral = new Set();
  const periodOf = (date) => (habit.cadence === 'weekly' ? date.subtract({ days: date.dayOfWeek - 1 }).toString() : date.toString());
  for (const log of logs) {
    const key = periodOf(Temporal.PlainDate.from(log.log_date));
    if (log.status === 'completed') done.set(key, (done.get(key) ?? 0) + (habit.cadence === 'weekly' ? 1 : log.count));
    else neutral.add(key);
  }
  const step = habit.cadence === 'weekly' ? { weeks: 1 } : { days: 1 };
  const start = Temporal.PlainDate.from(habit.start_date);
  const periods = [];
  for (let d = Temporal.PlainDate.from(periodOf(today)); Temporal.PlainDate.compare(d, Temporal.PlainDate.from(periodOf(start))) >= 0; d = d.subtract(step)) {
    periods.push(d.toString());
  }
  const met = (key) => (done.get(key) ?? 0) >= habit.target_count;
  // The current period does not break a streak until it is over.
  let current = 0;
  for (const [i, key] of periods.entries()) {
    if (met(key)) current += 1;
    else if (neutral.has(key) || i === 0) continue;
    else break;
  }
  let longest = 0;
  let run = 0;
  for (const key of [...periods].reverse()) {
    if (met(key)) longest = Math.max(longest, (run += 1));
    else if (!neutral.has(key)) run = 0;
  }
  const evaluated = periods.slice(1).filter((key) => !neutral.has(key)).length + (met(periods[0]) ? 1 : 0);
  const completed = periods.filter(met).length;
  return {
    as_of: today.toString(), current_streak: current, longest_streak: longest, completed_periods: completed,
    evaluated_periods: evaluated, completion_rate: evaluated ? completed / evaluated : null,
    current_period_count: done.get(periods[0]) ?? 0,
  };
}

export function createMockApi() {
  let db = createFixtures();
  let userMetadata = {};
  /** `now` (epoch ms): the moment the shot starts at, or the machine's own time. */
  const reset = (now = Date.now()) => {
    ahead = now - Date.now();
    db = createFixtures(Temporal.Instant.fromEpochMilliseconds(now));
    userMetadata = {};
  };
  const today = () => Temporal.Instant.from(nowIso()).toZonedDateTimeISO(TIME_ZONE).toPlainDate();
  const owned = (extra) => ({ id: randomUUID(), user_id: USER_ID, created_at: nowIso(), ...extra });

  const collections = {
    projects: () => db.projects, sections: () => db.sections, tags: () => db.tags, habits: () => db.habits,
  };

  function handleAuth(method, path, body) {
    const session = fakeSession();
    if (path === '/user' && method === 'PUT') Object.assign(userMetadata, body?.data);
    session.user.user_metadata = { ...userMetadata };
    if (path.startsWith('/token')) return ok(session);
    if (path.startsWith('/user')) return ok(session.user);
    if (path.startsWith('/logout')) return noContent();
    if (path.startsWith('/settings')) return ok({ external: { email: true }, disable_signup: false, mailer_autoconfirm: true });
    return ok({});
  }

  function handleApi(method, parts, params, body) {
    const [resource, key, suffix, extra] = parts;

    if (resource === 'me' && parts.length === 1) {
      if (method === 'GET') return ok(db.me);
      if (method === 'PATCH') return ok(Object.assign(db.me, body));
    }
    if (resource === 'app' && key === 'version') return ok(db.appVersion);
    if (resource === 'mcp-connections') {
      if (parts.length === 1 && method === 'GET') return ok({ items: db.mcpConnections, nextOffset: null });
      if (parts.length === 1 && method === 'POST') {
        const row = { id: randomUUID(), label: body?.label ?? 'AI 연결', created_at: nowIso(), last_used_at: null };
        db.mcpConnections.unshift(row);
        return ok({ ...row, url: 'https://preview.invalid/mcp/' + row.id }, 201);
      }
      if (parts.length === 2 && method === 'DELETE') {
        db.mcpConnections = db.mcpConnections.filter((c) => c.id !== key);
        return noContent();
      }
    }
    if (resource === 'task-tags' && parts.length === 1) {
      const tag = params.get('tag_id');
      return ok(page(db.taskTags.filter((t) => !tag || t.tag_id === tag), params));
    }
    if (resource === 'task-completions' && parts.length === 1) {
      const from = params.get('from');
      const items = db.completions
        .filter((c) => !from || Temporal.Instant.compare(Temporal.Instant.from(c.completed_at), Temporal.Instant.from(from)) >= 0)
        .sort((a, b) => (a.completed_at < b.completed_at ? 1 : -1));
      return ok(page(items, params));
    }

    if (resource === 'tasks') return handleTasks(method, parts, params, body);
    if (resource === 'habits') {
      if (suffix === 'step-logs') {
        const existing = db.habitLogs.find(l => l.habit_id === key && l.log_date === extra);
        if (method === 'PUT') {
          if (existing) return ok({ inserted: false, receipt: null });
          const created_at = nowIso();
          db.habitLogs.push({ user_id: USER_ID, habit_id: key, log_date: extra, status: 'completed', count: 1, created_at });
          return ok({ inserted: true, receipt: { created_at, version: '1' } });
        }
        if (method === 'DELETE') {
          const deleted = !!existing && existing.created_at === params.get('created_at') && params.get('version') === '1'
            && existing.status === 'completed' && existing.count === 1;
          if (deleted) db.habitLogs = db.habitLogs.filter(l => l !== existing);
          return ok({ deleted });
        }
      }
      if (suffix === 'logs') {
        if (parts.length === 3 && method === 'GET') {
          return ok(page(db.habitLogs.filter((l) => l.habit_id === key).sort((a, b) => (a.log_date < b.log_date ? 1 : -1)), params));
        }
        if (parts.length === 4 && method === 'PUT') {
          db.habitLogs = db.habitLogs.filter((l) => !(l.habit_id === key && l.log_date === extra));
          const log = { user_id: USER_ID, habit_id: key, log_date: extra, status: body?.status ?? 'completed',
            count: body?.count ?? (body?.status === 'completed' ? 1 : 0), created_at: nowIso() };
          db.habitLogs.push(log);
          return ok(log);
        }
        if (parts.length === 4 && method === 'DELETE') {
          db.habitLogs = db.habitLogs.filter((l) => !(l.habit_id === key && l.log_date === extra));
          return noContent();
        }
      }
      if (suffix === 'stats' && parts.length === 3) {
        const habit = db.habits.find((h) => h.id === key);
        if (!habit) return notFoundItem();
        return ok(habitStats(habit, db.habitLogs.filter((l) => l.habit_id === key), today()));
      }
      if (parts.length === 1 && method === 'POST') {
        const habit = owned({ name: body?.name ?? '새 습관', cadence: body?.cadence ?? 'daily', target_count: body?.target_count ?? 1,
          timezone: body?.timezone ?? TIME_ZONE, start_date: body?.start_date ?? today().toString(), archived_at: null,
          ...(body?.id ? { id: body.id } : {}) });
        db.habits.unshift(habit);
        return ok(habit, 201);
      }
      if (parts.length === 2 && method === 'PATCH') {
        const habit = db.habits.find((h) => h.id === key);
        if (!habit) return notFoundItem();
        if (body?.name) habit.name = body.name;
        if (body?.archive !== undefined) habit.archived_at = body.archive ? nowIso() : null;
        return ok(habit);
      }
    }
    if (resource === 'focus-sessions') {
      if (parts.length === 1 && method === 'GET') return ok(page(db.focusSessions, params));
      if (parts.length === 1 && method === 'POST') {
        const session = owned({ task_id: body?.task_id ?? null, habit_id: body?.habit_id ?? null, started_at: body?.started_at ?? nowIso(),
          ended_at: null, planned_seconds: body?.planned_seconds ?? 1500, status: 'running', ...(body?.id ? { id: body.id } : {}) });
        db.focusSessions.unshift(session);
        return ok(session, 201);
      }
      if (suffix === 'finish' && method === 'POST') {
        const session = db.focusSessions.find((s) => s.id === key);
        if (!session) return notFoundItem();
        Object.assign(session, { status: body?.status ?? 'completed', ended_at: body?.ended_at ?? nowIso() });
        return ok(session);
      }
      if (parts.length === 2 && method === 'GET') {
        const session = db.focusSessions.find((s) => s.id === key);
        return session ? ok(session) : notFoundItem();
      }
      if (parts.length === 2 && method === 'DELETE') {
        db.focusSessions = db.focusSessions.filter((s) => s.id !== key);
        return noContent();
      }
    }
    if (collections[resource]) {
      const list = collections[resource]();
      const sameNorm = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
      if (parts.length === 1 && method === 'GET') {
        const project = params.get('project_id');
        const items = list.filter((row) => !project || row.project_id === project);
        return ok(page(resource === 'tags' ? [...items].sort((a, b) => a.name.localeCompare(b.name)) : resource === 'habits' ? items : [...items].sort(byPosition), params));
      }
      if (parts.length === 1 && method === 'POST') {
        const cleanName = typeof body?.name === 'string' ? body.name.trim() : '';
        if (!cleanName) return problem(400, 'INVALID_INPUT', 'Name is required');
        if (resource === 'sections') {
          if (!body?.project_id || !db.projects.some((p) => p.id === body.project_id)) {
            return problem(400, 'INVALID_REFERENCE', 'Project not found');
          }
          if (list.some((row) => row.project_id === body.project_id && sameNorm(row.name, cleanName))) {
            return problem(409, 'CONFLICT', 'Already exists');
          }
          const inProject = list.filter((row) => row.project_id === body.project_id);
          const row = owned({ position: inProject.length, ...body, name: cleanName });
          list.push(row);
          return ok(row, 201);
        }
        if (list.some((row) => sameNorm(row.name, cleanName))) {
          return problem(409, 'CONFLICT', 'Already exists');
        }
        const row = resource === 'tags'
          ? owned({ name: cleanName })
          : owned({ position: list.length, ...body, name: cleanName });
        list.push(row);
        return ok(row, 201);
      }
      const row = list.find((r) => r.id === key);
      if (parts.length === 2 && method === 'GET') return row ? ok(row) : notFoundItem();
      if (parts.length === 2 && method === 'PATCH') {
        if (!row) return notFoundItem();
        const patch = { ...body };
        if (typeof patch.name === 'string') {
          const cleanName = patch.name.trim();
          if (!cleanName) return problem(400, 'INVALID_INPUT', 'Name is required');
          const dup = resource === 'sections'
            ? list.some((item) => item.id !== row.id && item.project_id === row.project_id && sameNorm(item.name, cleanName))
            : list.some((item) => item.id !== row.id && sameNorm(item.name, cleanName));
          if (dup) return problem(409, 'CONFLICT', 'Already exists');
          patch.name = cleanName;
        }
        return ok(Object.assign(row, patch));
      }
      if (parts.length === 2 && method === 'DELETE') {
        const index = list.indexOf(row);
        if (index >= 0) list.splice(index, 1);
        if (resource === 'projects') {
          db.sections = db.sections.filter((s) => s.project_id !== key);
          const dropped = new Set(db.tasks.filter((t) => t.project_id === key).map((t) => t.id));
          for (let grew = true; grew;) {
            grew = false;
            for (const task of db.tasks) {
              if (task.parent_task_id && dropped.has(task.parent_task_id) && !dropped.has(task.id)) {
                dropped.add(task.id);
                grew = true;
              }
            }
          }
          db.tasks = db.tasks.filter((t) => !dropped.has(t.id));
          db.taskTags = db.taskTags.filter((link) => !dropped.has(link.task_id));
          db.completions = db.completions.filter((c) => c.task.project_id !== key && !dropped.has(c.task.id));
        } else if (resource === 'sections') {
          for (const task of db.tasks) {
            if (task.section_id === key) task.section_id = null;
          }
        } else if (resource === 'tags') {
          db.taskTags = db.taskTags.filter((link) => link.tag_id !== key);
        } else if (resource === 'habits') {
          db.habitLogs = db.habitLogs.filter((log) => log.habit_id !== key);
        }
        return noContent();
      }
    }
    return null;
  }

  /** The kind is a hidden tag on the task. */
  const withKind = task => {
    const check = db.taskTags.some(l => l.task_id === task.id && db.tags.some(t => t.id === l.tag_id && isHiddenTag(t.name)));
    return { ...task, kind: check ? 'check' : 'focus' };
  };

  function handleTasks(method, parts, params, body) {
    const classified = task => (params.get('include_kind') === 'true' ? withKind(task) : task);
    const [, key, suffix, extra] = parts;
    if (key === 'reschedule-overdue' && method === 'POST') {
      const start = today().toZonedDateTime({ timeZone: TIME_ZONE }).toInstant();
      let count = 0;
      for (const task of db.tasks) {
        if (task.completed_at || !task.due_at || Temporal.Instant.compare(Temporal.Instant.from(task.due_at), start) >= 0) continue;
        const local = Temporal.Instant.from(task.due_at).toZonedDateTimeISO(TIME_ZONE);
        const day = today();
        task.due_at = local.with({ year: day.year, month: day.month, day: day.day }).toInstant().toString();
        task.updated_at = nowIso();
        count += 1;
      }
      return ok({ count });
    }
    if (key === 'parse' && method === 'POST') {
      return ok({ title: body?.text ?? '', due_at: null, all_day: false, timezone: body?.timezone ?? TIME_ZONE, recurrence_rule: null,
        recurrence_mode: 'schedule', recurrence_local_time: null, duration_minutes: null, project: null, tags: [], priority: 4 });
    }
    if (parts.length === 1 && method === 'GET') {
      const state = params.get('state');
      const project = params.get('project_id');
      const parent = params.get('parent_task_id');
      const items = db.tasks.filter((t) => (state === 'open' ? !t.completed_at : state === 'completed' ? !!t.completed_at : true))
        .filter((t) => !project || t.project_id === project)
        .filter((t) => parent === null || (parent === 'root' ? !t.parent_task_id : t.parent_task_id === parent))
        .sort(byPosition).map(classified);
      return ok(page(items, params));
    }
    if (parts.length === 1 && method === 'POST') {
      if (body?.id && db.tasks.some((t) => t.id === body.id)) return problem(409, 'CONFLICT', 'Task exists');
      const now = nowIso();
      const task = {
        id: body?.id ?? randomUUID(), user_id: USER_ID, created_at: now, updated_at: now, project_id: null, section_id: null,
        parent_task_id: null, notes: null, priority: 4, position: db.tasks.length + 1, due_at: null, all_day: false,
        timezone: TIME_ZONE, recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null, occurrence_at: null,
        duration_minutes: null, completed_at: null, ...body,
      };
      task.recurrence_anchor_at = task.recurrence_rule ? task.due_at : null;
      if (body?.kind === 'check') {
        let tag = db.tags.find(t => isHiddenTag(t.name));
        if (!tag) {
          tag = { id: randomUUID(), user_id: USER_ID, name: CHECK_ONLY_TAG, created_at: now };
          db.tags.push(tag);
        }
        db.taskTags.push({ user_id: USER_ID, task_id: task.id, tag_id: tag.id });
      }
      delete task.kind;
      db.tasks.push(task);
      return ok(body?.kind ? { ...task, kind: body.kind } : task, 201);
    }
    const task = db.tasks.find((t) => t.id === key);
    if (!task) return notFoundItem();
    if (parts.length === 2) {
      if (method === 'GET') return ok(classified(task));
      if (method === 'PATCH') {
        const { preserve_recurrence: preserve, expected_due_at: _expected, ...patch } = body ?? {};
        if (preserve) Object.assign(task, { due_at: patch.due_at, occurrence_at: task.occurrence_at ?? task.due_at });
        else Object.assign(task, patch, 'due_at' in patch ? { recurrence_anchor_at: patch.due_at, occurrence_at: null } : {});
        task.updated_at = nowIso();
        return ok(task);
      }
      if (method === 'DELETE') {
        const dropped = new Set([key]);
        for (let grew = true; grew;) {
          grew = false;
          for (const item of db.tasks) {
            if (item.parent_task_id && dropped.has(item.parent_task_id) && !dropped.has(item.id)) {
              dropped.add(item.id);
              grew = true;
            }
          }
        }
        db.tasks = db.tasks.filter((t) => !dropped.has(t.id));
        db.taskTags = db.taskTags.filter((link) => !dropped.has(link.task_id));
        db.completions = db.completions.filter((c) => !dropped.has(c.task.id));
        return noContent();
      }
    }
    if (suffix === 'complete' && method === 'POST') {
      const completedAt = body?.completed_at ?? nowIso();
      const occurrence = task.due_at;
      const snapshot = { ...task };
      if (task.recurrence_rule) {
        task.due_at = advance(task, completedAt);
        task.recurrence_anchor_at = task.due_at;
        task.occurrence_at = null;
      } else {
        task.completed_at = completedAt;
      }
      task.updated_at = nowIso();
      const completion = { task: task.recurrence_rule ? { ...task } : { ...snapshot, completed_at: completedAt }, completed_at: completedAt,
        occurrence_due_at: occurrence };
      db.completions.push(completion);
      return ok(completion);
    }
    if (suffix === 'reopen' && method === 'POST') {
      task.completed_at = null;
      task.updated_at = nowIso();
      db.completions = db.completions.filter((c) => c.task.id !== task.id || c.task.recurrence_rule);
      return ok(task);
    }
    if (suffix === 'tags') {
      if (parts.length === 3 && method === 'GET') return ok(page(db.taskTags.filter((t) => t.task_id === key), params));
      if (parts.length === 4 && method === 'PUT') {
        if (!db.taskTags.some((t) => t.task_id === key && t.tag_id === extra)) db.taskTags.push({ user_id: USER_ID, task_id: key, tag_id: extra });
        return noContent();
      }
      if (parts.length === 4 && method === 'DELETE') {
        db.taskTags = db.taskTags.filter((t) => !(t.task_id === key && t.tag_id === extra));
        return noContent();
      }
    }
    return null;
  }

  /** The few table requests the app makes on its own: equality, null and time filters, in the order the app's endpoint gives. */
  function handleTable(method, table, params, body) {
    const kinds = () => db.tasks.map(withKind);
    let rows = table === 'habit_logs' ? [...db.habitLogs].sort((a, b) => (a.log_date < b.log_date ? 1 : -1))
      : table === 'task_tags' ? db.taskTags : kinds().sort(byPosition);
    for (const [key, value] of params) {
      if (value === 'is.null') rows = rows.filter((row) => row[key] === null);
      else if (value === 'not.is.null') rows = rows.filter((row) => row[key] !== null);
      else if (value.startsWith('eq.')) rows = rows.filter((row) => row[key] === value.slice(3));
      else if (value.startsWith('in.(')) rows = rows.filter((row) => value.slice(4, -1).split(',').includes(row[key]));
      else if (value.startsWith('gte.')) rows = rows.filter((row) => Date.parse(row[key]) >= Date.parse(value.slice(4)));
    }
    if (method === 'PATCH') {
      return ok(rows.map(({ id }) => Object.assign(db.tasks.find((task) => task.id === id), body, { updated_at: nowIso() })));
    }
    const offset = Number(params.get('offset') ?? 0);
    return ok(rows.slice(offset, offset + Math.min(1000, Number(params.get('limit') ?? 1000))));
  }

  /** Returns { status, json } for a known route, or null for an unknown one. */
  function handle(method, rawUrl, body) {
    const url = new URL(rawUrl);
    if (isTablePath(url.pathname)) return handleTable(method, url.pathname.split('/').at(-1), url.searchParams, body);
    if (isAuthPath(url.pathname)) return handleAuth(method, url.pathname.slice(url.pathname.indexOf(AUTH_PREFIX) + AUTH_PREFIX.length), body);
    const rest = url.pathname.slice(url.pathname.indexOf(API_PREFIX) + API_PREFIX.length);
    const parts = rest.split('/').filter(Boolean).map(decodeURIComponent);
    return handleApi(method, parts, url.searchParams, body);
  }

  return { handle, reset, get db() { return db; } };
}
