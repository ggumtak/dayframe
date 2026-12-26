import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { queryObjects } from 'node:v8';
import ts from 'typescript';

import { Temporal } from '@js-temporal/polyfill';
import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { createCacheStorage } from '../../data/persistCache.ts';
import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Task } from '../../lib/shared.ts';

// The app's own background handlers, planner and storage readers, with the disk, the server and Android replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  const read = async key => { await state.read?.(key); if (state.unreadable === key) throw new Error('SQLITE_BUSY'); return state.disk.get(key) ?? null; };
  const write = async (key, value) => { state.disk.set(key, value); }, remove = async key => { state.disk.delete(key); };
  export default { getItem: read, setItem: write, removeItem: remove, multiGet: keys => Promise.all(keys.map(async key => [key, await read(key)])),
    defineTask: (_, run) => { state.button = run; }, disarmIdleInstall: () => { state.disarmed++; } };
  export const defineTask = (_, run) => { state.button = run; };
  export const recordStorage = { getItem: read, getWhole: read, setItem: write, removeItem: remove };
  export const auth = { getSession: async () => ({ data: { session: { user: { id: await state.session } } } }) };
  export const accessToken = async owner => !owner || owner === state.disk.get('dayframe-account') ? 'test' : null, refreshedToken = accessToken;
  export const apiBase = 'https://test.invalid', env = { supabaseUrl: apiBase, supabaseKey: 'test' };
  export const randomUUID = () => 'dddddddd-0000-4000-8000-00000000000' + ++state.ids;
  const quiet = async () => {}, noop = () => null;
  export { quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, quiet as setNotificationCategoryAsync, quiet as registerTaskAsync,
    quiet as dismissNotificationAsync, noop as setNotificationHandler, noop as onRecordChange,
    noop as FlexWidget, noop as ListWidget, noop as SvgWidget, noop as TextWidget };
  export const registerWidgetTaskHandler = run => { state.widget = run; };
  export const addNotificationResponseReceivedListener = run => {
    state.respond = run;
    return { remove() { state.respond = undefined; } };
  };
  export const getLastNotificationResponse = noop;
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {}, AppState = { addEventListener() {} },
    Linking = {}, Platform = { OS: 'android' }, Appearance = {}, getCalendars = () => [{ timeZone: state.zone }];
  export const getPermissionsAsync = async () => {
    await state.permission?.();
    if (state.unreadable === 'permission') throw new Error('unavailable');
    return { granted: state.granted, canAskAgain: true };
  };
  export const requestPermissionsAsync = async () => { throw new Error('asked for a permission'); };
  export const getAllScheduledNotificationsAsync = async () => {
    if (state.unreadable === 'alerts') throw new Error('busy');
    return [...state.alerts.values()];
  };
  export const scheduleNotificationAsync = async request => {
    await state.scheduling?.(request); state.log.push('+' + request.content.title); state.alerts.set(request.identifier, request);
  };
  export const cancelScheduledNotificationAsync = async id => {
    await state.cancelling?.(id);
    if (state.alerts.delete(id)) state.log.push('-' + id);
  };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', 'expo-crypto',
  'expo-notifications', 'expo-task-manager', '../../../modules/widget-quick-add', '../../../modules/apk-installer', '@/features/sync/storage',
  '../../../modules/focus-app-guard', '../../../modules/focus-live-notification', '@/lib/auth', './auth', './env']);
const { state, AppState } = await import(mock);

// Keep the actual HTTP client, including owner checks, history validation and request serialization.
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });
globalThis.fetch = async (input, init) => {
  const { pathname, searchParams } = new URL(String(input));
  const [, resource, id, action, date] = pathname.split('/');
  const body = init?.body && JSON.parse(String(init.body));
  const { api } = state;
  const page = async (items: Promise<unknown[]>) => ({ items: await items, nextOffset: null });
  async function reply() {
    if (pathname === '/rest/v1/tasks_with_kind') return api.openTasks();
    if (pathname === '/rest/v1/habit_logs') return api.habitLogs(searchParams.get('habit_id')?.slice(3));
    if (resource === 'projects') return page(api.projects());
    if (resource === 'task-completions') return page(api.completionsSince());
    if (resource === 'habits') {
      if (!id) return page(api.habits());
      if (!date) return page(api.recentHabitLogs(id));
      return init?.method === 'DELETE' ? api.deleteHabitLog(id, date) : api.setHabitLog(id, date, body);
    }
    if (resource === 'tasks') {
      if (!id) return api.createTask(body);
      if (id === 'reschedule-overdue') return api.rescheduleOverdue();
      if (action === 'complete') return api.completeTask(id, body);
      return init?.method === 'PATCH' ? api.updateTask(id, body) : api.task(id);
    }
    throw Error('Unexpected request ' + pathname);
  }
  try { return new Response(JSON.stringify(await reply())); }
  catch (error) {
    if (error instanceof ApiFailure) return new Response(null, { status: error.status });
    throw error;
  }
};

let notify: typeof import('./notify.ts');
let widgets: typeof import('../widget/render.ts');
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (name === './widgets') return next(name + '.tsx', context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  }, load(url, context, next) {
    if (!url.endsWith('/widget/widgets.tsx')) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  } });
  await import('../../background.ts');
  notify = await import('./notify.ts');
  widgets = await import('../widget/render.ts');
});

const HOUR = 3_600_000, DAY = 24 * HOUR;
const id = (n: number) => 'aaaaaaaa-0000-4000-8000-' + String(n).padStart(12, '0');
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
const task = (n: number, due: string, more: Partial<Task> = {}) => ({
  id: id(n), title: 'task' + n, due_at: due, all_day: false, timezone: 'Asia/Seoul', priority: 4, updated_at: '', completed_at: null,
  parent_task_id: null, project_id: null, notes: null, recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null,
  recurrence_local_time: null, occurrence_at: null, ...more,
}) as Task;
const settings = (more = {}) => JSON.stringify({ enabled: true, leadMinutes: 0, allDayHour: 9, briefingHour: null, ...more });
const refresh = (widgetName = 'Today') => state.widget({ widgetInfo: { widgetName }, widgetAction: 'WIDGET_UPDATE',
  renderWidget: (picture: { light: { props: { rows?: { id?: string }[] } } }) => {
    state.drawn = picture.light.props.rows?.flatMap(row => row.id ?? []);
  } });
const tap = (clickAction: string, clickActionData: object) =>
  state.widget({ widgetInfo: { widgetName: 'Today' }, widgetAction: 'WIDGET_CLICK', clickAction, clickActionData, renderWidget: () => {} });
const alertOf = (t: Task, due = t.due_at) => 'task-' + t.id + '-' + Date.parse(due!);
const planned = () => [...state.alerts.keys()].filter((key: string) => key.startsWith('task-')).sort();
const app = (tasks: Task[], extra = {}) => notify.syncReminders(tasks, JSON.parse(settings()),
  { projectName: () => undefined, openSubtasks: () => 0 }, { overrides: { tasks: {}, habits: {} }, ...extra });
/** The app's cache as it is saved with these writes waiting. */
async function waiting(...writes: [string[], unknown][]) {
  const disk = { getItem: async (key: string) => state.disk.get(key) ?? null, setItem: async (key: string, raw: string) => { state.disk.set(key, raw); },
    removeItem: async (key: string) => { state.disk.delete(key); } };
  await createCacheStorage(disk, 'dayframe-query-cache', () => 's').write({ timestamp: Date.now(), buster: 'v1', clientState: { queries: [],
    mutations: writes.map(([mutationKey, variables]) => ({ mutationKey, state: { status: 'pending', submittedAt: 1, variables } })),
  } } as unknown as PersistedClient, '2026-01-01');
}

let list: Task[];
beforeEach(() => {
  list = [];
  AppState.currentState = 'background';
  Object.assign(state, { unreadable: '', granted: true, session: 'me', zone: 'Asia/Seoul', scheduling: null, alerts: new Map(), log: [], ids: 0, disarmed: 0,
    cancelling: null, read: null, permission: null,
    disk: new Map([['dayframe-account', 'me'], ['dayframe-widget', '{"signedIn":true,"tasks":[]}'], ['dayframe-reminder-settings', settings()]]),
    api: { openTasks: async () => [...list], projects: async () => [{ id: 'home', name: 'home' }], completionsSince: async () => [] },
  });
});

test('a background payload without a notification request cannot start an action', async () => {
  for (const data of [null, 'message', { actionIdentifier: 'complete' }, { actionIdentifier: 'log', notification: {} }]) {
    await state.button({ data });
  }
  assert.deepEqual(state.log, []);
});

test('invalid widget info cannot crash a periodic job or initiate a write', async () => {
  let draws = 0;
  await state.widget({ widgetAction: 'WIDGET_UPDATE', widgetInfo: null, renderWidget: () => { draws++; } });
  assert.equal(draws, 0);
});

const logButton = (date: string) => state.button({ data: {
  actionIdentifier: 'log', notification: { request: { identifier: 'habit-' + id(1) + '-' + date } },
} });

const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));
const tuesday = '2026-12-22';
const noon = Date.parse(tuesday + 'T03:00:00Z');
const picture = () => JSON.parse(state.disk.get('dayframe-widget'));
const habitAlert = 'habit-' + id(1) + '-' + tuesday;
const button = (actionIdentifier: string, identifier: string) =>
  state.button({ data: { actionIdentifier, notification: { request: { identifier } } } });

function weekly(startOfWeek = 'sunday') {
  const habit = { id: id(1), name: 'read', timezone: 'Asia/Seoul', cadence: 'weekly', target_count: 2, start_date: '2026-01-01',
    date: tuesday, verified: true, progress: 1, todayCount: 0 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [habit] }));
  state.disk.set('dayframe-personal-prefs-v1', JSON.stringify({ startOfWeek, dayStartHour: 0 }));
  const writes: string[] = [];
  state.api.habits = async () => [habit];
  state.api.habitLogs = state.api.recentHabitLogs = async () => [
    { habit_id: habit.id, log_date: startOfWeek === 'sunday' ? '2026-12-20' : '2026-12-21', status: 'completed', count: 1 },
  ];
  state.api.setHabitLog = async () => { writes.push('PUT'); };
  state.api.deleteHabitLog = async () => { writes.push('DELETE'); };
  return writes;
}

test('2a.1 a weekly alert writes before a preferences wait can expose an intervening freeze', async () => {
  const writes = weekly();
  state.api.habitLogs = async () => [];
  const release = Promise.withResolvers<void>();
  state.read = (key: string) => key === 'dayframe-personal-prefs-v1' ? release.promise : undefined;
  const logging = logButton(tuesday);
  await nextTurn();
  writes.push('freeze');
  release.resolve();
  await logging;
  assert.deepEqual(writes, ['PUT', 'freeze']);
});

test('2a.2 undo after interruption at native cancellation deletes the alert check-in', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: noon });
  const writes = weekly();
  const release = Promise.withResolvers<void>();
  state.cancelling = () => release.promise;
  const logging = logButton(tuesday);
  await nextTurn();
  const checkpoint = state.disk.get('dayframe-widget');
  release.resolve();
  await logging;
  state.disk.set('dayframe-widget', checkpoint);
  await tap('HABIT', { id: id(1) });
  assert.deepEqual(writes, ['PUT', 'DELETE']);
});

test('2a.3 a failed offline Log may be retried with the same notification on resume', async () => {
  const writes = weekly();
  const data = { actionIdentifier: 'log', notification: { date: noon, request: { identifier: habitAlert } } };
  state.api.habitLogs = async () => { throw Error('offline'); };
  await state.button({ data });
  assert.deepEqual(writes, []);
  state.api.habitLogs = async () => [];
  const changed = Promise.withResolvers<void>();
  const remove = notify.listenForReminders(() => {}, changed.resolve);
  AppState.currentState = 'active';
  state.respond(data);
  await changed.promise;
  remove();
  assert.deepEqual(writes, ['PUT']);
});

for (const [review, source] of [['2a.4', 'alert'], ['2b.5', 'widget']]) {
  test(review + ' a weekly ' + source + ' check-in and undo leave the rest of the week armed', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: noon });
    const writes = weekly(source === 'alert' ? 'sunday' : 'monday');
    await app([], { habits: [{ id: id(1), name: 'read', timezone: 'Asia/Seoul', time: '22:00', doneThrough: null }] });
    const later = [...state.alerts.keys()].filter(key => key !== habitAlert);
    assert.equal(later.length, 6);
    if (source === 'alert') await logButton(tuesday);
    else await tap('HABIT', { id: id(1) });
    await tap('HABIT', { id: id(1) });
    await refresh('Habits');
    assert.deepEqual(writes, ['PUT', 'DELETE']);
    assert.deepEqual([...state.alerts.keys()].filter(key => key !== habitAlert), later);
  });
}

test('2a.5 a stored signature alone cannot stop rearming the next repeat on completion', async () => {
  const current = task(1, soon(-HOUR), { recurrence_rule: 'FREQ=DAILY' });
  const next = { ...current, due_at: soon(DAY - HOUR) };
  await notify.scheduleSingleTaskAlert(next);
  assert.ok(state.alerts.has(alertOf(next)));
  state.log.length = 0; // Expo saved the request but Android never armed it.
  state.api.task = async () => current;
  state.api.completeTask = async () => ({ task: next, completed_at: soon(0) });
  await button('complete', alertOf(current));
  assert.deepEqual(state.log, ['+task1']);
});

test('2a.6 a nearer widget add cannot evict the alarm for an unsent edit', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: noon });
  const full = Array.from({ length: 60 }, (_, i) => task(i, soon((i + 5) * HOUR)));
  const last = full[59];
  await app(full);
  await waiting([['write', 'task', 'update'], { id: last.id }]);
  state.api.createTask = async (input: Task) => ({ ...task(60, ''), ...input });
  await tap('QUICK_ADD', { text: 'pay 오늘 오후 3시' });
  const added = picture().tasks[0];
  assert.ok(state.alerts.has(alertOf(added)));
  list = [...full.slice(0, -1), added];
  await refresh();
  assert.ok(state.alerts.has(alertOf(last)));
});

test('2a.7 postpone schedules by stable ID when inventory cannot be read', async () => {
  const current = task(1, soon(-HOUR)), next = task(1, soon(DAY));
  state.api.task = async () => current;
  state.api.updateTask = async () => next;
  state.unreadable = 'alerts';
  await button('postpone', alertOf(current));
  assert.deepEqual(planned(), [alertOf(next)]);
});

for (const action of ['snooze', 'sign-out']) {
  test('2a.8 a stalled single alarm cannot block ' + action, async () => {
    const held = task(1, soon(HOUR)), other = task(2, soon(2 * HOUR));
    await app([other]);
    const release = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
    state.scheduling = ({ identifier }: { identifier: string }) => {
      if (identifier === alertOf(held)) { started.resolve(); return release.promise; }
    };
    const pending = notify.scheduleSingleTaskAlert(held);
    await started.promise;
    const job = action === 'snooze' ? button('snooze', alertOf(other)) : notify.clearReminders();
    await nextTurn();
    const armed = [...state.alerts.keys()];
    release.resolve();
    await Promise.all([pending, job]);
    assert.deepEqual(armed, action === 'snooze' ? [alertOf(other), alertOf(other).replace('task-', 'snooze-')] : []);
  });
}

test('2a.9 rejecting a second snooze before saving it preserves the first', async () => {
  const id = alertOf(task(1, soon(-HOUR)));
  await button('snooze', id);
  const first = [...state.alerts.values()];
  assert.equal(first.length, 1);
  state.scheduling = async () => { throw Error('busy'); };
  await button('snooze', id);
  assert.deepEqual([...state.alerts.values()], first);
});

test('2a.13 a valid session after 5.5 seconds still arms the task due in eight minutes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  list = [task(1, soon(480_000))];
  const auth = Promise.withResolvers<string>();
  state.session = auth.promise;
  const job = refresh();
  await nextTurn();
  t.mock.timers.tick(5500);
  await nextTurn();
  auth.resolve('me');
  await job;
  assert.deepEqual(planned(), [alertOf(list[0])]);
});

test('2a.14 a broken tasks section cannot disable healthy habit reminders or edits', async () => {
  const key = 'dayframe-reminder-overrides';
  state.disk.set(key, JSON.stringify({ tasks: [], habits: { h: '09:00' } }));
  const overrides = await import('./overrides.ts?mixed' as './overrides.ts');
  assert.deepEqual(await overrides.storedReminderOverrides(), { tasks: {}, habits: { h: '09:00' } });
  await overrides.loadReminderOverrides();
  overrides.setTaskReminder('t', 10);
  assert.deepEqual(JSON.parse(state.disk.get(key)), { tasks: { t: 10 }, habits: { h: '09:00' } });
});

test('2a.17 pending history reads do not retain unrelated cancellation IDs through sign-out', async () => {
  const { cancelOccurrence } = await import('./cancel.ts');
  const gate = Promise.withResolvers<never[]>();
  weekly();
  state.api.habitLogs = () => gate.promise;
  const pending = Array.from({ length: 8 }, () => logButton(tuesday));
  await nextTurn();
  const due = soon(HOUR);
  for (let i = 0; i < 20; i++) await cancelOccurrence(id(900 + i), due);
  await notify.clearReminders();
  // Inspect live sets without replacing Set or exposing cancellation internals in production.
  const retained = queryObjects(Set, { format: 'summary' }).filter(s => s.includes(alertOf(task(900, due))));
  gate.resolve([]);
  await Promise.all(pending);
  assert.equal(retained.length, 0);
});

for (const [target, cached, remote] of [[10, 0, 5], [3, 3, 1]]) {
  test('2b.1 Move Overdue cannot discard the incoming habit count of ' + remote, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: noon });
    const habit = { id: id(1), name: 'read', cadence: 'daily', start_date: '2026-01-01', timezone: 'Asia/Seoul',
      target_count: target, verified: true, date: tuesday, todayCount: cached, progress: cached };
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [habit] }));
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const writes: (number | string)[] = [];
    state.api.habits = async () => [habit];
    state.api.recentHabitLogs = async () => {
      started.resolve();
      await release.promise;
      return [{ habit_id: habit.id, log_date: tuesday, status: 'completed', count: remote }];
    };
    state.api.setHabitLog = async (_: string, __: string, body: { count: number }) => { writes.push(body.count); };
    state.api.deleteHabitLog = async () => { writes.push('DELETE'); };
    state.api.rescheduleOverdue = async () => ({});
    const habits = refresh('Habits');
    await started.promise;
    await tap('RESCHEDULE_OVERDUE', {});
    release.resolve();
    await habits;
    await tap('HABIT', { id: habit.id });
    assert.deepEqual(writes, [remote + 1]);
  });
}

test('2b.3 an incomplete row leaves legacy adds visible and valid offline adds sendable', async () => {
  const { unclaimedAdds, PENDING_ADDS_KEY } = await import('../widget/store.ts');
  const old = { id: id(1), text: 'legacy', defaultDate: 'none', priority: null, at: soon(-DAY) };
  const owned = { ...old, id: id(2), text: 'first', owner: 'me' };
  state.disk.set(PENDING_ADDS_KEY, JSON.stringify([owned, { ...owned, id: id(3), at: undefined }, old]));
  state.api.createTask = async () => { throw Error('offline'); };
  await tap('QUICK_ADD', { text: 'second', defaultDate: 'none' });
  const sent: string[] = [];
  state.api.createTask = async (input: Task) => { sent.push(input.title); return input; };
  await widgets.retryPendingQuickAdds();
  assert.deepEqual([sent, await unclaimedAdds()], [['first', 'second'], [old]]);
});

test('2b.4 a headless retry after travel retains tomorrow at 09:00 in Seoul', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T16:30:00Z') });
  state.api.createTask = async () => { throw Error('offline'); };
  await tap('QUICK_ADD', { text: 'pay 내일 오전 9시' });
  state.zone = 'America/Los_Angeles';
  t.mock.timers.tick(25 * HOUR);
  state.api.createTask = async (input: Task) => { list.push(input); return input; };
  await refresh();
  assert.equal(list[0].timezone, 'Asia/Seoul');
  assert.equal(Date.parse(list[0].due_at!), Date.parse('2026-12-24T00:00:00Z'));
  assert.deepEqual(planned(), [alertOf(list[0])]);
});

test('2b.6 a partial manual refresh leaves a complete periodic plan eligible', async () => {
  const item = task(1, soon(300_000));
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<Task[]>();
  state.api.openTasks = () => { started.resolve(); return release.promise; };
  const periodic = refresh();
  await started.promise;
  state.api.openTasks = async () => [item];
  state.api.projects = async () => { throw Error('offline'); };
  state.api.habits = async () => [];
  await tap('REFRESH', {});
  release.resolve([item]);
  await periodic;
  assert.deepEqual([picture().tasks[0]?.id, planned()], [item.id, [alertOf(item)]]);
});

test('2b.7 Move Overdue keeps the account that tapped before the first preferences read', async () => {
  list = [task(1, soon(-2 * DAY)), task(2, soon(-DAY), { all_day: true })];
  await widgets.saveWidget(list);
  const writes: string[] = [];
  state.read = (key: string) => { if (key === 'dayframe-accent') state.disk.set('dayframe-account', 'other'); };
  state.api.updateTask = state.api.rescheduleOverdue = async () => { writes.push(state.disk.get('dayframe-account')); };
  await tap('RESCHEDULE_OVERDUE', {});
  assert.deepEqual(writes, []);
});

test('2b.11 a hung permission lookup cannot hold the next five periodic jobs', async () => {
  const release = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
  state.permission = () => { state.permission = null; started.resolve(); return release.promise; };
  let reads = 0;
  state.api.openTasks = async () => { reads++; return []; };
  const first = refresh();
  await started.promise;
  const later = Promise.all(Array.from({ length: 5 }, () => refresh()));
  await nextTurn();
  const independent = reads;
  release.resolve();
  await Promise.all([first, later]);
  assert.equal(independent, 5);
});

test('2b.14 completing a daily repeat does not add its calendar preview twice', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: noon });
  const repeat = task(1, soon(0), { recurrence_rule: 'FREQ=DAILY', recurrence_mode: 'completion' });
  list = [repeat, task(2, soon(DAY))];
  await refresh('Calendar');
  const tomorrow = '2026-12-23';
  assert.equal(picture().calendar[tomorrow], 2);
  state.api.task = async () => repeat;
  state.api.completeTask = async () => ({ task: { ...repeat, due_at: soon(DAY) }, completed_at: soon(0) });
  await tap('COMPLETE', { id: repeat.id, occurrence: repeat.due_at });
  assert.equal(picture().calendar[tomorrow], 2);
});

test('sign-out during an alert history read stops the pending habit write', async () => {
  let sent = 0;
  state.api.habits = async () => [{ id: id(1), cadence: 'daily', target_count: 1 }];
  state.api.habitLogs = async () => { await notify.clearReminders(); return []; };
  state.api.setHabitLog = async () => { sent++; };
  await logButton('2026-12-22');
  assert.equal(sent, 0);
});

test('a rejected alert check-in after sign-out does not notify the next account', async () => {
  state.api.habits = async () => [{ id: id(1), cadence: 'daily', target_count: 1 }];
  state.api.habitLogs = async () => [];
  state.api.setHabitLog = async () => { await notify.clearReminders(); throw Error('offline'); };
  await logButton('2026-12-22');
  assert.equal(state.alerts.size, 0);
});

test('a late check-in for yesterday does not replace a newer widget count', async () => {
  const habit = { id: id(1), cadence: 'daily', target_count: 8, timezone: 'UTC' };
  const latest = { ...habit, date: '2026-12-23', todayCount: 3, progress: 3 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [latest] }));
  state.api.habits = async () => [habit];
  state.api.habitLogs = async () => [];
  state.api.setHabitLog = async () => {};
  await logButton('2026-12-22');
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).habits, [latest]);
});

test('a missing cached row cannot turn a successful alert check-in into a failure notification', async () => {
  const habit = { id: id(1), cadence: 'daily', target_count: 8, timezone: 'UTC' };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [null, habit] }));
  state.api.habits = async () => [habit];
  state.api.habitLogs = async () => [];
  state.api.setHabitLog = async () => {};
  await logButton('2026-12-22');
  assert.equal(state.alerts.size, 0);
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).habits[1].todayCount, 1);
});

test('an alert added from a widget cannot ring when its overrides were unreadable', async () => {
  const next = task(1, soon(HOUR));
  state.disk.set('dayframe-reminder-overrides', JSON.stringify({ tasks: { [next.id]: 'off' } }));
  state.unreadable = 'dayframe-reminder-overrides';
  await notify.scheduleSingleTaskAlert(next);
  assert.deepEqual(planned(), []);
});

test('a failed settings read does not interrupt the rest of a notification action', async () => {
  const next = task(1, soon(HOUR)), current = task(1, soon(-HOUR));
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [current] }));
  state.unreadable = 'dayframe-reminder-settings';
  Object.assign(state.api, { task: async () => current, updateTask: async () => next });
  await state.button({ data: { actionIdentifier: 'postpone', notification: { request: { identifier: alertOf(current) } } } });
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).tasks[0].due_at, next.due_at);
});

for (const action of ['notification', 'widget']) {
  test('a ' + action + ' postpone answered after sign-out cannot restore a task or alarm', async () => {
    const current = task(1, soon(-HOUR)), next = task(1, soon(DAY));
    const started = Promise.withResolvers<void>(), updated = Promise.withResolvers<Task>();
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [current] }));
    Object.assign(state.api, { task: async () => current, updateTask: () => { started.resolve(); return updated.promise; } });
    const move = action === 'widget' ? tap('POSTPONE', { id: current.id, occurrence: current.due_at })
      : state.button({ data: { actionIdentifier: 'postpone', notification: { request: { identifier: alertOf(current) } } } });
    await started.promise;
    await Promise.all([notify.clearReminders(), widgets.saveWidget(null)]);
    updated.resolve(next);
    await move;
    assert.deepEqual([planned(), JSON.parse(state.disk.get('dayframe-widget')).tasks], [[], []]);
  });
}

test('a bad timed task zone cannot block every other scheduled alarm', async () => {
  const good = task(1, soon(2 * HOUR));
  await app([task(2, soon(HOUR), { timezone: 'Invalid/Zone' }), good]);
  assert.deepEqual(planned(), [alertOf(good)]);
});

for (const action of ['notification', 'widget']) {
  test('a ' + action + ' completion answered after sign-out cannot expose the next occurrence', async () => {
    const repeat = { recurrence_rule: 'FREQ=DAILY', recurrence_mode: 'completion' as const };
    const current = task(1, soon(-HOUR), repeat), next = task(1, soon(DAY), repeat);
    const started = Promise.withResolvers<void>(), updated = Promise.withResolvers<{ task: Task }>();
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [current] }));
    Object.assign(state.api, { task: async () => current, completeTask: () => { started.resolve(); return updated.promise; } });
    const job = action === 'widget' ? tap('COMPLETE', { id: current.id, occurrence: current.due_at })
      : state.button({ data: { actionIdentifier: 'complete', notification: { request: { identifier: alertOf(current) } } } });
    await started.promise;
    await Promise.all([notify.clearReminders(), widgets.saveWidget(null)]);
    updated.resolve({ task: next });
    await job;
    assert.deepEqual([planned(), JSON.parse(state.disk.get('dayframe-widget')).tasks], [[], []]);
  });
}

for (const name of ['Today', 'Upcoming', 'Calendar']) {
  test(name + ' can recover from one bad cached task and draw a fresh list', async () => {
    const bad = task(2, soon(HOUR), { timezone: 'Invalid/Zone' });
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [bad], calendarSelectedDate: soon(0).slice(0, 10) }));
    list = [task(1, soon(DAY))];
    await refresh(name);
    assert.equal(JSON.parse(state.disk.get('dayframe-widget')).tasks[0].id, id(1));
  });
}

test('a null task list from widget storage does not block the next update', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: null }));
  list = [task(1, soon(DAY))];
  await refresh('Upcoming');
  assert.deepEqual(state.drawn, [id(1)]);
});

for (const failure of [false, true]) {
  test('an overdue widget move cannot cross sign-out on ' + (failure ? 'failure' : 'success'), async () => {
    const old = task(1, soon(-2 * DAY));
    let writes = 0;
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [old] }));
    state.api.openTasks = async () => {
      await widgets.saveWidget(null);
      if (failure) throw new Error('offline');
      return [old];
    };
    state.api.updateTask = state.api.rescheduleOverdue = async () => { writes++; };
    await tap('RESCHEDULE_OVERDUE', {});
    const saved = JSON.parse(state.disk.get('dayframe-widget'));
    assert.deepEqual([writes, saved.signedIn, saved.tasks, saved.notice ?? null], [0, false, [], null]);
  });
}

test('an overdue widget move cannot write to a replacement account', async () => {
  let writes = 0;
  state.api.openTasks = async () => { state.disk.set('dayframe-account', 'other'); return []; };
  state.api.rescheduleOverdue = async () => { writes++; };
  await tap('RESCHEDULE_OVERDUE', {});
  assert.equal(writes, 0);
});

test('an overdue widget move still runs once for the current account and refreshes', async () => {
  let moves = 0;
  list = [task(1, soon(-2 * DAY), { all_day: true })];
  await widgets.saveWidget(list);
  state.api.rescheduleOverdue = async () => { moves++; list = [task(1, soon(0), { all_day: true })]; };
  await tap('RESCHEDULE_OVERDUE', {});
  assert.deepEqual([moves, JSON.parse(state.disk.get('dayframe-widget')).tasks[0].due_at], [1, list[0].due_at]);
});

test('a widget edit can replace a bad cached zone with a valid calendar date', async () => {
  const fresh = task(1, soon(DAY));
  state.disk.set('dayframe-widget', JSON.stringify({
    signedIn: true, tasks: [{ ...fresh, timezone: 'Invalid/Zone' }], calendar: {},
  }));
  await widgets.widgetTaskChanged(fresh.id, fresh);
  const saved = JSON.parse(state.disk.get('dayframe-widget'));
  assert.deepEqual([saved.tasks[0].timezone, Object.values(saved.calendar)], [fresh.timezone, [1]]);
});

test('a late postpone rollback cannot undo a completion', async () => {
  const old = task(1, soon(-2 * DAY));
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [old] }));
  state.api.task = async () => {
    await widgets.widgetTaskChanged(old.id, null);
    throw new Error('offline');
  };
  await tap('POSTPONE', { id: old.id, occurrence: old.due_at });
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).tasks, []);
});

for (const action of ['RESCHEDULE_OVERDUE', 'POSTPONE']) {
  test('an invalid cached zone cannot crash ' + action, async () => {
    const old = task(1, soon(-2 * DAY));
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [{ ...old, timezone: 'Invalid/Zone' }] }));
    state.api.task = state.api.openTasks = async () => { throw new Error('offline'); };
    await tap(action, { id: old.id, occurrence: old.due_at });
  });
}

for (const tasks of [null, [null]]) {
  test('a widget edit tolerates ' + JSON.stringify(tasks) + ' as cached tasks', async () => {
    const fresh = task(2, soon(DAY));
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks }));
    await widgets.widgetTaskChanged(fresh.id, fresh);
    assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).tasks.map((item: Task) => item.id), [fresh.id]);
  });
}

test('a malformed habit in the cache cannot prevent an update of the habit widget', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [null] }));
  state.api.habits = async () => [];
  await refresh('Habits');
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).habits, []);
});

test('a broken habit list in storage cannot stop a healthy widget refresh', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: {} }));
  state.api.habits = async () => [];
  await refresh('Habits');
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).habits, []);
});

test('a bad zone in the new habit list cannot freeze updates for the other habits', async () => {
  const good = { id: id(1), name: 'one', cadence: 'daily', target_count: 1, start_date: '2026-01-01', timezone: 'UTC' };
  state.api.habits = async () => [{ ...good, id: id(2), timezone: 'Invalid/Zone' }, good];
  state.api.recentHabitLogs = async () => [];
  await refresh('Habits');
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).habits?.[0].id, good.id);
});

test('a fractional month from a calendar button cannot poison subsequent redraws', async () => {
  await tap('CALENDAR_MOVE', { by: '0.5' });
  await refresh('Calendar');
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).calendarOffset ?? 0, 0);
});

test('an unreadable calendar offset still permits a fresh draw and the next month button', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], calendarOffset: 'bad' }));
  await refresh('Calendar');
  await tap('CALENDAR_MOVE', { by: '1' });
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).calendarOffset, 1);
});

test('a cached timer with an out-of-range end cannot prevent a widget redraw', async () => {
  const running = { id: 'session', startedAt: soon(0), plannedSeconds: 1e14 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], focus: { running } }));
  await refresh('Focus');
});

test('a stale habit button ignores a missing row and an invalid zone', async () => {
  const bad = { id: id(1), timezone: 'Invalid/Zone' };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [null, bad] }));
  await tap('HABIT', { id: bad.id });
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).habits, [null, bad]);
});

test('a stale widget button for an unavailable zone leaves the check-in alone', async () => {
  const bad = { id: id(1), timezone: 'Invalid/Zone' };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [bad] }));
  await tap('HABIT', { id: bad.id });
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).habits, [bad]);
});

test('one null habit in a fresh list cannot block usable rows', async () => {
  const good = { id: id(1), name: 'one', cadence: 'daily', target_count: 1, start_date: '2026-01-01', timezone: 'UTC' };
  state.api.habits = async () => [null, good];
  state.api.recentHabitLogs = async () => [];
  await refresh('Habits');
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).habits?.[0].id, good.id);
});

test('a valid habit tap beside a missing cache row still saves the correct count', async () => {
  const good = { id: id(1), name: 'one', cadence: 'daily', target_count: 8, timezone: 'UTC',
    verified: true, date: soon(0).slice(0, 10), todayCount: 2, progress: 2 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [null, good] }));
  const sent: number[] = [];
  state.api.setHabitLog = async (_id: string, _date: string, next: { count: number }) => { sent.push(next.count); };
  await tap('HABIT', { id: good.id });
  assert.deepEqual(sent, [3]);
});

test('a widget check-in rejected after sign-out cannot show its error on a new widget', async () => {
  const habit = { id: id(1), name: 'one', cadence: 'daily', target_count: 8, timezone: 'UTC',
    verified: true, date: soon(0).slice(0, 10), todayCount: 2, progress: 2 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [habit] }));
  state.api.setHabitLog = async () => { await widgets.saveWidget(null); throw new Error('offline'); };
  await tap('HABIT', { id: habit.id });
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).notice ?? null, null);
});

test('a queued widget check-in cannot be sent after a sign-out', async () => {
  const habit = { id: id(1), name: 'one', cadence: 'daily', target_count: 8, timezone: 'UTC',
    verified: true, date: soon(0).slice(0, 10), todayCount: 2, progress: 2 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [habit] }));
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const writes: number[] = [];
  state.api.setHabitLog = async (_: string, __: string, value: { count: number }) => {
    writes.push(value.count);
    started.resolve();
    await release.promise;
  };
  const first = tap('HABIT', { id: habit.id });
  await started.promise;
  const second = tap('HABIT', { id: habit.id });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).habits[0].todayCount, 4);
  await widgets.saveWidget(null);
  release.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(writes, [3]);
});

test('a failed refresh after sign-out cannot repaint the old account’s tasks', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [task(1, soon(DAY))] }));
  state.api.openTasks = async () => { await widgets.saveWidget(null); throw Error('offline'); };
  await refresh('Upcoming');
  assert.deepEqual(state.drawn, []);
});

test('a refresh waiting for a tap stops if the widget signs out', async () => {
  const old = task(1, soon(-DAY));
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<Task>();
  let reads = 0;
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [old] }));
  state.api.task = () => { started.resolve(); return release.promise; };
  state.api.openTasks = async () => { reads++; return [old]; };
  const tapJob = tap('POSTPONE', { id: old.id, occurrence: old.due_at });
  await started.promise;
  const job = refresh();
  await new Promise(resolve => setImmediate(resolve));
  await widgets.saveWidget(null);
  state.disk.delete('dayframe-account');
  release.resolve(old);
  await Promise.all([tapJob, job]);
  assert.deepEqual([reads, JSON.parse(state.disk.get('dayframe-widget')).tasks], [0, []]);
});

for (const source of ['alert', 'widget']) {
  for (const action of ['complete', 'postpone']) {
    test(action + ' cannot proceed on sign-out before the ' + source + ' write', async () => {
      const old = task(1, soon(-DAY));
      let writes = 0;
      state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [old] }));
      state.api.task = async () => {
        await Promise.all([widgets.saveWidget(null), notify.clearReminders()]);
        return old;
      };
      state.api.completeTask = state.api.updateTask = async () => { writes++; throw new Error('offline'); };
      if (source === 'widget') await tap(action.toUpperCase(), { id: old.id, occurrence: old.due_at });
      else await state.button({ data: { actionIdentifier: action, notification: { request: { identifier: alertOf(old) } } } });
      assert.equal(writes, 0);
    });
  }
}

test('a stale cached habit zone cannot block a new task or fresh habits', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [{ id: id(2), timezone: 'Invalid/Zone' }] }));
  list = [task(1, soon(HOUR))];
  state.api.habits = async () => [];
  await refresh('Habits');
  assert.deepEqual([JSON.parse(state.disk.get('dayframe-widget')).habits, planned()], [[], [alertOf(list[0])]]);
});

test('a null task between cached rows still allows a refresh', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [task(1, soon(HOUR)), null] }));
  list = [task(2, soon(DAY))];
  await refresh('Upcoming');
  assert.deepEqual(state.drawn, [id(2)]);
});

test('an unavailable completion list cannot reset the widget count for the same day', async () => {
  const date = Temporal.Now.plainDateISO('Asia/Seoul').toString();
  state.disk.set('dayframe-personal-prefs-v1', '{"dayStartHour":0}');
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], doneToday: { date, count: 4 } }));
  state.api.completionsSince = async () => { throw new Error('offline'); };
  await refresh();
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).doneToday, { date, count: 4 });
});

test('a task added on another device rings although the app stays closed, once', async () => {
  const milk = task(1, soon(2 * HOUR));
  list = [milk];
  await Promise.all([refresh('Today'), refresh('Upcoming'), refresh('Calendar')]);
  assert.deepEqual(planned(), [alertOf(milk)]);
  await refresh();
  assert.deepEqual(state.log, ['+task1']);
  // Nor does the app plan it again when it opens.
  await app(list, { list: { at: Date.now() + 1, known: new Set([milk.id]) } });
  assert.deepEqual(state.log, ['+task1']);
});

test('an alert planned while the app is away takes a waiting app update back, a refresh without one does not', async () => {
  await refresh();
  assert.equal(state.disarmed, 0);
  list = [task(1, soon(2 * HOUR))];
  await refresh();
  assert.equal(state.disarmed, 1);
  await refresh();
  assert.equal(state.disarmed, 1);
});

test('a task moved, completed or deleted on another device keeps no old alert', async () => {
  const moved = task(1, soon(2 * HOUR)), gone = task(2, soon(3 * HOUR));
  await app([moved, gone]);
  const later = { ...moved, due_at: soon(5 * HOUR) };
  list = [later];
  await refresh();
  assert.deepEqual(planned(), [alertOf(later)]);
});

test('own timing, the settings and the seven days hold in the background too', async () => {
  const early = task(1, soon(2 * HOUR)), off = task(2, soon(2 * HOUR)), far = task(3, soon(9 * DAY));
  const daily = task(4, soon(HOUR), { recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: soon(HOUR) });
  list = [early, off, far, daily];
  state.disk.set('dayframe-reminder-overrides', JSON.stringify({ tasks: { [early.id]: 30, [off.id]: 'off' }, habits: {} }));
  await refresh();
  assert.equal(state.alerts.get(alertOf(early)).trigger.date, Date.parse(early.due_at!) - HOUR / 2);
  assert.ok(!planned().includes(alertOf(off)) && !planned().includes(alertOf(far)));
  assert.equal(planned().filter((key: string) => key.includes(daily.id)).length, 4);
  state.disk.set('dayframe-reminder-settings', settings({ enabled: false }));
  await refresh();
  assert.deepEqual(planned(), []);
});

test('at most sixty task alerts wait, the nearest ones', async () => {
  list = Array.from({ length: 90 }, (_, n) => task(n, soon((90 - n) * HOUR)));
  await refresh();
  assert.equal(planned().length, 60);
  assert.ok(planned().includes(alertOf(list[89])) && !planned().includes(alertOf(list[0])));
});

test('what was changed here and not sent keeps the alerts the app planned', async () => {
  const [moved, done, deleted, undoable, listed] = [1, 2, 3, 4, 5].map(n => task(n, soon(n * HOUR), n === 5 ? { project_id: 'home' } : {}));
  const child = task(6, soon(6 * HOUR), { parent_task_id: deleted.id }), created = task(7, soon(7 * HOUR)), remote = task(8, soon(8 * HOUR));
  const movedHere = { ...moved, due_at: soon(10 * HOUR) };
  await app([movedHere, created]);
  await waiting([['write', 'task', 'update'], { id: moved.id, patch: {} }], [['write', 'task', 'complete'], { id: done.id }],
    [['write', 'task', 'delete'], deleted.id], [['write', 'task', 'create'], { id: created.id }], [['write', 'project', 'delete'], 'home']);
  state.disk.set('dayframe-pending-deletes-v1', JSON.stringify([undoable.id]));
  list = [moved, done, deleted, undoable, listed, child, remote];
  await refresh();
  assert.deepEqual(planned(), [alertOf(movedHere), alertOf(created), alertOf(remote)].sort());
});

test('the unsent changes are read from where the app keeps them', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const names = [...read('./unsent.ts').matchAll(/_KEY = '(.+)'/g)].map(match => match[1]);
  assert.equal(names.length, 2);
  assert.ok(read('../../data/client.ts').includes(`CACHE_KEY = '${names[0]}'`));
  assert.ok(read('../tasks/pendingDeletes.ts').includes(`key: '${names[1]}'`));
});

test('a change sent while the list was on its way is not undone by that older list', async () => {
  const old = task(1, soon(HOUR)), moved = { ...old, due_at: soon(3 * HOUR) };
  await app([moved]);
  await waiting([['write', 'task', 'update'], { id: old.id, patch: {} }]);
  state.api.openTasks = async () => { await waiting(); return [old]; };
  await refresh();
  assert.deepEqual(planned(), [alertOf(moved)]);
});

test('a stale widget postpone cannot move a later occurrence or give it a second alert', async () => {
  const old = task(1, soon(-HOUR)), current = { ...old, due_at: soon(2 * DAY) };
  const moves: string[] = [];
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [old] }));
  await app([current]);
  state.api.task = async () => current;
  state.api.updateTask = async (_: string, patch: Partial<Task>) => { moves.push(patch.due_at!); return { ...current, ...patch }; };
  await tap('POSTPONE', { id: old.id, occurrence: old.due_at });
  assert.deepEqual(moves, []);
  assert.equal(JSON.parse(state.disk.get('dayframe-widget')).tasks[0].due_at, current.due_at);
  assert.deepEqual(planned(), [alertOf(current)]);
});

test('postpone from a widget without an occurrence cannot move a task', async () => {
  const current = task(1, soon(-HOUR));
  let moved = false;
  state.api.task = async () => current;
  state.api.updateTask = async () => { moved = true; return current; };
  await tap('POSTPONE', { id: current.id });
  assert.equal(moved, false);
});

test('postponing a task that has since been finished or deleted withdraws its old alert and snooze', async () => {
  const old = task(1, soon(HOUR));
  for (const removed of [false, true]) {
    await app([old]);
    const snooze = alertOf(old).replace('task-', 'snooze-');
    state.alerts.set(snooze, { identifier: snooze, content: {} });
    state.api.task = async () => {
      if (removed) throw new ApiFailure(404, 'NOT_FOUND', '');
      return { ...old, completed_at: soon(0) };
    };
    await tap('POSTPONE', { id: old.id, occurrence: old.due_at });
    assert.deepEqual([...state.alerts.keys()], []);
  }
});

test('a stale habit alert cannot replace a skipped or frozen day with a check-in', async () => {
  const date = '2026-10-02';
  const habit = { id: id(1), cadence: 'daily', target_count: 2, start_date: '2026-01-01' };
  state.api.habits = async () => [habit];
  const writes: unknown[] = [];
  state.api.setHabitLog = async (...args: unknown[]) => { writes.push(args); };
  for (const status of ['skipped', 'frozen', 'completed']) {
    state.api.habitLogs = async () => [{ habit_id: habit.id, log_date: date, status, count: status === 'completed' ? 1 : 0 }];
    await state.button({ data: { actionIdentifier: 'log', notification: { request: { identifier: 'habit-' + habit.id + '-' + date } } } });
  }
  assert.deepEqual(writes, [[habit.id, date, { status: 'completed', count: 2 }]]);
});

test('nothing is touched when an answer is missing or something needed cannot be read', async () => {
  const mine = task(1, soon(HOUR));
  await app([mine]);
  list = [task(2, soon(HOUR))];
  const { openTasks, projects } = state.api;
  const fails = async () => { throw new Error('offline'); };
  const cases: [string, () => unknown][] = [
    ['tasks', () => { state.api.openTasks = fails; }], ['projects', () => { state.api.projects = fails; }],
    ['timing', () => { state.unreadable = 'dayframe-reminder-overrides'; }], ['settings', () => { state.unreadable = 'dayframe-reminder-settings'; }],
    ['unsent changes', () => { state.unreadable = 'dayframe-query-cache'; }], ['alerts', () => { state.unreadable = 'alerts'; }],
    ['permission', () => { state.granted = false; }], ['account', () => { state.session = 'someone else'; }],
    ['overdue move', () => waiting([['write', 'task', 'reschedule-overdue'], undefined])],
  ];
  for (const [name, fail] of cases) {
    Object.assign(state, { unreadable: '', granted: true, session: 'me' });
    Object.assign(state.api, { openTasks, projects });
    await fail();
    await refresh();
    assert.deepEqual(planned(), [alertOf(mine)], name);
  }
});

test('a plan of the app made during the fetch wins, and so does a sign-out', async () => {
  const old = task(1, soon(HOUR)), added = task(2, soon(2 * HOUR));
  state.api.openTasks = async () => { await app([old, added]); return [old]; };
  await refresh();
  assert.deepEqual(planned(), [alertOf(old), alertOf(added)].sort());
  state.api.openTasks = async () => { await notify.clearReminders(); return [old]; };
  await refresh();
  assert.deepEqual(planned(), []);
});

test('opening the app with an older saved list keeps such an alert until the server answers, unless the task was removed here', async () => {
  const milk = task(1, soon(HOUR));
  list = [milk];
  await refresh();
  await app([], { list: { at: 0, known: new Set() } });
  assert.deepEqual([planned(), notify.alertsHeldForFetch()], [[alertOf(milk)], true]);
  await app([], { list: { at: Date.now() + 1, known: new Set() } });
  assert.deepEqual([planned(), notify.alertsHeldForFetch()], [[], false]);
  await refresh();
  await app([], { list: { at: 0, known: new Set([milk.id]) } });
  assert.deepEqual(planned(), []);
});

test('an alert Android is holding back a few minutes is not withdrawn before it is shown', async () => {
  const held = task(1, soon(-120_000)), finished = task(2, soon(-120_000));
  for (const t of [held, finished]) {
    state.alerts.set(alertOf(t), { identifier: alertOf(t), content: { data: { signature: Date.parse(t.due_at!) + '|' } } });
  }
  list = [held];
  await refresh();
  assert.deepEqual(planned(), [alertOf(held)]);
  await app([held]);
  assert.deepEqual(planned(), [alertOf(held)]);
});

test('a task added or moved from a widget has its alert at once', async () => {
  state.api.createTask = async (input: Task) => ({ ...task(0, ''), ...input });
  state.api.tags = async () => [];
  const due = Temporal.Now.zonedDateTimeISO('Asia/Seoul').add({ days: 1 }).with({ hour: 15, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
  await tap('QUICK_ADD', { text: '치과 내일 오후 3시' });
  assert.deepEqual(planned().map((key: string) => Number(key.split('-').at(-1))), [due.epochMilliseconds]);
  // The app opened without a connection does not know the task yet.
  await app([], { list: { at: 0, known: new Set() } });
  assert.equal(planned().length, 1);
  state.alerts.clear();
  const old = task(1, soon(HOUR)), moved = { ...old, due_at: soon(DAY + HOUR) };
  Object.assign(state.api, { task: async () => old, updateTask: async () => moved });
  await tap('POSTPONE', { id: old.id, occurrence: old.due_at });
  assert.deepEqual(planned(), [alertOf(moved)]);
});

test('a morning summary Android is holding back a few minutes is not withdrawn either', async () => {
  const now = Temporal.Now.zonedDateTimeISO('Asia/Seoul');
  const late = 'briefing-' + now.toPlainDate().toString().toString(), title = 'summary';
  const held = () => state.alerts.set(late, { identifier: late, content: { title, data: { signature: (Date.now() - 120_000) + '|' } } });
  state.disk.set('dayframe-reminder-settings', settings({ briefingHour: 0 }));
  list = [task(1, soon(HOUR))];
  held();
  await refresh();
  assert.equal(state.alerts.get(late)?.content.title, title);
  // Turned off meanwhile, it goes.
  state.disk.set('dayframe-reminder-settings', settings({ briefingHour: null }));
  await refresh();
  assert.ok(!state.alerts.has(late));
});

test('15분 뒤 on such an alert outlives opening the app with an older saved list', async () => {
  const milk = task(1, soon(-60_000)), snoozed = 'snooze-' + alertOf(milk).slice(5);
  await state.button({ data: { actionIdentifier: 'snooze', notification: { request: { identifier: alertOf(milk), content: { title: 'task1' } } } } });
  await app([], { list: { at: 0, known: new Set() } });
  assert.deepEqual([[...state.alerts.keys()], notify.alertsHeldForFetch()], [[snoozed], true]);
  await app([milk], { list: { at: Date.now() + 1, known: new Set([milk.id]) } });
  assert.deepEqual([...state.alerts.keys()], [snoozed]);
  await app([], { list: { at: Date.now() + 1, known: new Set([milk.id]) } });
  assert.deepEqual([...state.alerts.keys()], []);
});

test('a task checked off on a widget while the alerts are planned keeps none, and stays off the widget', async () => {
  const [first, done] = [task(1, soon(DAY + HOUR)), task(2, soon(DAY + 2 * HOUR))];
  list = [first, done];
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: list }));
  Object.assign(state.api, { task: async () => done, completeTask: async () => { list = [first]; return { task: { ...done, completed_at: soon(0) } }; } });
  let tapped: Promise<void> | undefined;
  state.scheduling = async () => { await (tapped ??= tap('COMPLETE', { id: done.id, occurrence: done.due_at })); };
  await refresh('Upcoming');
  assert.deepEqual(planned(), [alertOf(first)]);
  assert.deepEqual(state.drawn, [first.id]);
});

test('a clock correction backwards cannot suppress later widget alarm plans', async t => {
  const now = Date.now() + HOUR;
  t.mock.timers.enable({ apis: ['Date'], now });
  list = [task(1, soon(2 * HOUR))];
  await refresh();
  assert.deepEqual(planned(), [alertOf(list[0])]);
  t.mock.timers.setTime(now - HOUR);
  list = [task(2, soon(3 * HOUR))];
  await refresh();
  assert.deepEqual(planned(), [alertOf(list[0])]);
});

test('a transient error reading notification permission cannot withdraw existing alerts', async () => {
  const existing = task(1, soon(HOUR));
  await app([existing]);
  state.unreadable = 'permission';
  const reported = await app([existing]).then(() => false, () => true);
  assert.deepEqual(planned(), [alertOf(existing)]);
  assert.ok(reported);
});

test('a missing permission flag cannot withdraw existing alerts', async () => {
  const existing = task(1, soon(HOUR));
  await app([existing]);
  state.granted = undefined;
  const reported = await app([existing]).then(() => false, () => true);
  assert.deepEqual([planned(), reported], [[alertOf(existing)], true]);
});

test('an answer about the sign-in that never comes holds up no other plan and no sign-out', async () => {
  const milk = task(1, soon(HOUR));
  state.session = new Promise(() => {});
  list = [milk];
  void refresh();
  await new Promise(resolve => setTimeout(resolve, 20));
  await Promise.race([app([milk]), new Promise((_, reject) => setTimeout(() => reject(new Error('stuck')), 1000))]);
  assert.deepEqual(planned(), [alertOf(milk)]);
});
