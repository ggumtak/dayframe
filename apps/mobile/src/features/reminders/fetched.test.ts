import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';
import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { createCacheStorage } from '../../data/persistCache.ts';
import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Task } from '../../lib/shared.ts';

// The app's own background handlers, planner and storage readers, with the disk, the server and Android replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  const read = async key => { if (state.unreadable === key) throw new Error('SQLITE_BUSY'); return state.disk.get(key) ?? null; };
  const write = async (key, value) => { state.disk.set(key, value); }, remove = async key => { state.disk.delete(key); };
  export default { getItem: read, setItem: write, removeItem: remove, multiGet: keys => Promise.all(keys.map(async key => [key, await read(key)])),
    defineTask: (_, run) => { state.button = run; }, disarmIdleInstall: () => { state.disarmed++; } };
  export const defineTask = (_, run) => { state.button = run; };
  export const recordStorage = { getItem: read, getWhole: read, setItem: write, removeItem: remove };
  export const auth = { getSession: async () => ({ data: { session: { user: { id: await state.session } } } }) };
  export const accountApi = () => state.api;
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) });
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const uuid = () => 'dddddddd-0000-4000-8000-00000000000' + ++state.ids;
  const quiet = async () => {}, noop = () => null;
  export { quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, quiet as setNotificationCategoryAsync, quiet as registerTaskAsync,
    quiet as dismissNotificationAsync, noop as setNotificationHandler, noop as onRecordChange, noop as showToast, noop as setFocusSessionMod,
    noop as moveFocusEnd, noop as startClosedFocus, noop as endLinkedRest, noop as cancelAlert, noop as scheduleAlert, noop as releaseFocus,
    noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as quickAddWidget, noop as todayWidget };
  export const upcomingWidget = ({ rows }) => rows.flatMap(row => row.id ?? row.task?.id ?? []);
  export const registerWidgetTaskHandler = run => { state.widget = run; };
  export const addNotificationResponseReceivedListener = run => {
    state.respond = run;
    return { remove() { state.respond = undefined; } };
  };
  export const getLastNotificationResponse = noop;
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {}, AppState = { addEventListener() {} },
    Linking = {}, EMPTY_SESSION_MOD = {}, getCalendars = () => [{ timeZone: state.zone }];
  export const getPersonalPrefs = () => ({ timeFormat: '12h', dayStartHour: 0 });
  export const readPreference = read, useParsedPreference = noop, writePreference = quiet;
  export const useSyncExternalStore = noop;
  export const getPermissionsAsync = async () => {
    if (state.unreadable === 'permission') throw new Error('unavailable');
    return { granted: state.granted, canAskAgain: true };
  };
  export const requestPermissionsAsync = async () => { throw new Error('asked for a permission'); };
  export const getAllScheduledNotificationsAsync = async () => {
    if (state.unreadable === 'alerts' || state.failOneRead) { state.failOneRead = false; throw new Error('busy'); }
    return [...state.alerts.values()];
  };
  export const scheduleNotificationAsync = async request => {
    await state.scheduling?.(request); state.log.push('+' + request.content.title); state.alerts.set(request.identifier, request);
  };
  export const cancelScheduledNotificationAsync = async id => {
    if (state.unreadable === 'cancel' || state.failOneCancel) { state.failOneCancel = false; throw new Error('busy'); }
    if (state.alerts.delete(id)) state.log.push('-' + id);
  };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', 'react',
  'expo-notifications', 'expo-task-manager', '../../../modules/widget-quick-add', '../../../modules/apk-installer', '@/features/sync/storage', '@/features/focus/prefs',
  '@/features/focus/extend', '@/features/focus/rest', '@/features/focus/release', '@/features/settings/accountPreferences', '@/features/settings/prefsStore',
  '@/lib/alerts', '@/lib/api', '@/lib/auth', '@/lib/ids', '@/lib/toast', './widgets']);
const { state, AppState } = await import(mock);
let notify: typeof import('./notify.ts');
let widgets: typeof import('../widget/render.ts');
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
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
  renderWidget: (picture: unknown) => { state.drawn = picture; } });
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

test('a headless widget refresh follows a zone change without requiring app resume', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T16:30:00Z') });
  const date = () => JSON.parse(state.disk.get('dayframe-widget')).doneToday.date;
  await refresh();
  assert.equal(date(), '2026-12-23');
  state.zone = 'America/Los_Angeles';
  await refresh();
  assert.equal(date(), '2026-12-22');
  state.zone = 'Asia/Seoul';
  await refresh();
  assert.equal(date(), '2026-12-23');
});

test('a background alert completion is counted on the current local day after travel', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T16:30:00Z') });
  const item = task(1, soon(-HOUR));
  list = [item];
  await refresh();
  state.zone = 'America/Los_Angeles';
  state.api.task = async () => item;
  state.api.completeTask = async () => ({ task: { ...item, completed_at: soon(0) }, completed_at: soon(0) });
  await state.button({ data: { actionIdentifier: 'complete', notification: { request: { identifier: alertOf(item) } } } });
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).doneToday, { date: '2026-12-22', count: 1 });
  state.zone = 'Asia/Seoul';
  await refresh();
});

test('invalid widget info cannot crash a periodic job or initiate a write', async () => {
  let draws = 0;
  await state.widget({ widgetAction: 'WIDGET_UPDATE', widgetInfo: null, renderWidget: () => { draws++; } });
  assert.equal(draws, 0);
});

test('one habit button delivered in the background and again on resume counts once', async () => {
  const date = '2026-12-22';
  const habit = { id: id(1), cadence: 'daily', target_count: 8, start_date: '2026-01-01' };
  let count = 0;
  state.api.habits = async () => [habit];
  state.api.habitLogs = async () => [{ log_date: date, status: 'completed', count }];
  state.api.setHabitLog = async (_: string, __: string, next: { count: number }) => { count = next.count; };
  const action = (at: number) => ({ actionIdentifier: 'log', notification: {
    date: at, request: { identifier: 'habit-' + habit.id + '-' + date },
  } });
  const shown = Date.parse(date + 'T03:00:00Z');
  await state.button({ data: action(shown) });
  const changed = Promise.withResolvers<void>();
  const remove = notify.listenForReminders(() => {}, changed.resolve);
  AppState.currentState = 'active';
  state.respond(action(shown));
  await changed.promise;
  remove();
  assert.equal(count, 1);
  await state.button({ data: action(shown + HOUR) });
  assert.equal(count, 2);
});

const logButton = (date: string) => state.button({ data: {
  actionIdentifier: 'log', notification: { request: { identifier: 'habit-' + id(1) + '-' + date } },
} });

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

test('a task completed during its own snooze cannot be rearmed by the late scheduler', async () => {
  const t = task(1, soon(-HOUR));
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [t] }));
  state.api.task = async () => t;
  state.api.completeTask = async () => ({ task: { ...t, completed_at: soon(0) } });
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  state.scheduling = () => { started.resolve(); return release.promise; };
  const snooze = state.button({ data: { actionIdentifier: 'snooze', notification: { request: { identifier: alertOf(t) } } } });
  await started.promise;
  await tap('COMPLETE', { id: t.id, occurrence: t.due_at });
  release.resolve();
  await snooze;
  assert.deepEqual([...state.alerts.keys()], []);
});

test('a completion ahead of a later slot in the app plan cannot bring that slot back', async () => {
  const first = task(1, soon(HOUR)), done = task(2, soon(2 * HOUR));
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [first, done] }));
  state.api.task = async () => done;
  state.api.completeTask = async () => ({ task: { ...done, completed_at: soon(0) } });
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  state.scheduling = () => { started.resolve(); return release.promise; };
  const sync = app([first, done]);
  await started.promise;
  const queued = notify.scheduleSingleTaskAlert(done);
  await tap('COMPLETE', { id: done.id, occurrence: done.due_at });
  release.resolve();
  await Promise.all([sync, queued]);
  assert.deepEqual([planned(), state.log], [[alertOf(first)], ['+task1']]);
});

test('a habit checked during scheduling cannot be snoozed again by a late result', async () => {
  const habit = { id: id(1), cadence: 'daily', target_count: 1 };
  const date = '2026-12-22';
  state.api.habits = async () => [habit];
  state.api.habitLogs = async () => [];
  state.api.setHabitLog = async () => {};
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  state.scheduling = () => { started.resolve(); return release.promise; };
  const snooze = state.button({ data: { actionIdentifier: 'snooze-habit', notification: { request: { identifier: 'habit-' + habit.id + '-' + date } } } });
  await started.promise;
  await logButton(date);
  release.resolve();
  await snooze;
  assert.deepEqual([...state.alerts.keys()], []);
});

test('a rejected Android alarm saved by Expo must be armed on the next plan', async () => {
  const next = task(1, soon(HOUR));
  state.scheduling = async (r: { identifier: string }) => {
    state.alerts.set(r.identifier, r);
    throw new Error('too many alarms');
  };
  await assert.rejects(app([next]));
  state.scheduling = null;
  await app([next]);
  assert.ok(state.log.includes('+task1'));
});

test('an alert added from a widget cannot ring when its overrides were unreadable', async () => {
  const next = task(1, soon(HOUR));
  state.disk.set('dayframe-reminder-overrides', JSON.stringify({ tasks: { [next.id]: 'off' } }));
  state.unreadable = 'dayframe-reminder-overrides';
  await notify.scheduleSingleTaskAlert(next);
  assert.deepEqual(planned(), []);
});

test('a single task alert cannot reappear after a sign-out during scheduling', async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  state.scheduling = async () => { started.resolve(); await release.promise; };
  const single = notify.scheduleSingleTaskAlert(task(1, soon(HOUR)));
  await started.promise;
  const clear = notify.clearReminders();
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await Promise.all([single, clear]);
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

test('an overdue widget rollback restores only its own remaining dates and calendar counts', async () => {
  const due = soon(-2 * DAY);
  const past = Temporal.Instant.from(due).toZonedDateTimeISO('Asia/Seoul').toPlainDate();
  const today = past.add({ days: 2 }).toString();
  const tasks = [task(1, due), task(2, due, { recurrence_rule: 'FREQ=DAILY' }), task(3, due, { all_day: true })];
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks, calendar: { [past.toString()]: 3, [today]: 1 } }));
  state.api.openTasks = async () => {
    await widgets.widgetTaskChanged(id(3), null);
    throw new Error('offline');
  };
  await tap('RESCHEDULE_OVERDUE', {});
  const saved = JSON.parse(state.disk.get('dayframe-widget'));
  assert.deepEqual(saved.tasks.map((t: Task) => [t.id, t.due_at]).sort(), [[id(1), due], [id(2), due]]);
  assert.deepEqual(saved.calendar, { [past.toString()]: 2, [today]: 1 });
});

for (const action of ['RESCHEDULE_OVERDUE', 'POSTPONE']) {
  test('a late widget rollback cannot undo a completion during ' + action, async () => {
    const old = task(1, soon(-2 * DAY));
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [old] }));
    state.api.task = state.api.openTasks = async () => {
      await widgets.widgetTaskChanged(old.id, null);
      throw new Error('offline');
    };
    await tap(action, { id: old.id, occurrence: old.due_at });
    assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')).tasks, []);
  });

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

test('a failed limit read cannot admit an extra task to a full plan', async () => {
  const full = Array.from({ length: 60 }, (_, index) => task(index, soon((index + 1) * HOUR)));
  await app(full);
  state.failOneRead = true;
  await notify.scheduleSingleTaskAlert(task(60, soon(70 * HOUR)));
  assert.deepEqual(planned(), full.map(item => alertOf(item)).sort());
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

test('a delayed morning summary is cancelled when the last open item disappears', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T01:59:00Z') });
  state.disk.set('dayframe-reminder-settings', settings({ briefingHour: 11 }));
  list = [task(1, soon(HOUR))];
  const morning = 'briefing-2026-12-21';
  await refresh();
  assert.ok(state.alerts.has(morning));
  t.mock.timers.tick(180_000);
  list = [];
  await refresh();
  assert.equal(state.alerts.has(morning), false);
});

for (const actionIdentifier of ['snooze', 'snooze-habit']) {
  test(actionIdentifier + ' in progress at sign-out does not leave an alarm', async () => {
    const identifier = actionIdentifier === 'snooze' ? alertOf(task(1, soon(-HOUR))) : 'habit-' + id(1) + '-2026-12-22';
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    state.scheduling = async () => { started.resolve(); await release.promise; };
    const single = state.button({ data: { actionIdentifier, notification: { request: { identifier } } } });
    await started.promise;
    const clear = notify.clearReminders();
    await new Promise(resolve => setImmediate(resolve));
    release.resolve();
    await Promise.all([single, clear]);
    assert.equal(state.alerts.size, 0);
  });
}

for (const source of ['widget', 'notification']) {
  test('a weekly goal met from the ' + source + ' retires alerts and snoozes through Saturday for a Sunday week', async t => {
    const date = '2026-12-22';
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(date + 'T03:00:00Z') });
    const habit = { id: id(1), timezone: 'Asia/Seoul', cadence: 'weekly', target_count: 2, date, verified: true, progress: 1, todayCount: 0 };
    state.disk.set('dayframe-personal-prefs-v1', '{"startOfWeek":"sunday","dayStartHour":0}');
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [habit] }));
    state.api.habits = async () => [habit];
    state.api.habitLogs = async () => [{ log_date: '2026-12-20', status: 'completed', count: 1 }];
    const writes: unknown[] = [];
    state.api.setHabitLog = async (...args: unknown[]) => { writes.push(args); };
    const prefix = 'habit-' + habit.id + '-';
    for (const day of [22, 23, 24, 25, 26, 27]) {
      const identifier = prefix + '2026-12-' + day;
      state.alerts.set(identifier, { identifier });
    }
    const snooze = 'habit-snooze-' + habit.id + '-' + date;
    state.alerts.set(snooze, { identifier: snooze });
    if (source === 'widget') await tap('HABIT', { id: habit.id });
    else await state.button({ data: { actionIdentifier: 'log', notification: { request: { identifier: prefix + date } } } });
    assert.equal(writes.length, 1);
    assert.deepEqual([...state.alerts.keys()], [prefix + '2026-12-27']);
  });
}

test('simultaneous periodic widget updates share one task fetch and release it afterwards', async () => {
  const calls = [0, 0, 0];
  state.api.openTasks = async () => { calls[0]++; return [task(1, soon(DAY))]; };
  state.api.projects = async () => { calls[1]++; return []; };
  state.api.completionsSince = async () => { calls[2]++; return []; };
  await Promise.all([refresh(), refresh('Upcoming'), refresh('Calendar'), refresh()]);
  assert.deepEqual(calls, [1, 1, 1]);
  await refresh();
  assert.deepEqual(calls, [2, 2, 2]);
});

test('a Habits update joining an in-flight Today refresh shares the same task reads', async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<Task[]>();
  const calls = [0, 0, 0, 0];
  state.api.openTasks = () => { calls[0]++; started.resolve(); return release.promise; };
  state.api.projects = async () => { calls[1]++; return []; };
  state.api.completionsSince = async () => { calls[2]++; return []; };
  state.api.habits = async () => { calls[3]++; return []; };
  const first = refresh();
  await started.promise;
  const second = refresh('Habits');
  await new Promise(resolve => setImmediate(resolve));
  release.resolve([]);
  await Promise.all([first, second]);
  assert.deepEqual(calls, [1, 1, 1, 1]);
});

test('a failed habit read keeps old habit rows without losing the unrelated task reminder', async () => {
  const before = { id: id(2), timezone: 'UTC', cadence: 'daily', date: soon(0).slice(0, 10), todayCount: 1, progress: 1, target_count: 4 };
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], habits: [before] }));
  list = [task(1, soon(HOUR))];
  state.api.habits = async () => { throw new Error('unavailable'); };
  await refresh('Habits');
  assert.deepEqual([JSON.parse(state.disk.get('dayframe-widget')).habits, planned()], [[before], [alertOf(list[0])]]);
});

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

test('two habit widgets also share the check-in reads during one update', async () => {
  let calls = 0;
  state.api.habits = async () => { calls++; return []; };
  await Promise.all([refresh('Habits'), refresh('Habits')]);
  assert.equal(calls, 1);
});

test('an unanswered sign-in check does not leave a periodic widget update waiting forever', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  state.session = new Promise(() => {});
  const job = refresh();
  let done = false;
  void job.then(() => { done = true; });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(29_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(done, true);
});

for (const fails of [false, true]) {
  test('a slow periodic refresh cannot paint over a newer manual one, even on failure=' + fails, async () => {
    const old = task(1, soon(DAY)), fresh = task(2, soon(DAY));
    const answer = Promise.withResolvers<Task[]>(), started = Promise.withResolvers<void>();
    state.api.openTasks = () => { started.resolve(); return answer.promise; };
    const periodic = refresh('Upcoming');
    await started.promise;
    state.api.openTasks = async () => [fresh];
    state.api.habits = async () => [];
    await tap('REFRESH', {});
    if (fails) answer.reject(new Error('offline'));
    else answer.resolve([old]);
    await periodic;
    const shown = JSON.parse(state.disk.get('dayframe-widget')).tasks.map((t: Task) => t.id);
    assert.deepEqual([shown, state.drawn, planned()], [[fresh.id], [fresh.id], [alertOf(fresh)]]);
  });
}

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

test('one background alarm batch takes back the waiting installer once', async () => {
  list = Array.from({ length: 24 }, (_, i) => task(i + 1, soon((i + 1) * HOUR)));
  await refresh();
  assert.equal(planned().length, 24);
  assert.equal(state.disarmed, 1);
  await refresh();
  assert.equal(state.disarmed, 1);
});

test('the soonest habit and diary requests get the remaining alarm slots ahead of later tasks', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T01:00:00Z') });
  const habits = [{ id: id(2), name: 'habit', progress: '0/1', time: '11:00', timezone: 'Asia/Seoul', doneThrough: null }];
  state.scheduling = async () => { if (state.alerts.size >= 2) throw Error('alarm limit'); };
  await assert.rejects(app([task(1, soon(4 * HOUR))], {
    habits, overrides: { tasks: {}, habits: {}, rewriteTime: '12:00' }, rewriteDoneOn: null,
  }));
  assert.deepEqual([...state.alerts.keys()], ['habit-' + id(2) + '-2026-12-21', 'rewrite-2026-12-21']);
});

test('a widget retry of an unchanged single reminder does not rearm Android', async () => {
  const t = task(1, soon(HOUR));
  await notify.scheduleSingleTaskAlert(t);
  await notify.scheduleSingleTaskAlert(t);
  assert.deepEqual(state.log, ['+task1']);
});

test('a temporary alarm inventory failure during sign-out cannot leave a reminder behind', async () => {
  await app([task(1, soon(HOUR))]);
  state.failOneRead = true;
  await notify.clearReminders();
  assert.deepEqual(planned(), []);
});

test('a temporary cancellation failure at sign-out is retried without touching other alarms', async () => {
  await app([task(1, soon(HOUR))]);
  state.alerts.set('dayframe-workout', { identifier: 'dayframe-workout' });
  state.failOneCancel = true;
  await notify.clearReminders();
  assert.deepEqual([...state.alerts.keys()], ['dayframe-workout']);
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

test('adding a single widget alarm to a full plan keeps the nearest sixty task alerts', async () => {
  const full = Array.from({ length: 60 }, (_, i) => task(i, soon((i + 1) * HOUR)));
  const early = task(60, soon(HOUR / 2)), late = task(61, soon(61 * HOUR));
  await app(full);
  state.alerts.set('dayframe-rest', { identifier: 'dayframe-rest', content: {} });
  await notify.scheduleSingleTaskAlert(late);
  await notify.scheduleSingleTaskAlert(early);
  await notify.scheduleSingleTaskAlert(early);
  assert.deepEqual(planned(), [early, ...full.slice(0, 59)].map(t => alertOf(t)).sort());
  assert.equal(state.alerts.has('dayframe-rest'), true);
});

test('turning off all-day reminders also retires a delayed request and its snooze', async () => {
  const day = task(1, soon(-HOUR), { all_day: true });
  const id = alertOf(day);
  state.alerts.set(id, { identifier: id, content: { data: { signature: (Date.now() - 60_000) + '|' } } });
  const snooze = id.replace('task-', 'snooze-');
  state.alerts.set(snooze, { identifier: snooze });
  await notify.syncReminders([day], JSON.parse(settings({ allDayHour: null })), { projectName: () => undefined, openSubtasks: () => 0 });
  assert.deepEqual([...state.alerts.keys()], []);
});

test('a task removed from a repeating schedule does not keep a delayed future preview alert', async () => {
  const previous = task(1, soon(-DAY), { recurrence_rule: 'FREQ=DAILY' });
  const removed = alertOf(previous, soon(-60_000));
  state.alerts.set(removed, { identifier: removed, content: { data: { signature: (Date.now() - 60_000) + '|' } } });
  await app([{ ...previous, recurrence_mode: 'completion' }]);
  assert.deepEqual(planned(), []);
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
    state.api.habitLogs = async () => [{ log_date: date, status, count: status === 'completed' ? 1 : 0 }];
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

test('rejected scheduling reports failure and still processes the remaining tasks', async () => {
  const first = task(1, soon(HOUR)), second = task(2, soon(2 * HOUR));
  state.scheduling = async (r: { identifier: string }) => {
    if (r.identifier === alertOf(first)) throw new Error('too many alarms');
  };
  await assert.rejects(app([first, second]));
  assert.deepEqual(planned(), [alertOf(second)]);
});

test('rejected cancellation reports failure and does not block another plan', async () => {
  await app([task(1, soon(HOUR))]);
  state.unreadable = 'cancel';
  await assert.rejects(app([]));
  state.unreadable = '';
  await app([]);
  assert.deepEqual(planned(), []);
});

test('turning off task reminders, disabling one task or completing it withdraws its snooze', async () => {
  const t = task(1, soon(-60_000));
  const snoozed = alertOf(t).replace('task-', 'snooze-');
  const hold = () => state.alerts.set(snoozed, { identifier: snoozed, content: {} });
  const kept: boolean[] = [];
  hold();
  await app([t], { overrides: { tasks: { [t.id]: 'off' } } });
  kept.push(state.alerts.has(snoozed));
  hold();
  await app([{ ...t, completed_at: soon(0) }]);
  kept.push(state.alerts.has(snoozed));
  hold();
  await notify.syncReminders([t], JSON.parse(settings({ enabled: false })), { projectName: () => undefined, openSubtasks: () => 0 });
  kept.push(state.alerts.has(snoozed));
  assert.deepEqual(kept, [false, false, false]);
});

test('a habit moved to a day off keeps no snooze for that date', async () => {
  const date = Temporal.Now.plainDateISO('Asia/Seoul').toString();
  const snoozed = 'habit-snooze-' + id(1) + '-' + date;
  state.alerts.set(snoozed, { identifier: snoozed, content: {} });
  await app([], { habits: [{ id: id(1), time: '10:00', timezone: 'Asia/Seoul', doneThrough: null, offDates: [date] }] });
  assert.ok(!state.alerts.has(snoozed));
});

test('a recent but already completed task alert cannot survive the late-delivery grace period', async () => {
  const done = task(1, soon(-120_000), { completed_at: soon(-60_000) });
  state.alerts.set(alertOf(done), { identifier: alertOf(done), content: { data: { signature: Date.parse(done.due_at!) + '|' } } });
  await app([done]);
  assert.deepEqual(planned(), []);
});

test('slightly delayed habit and diary reminders survive resume only while still due', async t => {
  const now = Date.parse('2026-12-21T01:59:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const date = '2026-12-21', habitId = 'habit-' + id(1) + '-' + date, rewriteId = 'rewrite-' + date;
  const plan = (doneThrough: string | null) => app([], {
    habits: [{ id: id(1), name: 'habit', progress: '0/1', time: '11:00', timezone: 'Asia/Seoul', doneThrough }],
    overrides: { tasks: {}, habits: {}, rewriteTime: '11:00' }, rewriteDoneOn: doneThrough,
  });
  const held = () => [state.alerts.has(habitId), state.alerts.has(rewriteId)];
  await plan(null);
  assert.deepEqual(held(), [true, true]);
  t.mock.timers.tick(180_000);
  await plan(null);
  assert.deepEqual(held(), [true, true]);
  await plan(date);
  assert.deepEqual(held(), [false, false]);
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
