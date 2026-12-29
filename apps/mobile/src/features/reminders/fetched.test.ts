import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';
import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { createCacheStorage } from '../../data/persistCache.ts';
import type { Task } from '../../lib/shared.ts';

// The app's own background handlers, planner and storage readers, with the disk, the server and Android replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  const read = async key => { if (state.unreadable === key) throw new Error('SQLITE_BUSY'); return state.disk.get(key) ?? null; };
  const write = async (key, value) => { state.disk.set(key, value); }, remove = async key => { state.disk.delete(key); };
  export default { getItem: read, setItem: write, removeItem: remove, multiGet: keys => Promise.all(keys.map(async key => [key, await read(key)])),
    forget: async () => { state.asked++; await state.forgetting; return state.cleared; }, setTurns: async () => {},
    defineTask: (_, run) => { state.button = run; }, disarmIdleInstall: () => { state.disarmed++; } };
  export const defineTask = (_, run) => { state.button = run; };
  export const recordStorage = { getItem: read, getWhole: read, setItem: write, removeItem: remove };
  export const AUTH_STORAGE_KEY = 'dayframe-auth', registerAccountStoreReset = () => {};
  export const auth = { initialize: async () => { await state.renewing; }, getSession: async () => ({ data: { session: { user: { id: await state.session } } } }) };
  export const accountApi = () => state.api;
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) });
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const uuid = () => 'dddddddd-0000-4000-8000-00000000000' + ++state.ids;
  const quiet = async () => {}, noop = () => null;
  export const requestWidgetUpdate = async ({ widgetName, renderWidget }) => {
    if (state.launcherFails) throw new Error('launcher');
    if (widgetName === 'Upcoming') state.shown.push(renderWidget());
  };
  export { quiet as setNotificationChannelAsync, quiet as setNotificationCategoryAsync, quiet as registerTaskAsync,
    quiet as dismissNotificationAsync, noop as setNotificationHandler, noop as onRecordChange, noop as showToast, noop as setFocusSessionMod,
    noop as moveFocusEnd, noop as startClosedFocus, noop as endLinkedRest, noop as cancelAlert, noop as scheduleAlert, noop as releaseFocus,
    noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as quickAddWidget, noop as resolutionWidget, noop as todayWidget };
  export const upcomingWidget = ({ rows }) => rows.flatMap(row => row.id ?? row.task?.id ?? []);
  export const registerWidgetTaskHandler = run => { state.widget = run; };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {}, AppState = { addEventListener() {} },
    Linking = {}, EMPTY_SESSION_MOD = {}, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
  export const getPersonalPrefs = () => ({ timeFormat: '12h', dayStartHour: 0 });
  export const readPreference = read, useParsedPreference = noop, writePreference = quiet;
  export const useSyncExternalStore = noop;
  export const getPermissionsAsync = async () => ({ granted: state.granted, canAskAgain: true });
  export const requestPermissionsAsync = async () => { throw new Error('asked for a permission'); };
  export const getAllScheduledNotificationsAsync = async () => { if (state.unreadable === 'alerts') throw new Error('busy'); return [...state.alerts.values()]; };
  export const scheduleNotificationAsync = async request => {
    await state.scheduling?.(request); state.log.push('+' + request.content.title); state.alerts.set(request.identifier, request);
  };
  export const cancelScheduledNotificationAsync = async id => { if (state.alerts.delete(id)) state.log.push('-' + id); };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', 'react',
  'expo-notifications', 'expo-task-manager', '../../../modules/widget-quick-add', '../../../modules/resolution-wall', '../../../modules/apk-installer', '@/features/sync/storage', '@/features/focus/prefs',
  '@/features/focus/extend', '@/features/focus/rest', '@/features/focus/release', '@/features/settings/accountPreferences', '@/features/settings/prefsStore',
  '@/lib/alerts', '@/lib/api', '@/lib/auth', '@/lib/ids', '@/lib/localStore', '@/lib/toast', './widgets']);
const { state } = await import(mock);
let notify: typeof import('./notify.ts');
let accounts: typeof import('../widget/accountLeft.ts');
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
  accounts = await import('../widget/accountLeft.ts');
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
beforeEach(async () => {
  list = [];
  // Someone is signed in again after whatever the test before did.
  Object.assign(state, { disk: new Map(), unreadable: '', shown: [], asked: 0, forgetting: null, renewing: null, cleared: true, launcherFails: false });
  accounts.accountHere();
  await new Promise(setImmediate);
  Object.assign(state, { unreadable: '', granted: true, session: 'me', scheduling: null, alerts: new Map(), log: [], ids: 0, disarmed: 0,
    shown: [], disk: new Map([['dayframe-auth', '{}'], ['dayframe-account', 'me'], ['dayframe-widget', '{"signedIn":true,"tasks":[]}'], ['dayframe-reminder-settings', settings()]]),
    api: { openTasks: async () => [...list], projects: async () => [{ id: 'home', name: 'home' }], completionsSince: async () => [] },
  });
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

test('an answer about the sign-in that never comes holds up no other plan and no sign-out', async () => {
  const milk = task(1, soon(HOUR));
  state.session = new Promise(() => {});
  list = [milk];
  void refresh();
  await new Promise(resolve => setTimeout(resolve, 20));
  await Promise.race([app([milk]), new Promise((_, reject) => setTimeout(() => reject(new Error('stuck')), 1000))]);
  assert.deepEqual(planned(), [alertOf(milk)]);
});

/** A widget with something private on it, and an alert that names it. */
function mine() {
  const milk = task(1, soon(DAY));
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [milk], resolution: { text: 'mine', yesterday: {}, done: [] } }));
  state.alerts.set(alertOf(milk), { identifier: alertOf(milk), content: { title: milk.title } });
  return milk;
}
const nothingLeft = () => {
  assert.deepEqual(JSON.parse(state.disk.get('dayframe-widget')), { signedIn: false, tasks: [] });
  assert.deepEqual([planned(), state.shown.at(-1)], [[], []]);
};

test('a session the server ends while the app is closed leaves nothing of the account, before Android may stop the work', async () => {
  mine();
  state.api.openTasks = async () => { state.disk.delete('dayframe-auth'); throw new Error('401'); };
  let cleared = () => {};
  state.forgetting = new Promise<void>(resolve => { cleared = resolve; });
  let ended = false;
  const work = refresh('Upcoming').then(() => { ended = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  const early = ended;
  cleared();
  await work;
  assert.deepEqual([state.asked, early], [1, false]);
  nothingLeft();
});

test('a session whose end is told only after the work is done is cleared up all the same', async () => {
  mine();
  state.renewing = new Promise<void>(resolve => { setTimeout(() => { state.disk.delete('dayframe-auth'); resolve(); }, 30); });
  await state.widget({ widgetInfo: { widgetName: 'Resolution' }, widgetAction: 'WIDGET_UPDATE', renderWidget: () => {} });
  nothingLeft();
});

test('an answer that never comes holds the work up for seconds, not for ever, and clears nothing', async (t) => {
  const milk = mine();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  state.renewing = new Promise(() => {});
  let ended = false;
  const work = state.widget({ widgetInfo: { widgetName: 'Resolution' }, widgetAction: 'WIDGET_UPDATE', renderWidget: () => {} }).then(() => { ended = true; });
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  assert.equal(ended, false);
  t.mock.timers.tick(10_000);
  await work;
  assert.deepEqual([state.asked, planned()], [0, [alertOf(milk)]]);
});

test('a clearing that was cut off is finished before anything is drawn again, and then only once', async () => {
  mine();
  state.disk.delete('dayframe-auth');
  state.api.openTasks = async () => { throw new Error('401'); };
  await refresh('Upcoming');
  nothingLeft();
  assert.ok(state.shown.every((rows: string[]) => !rows.length));
  assert.deepEqual(state.drawn, []);
  await refresh('Upcoming');
  await state.button({ data: { actionIdentifier: 'none', notification: { request: { identifier: 'x' } } } });
  assert.equal(state.asked, 1);
});

test('what could not be cleared is tried again by the next work, whatever it was', async () => {
  const fail: [() => void, () => void][] = [
    [() => { state.cleared = false; }, () => { state.cleared = true; }],
    [() => { state.launcherFails = true; }, () => { state.launcherFails = false; }],
    [() => { state.unreadable = 'alerts'; }, () => { state.unreadable = ''; }],
  ];
  state.disk.delete('dayframe-auth');
  for (const [breaks, works] of fail) {
    mine();
    breaks();
    await refresh('Upcoming');
    const asked = state.asked;
    works();
    await refresh('Upcoming');
    assert.equal(state.asked, asked + 1);
    nothingLeft();
    await refresh('Upcoming');
    assert.equal(state.asked, asked + 1);
    accounts.accountHere();
  }
});

test('a session that cannot be read, or an offline phone, clears nothing', async () => {
  const milk = mine();
  state.unreadable = 'dayframe-auth';
  state.api.openTasks = async () => { throw new Error('offline'); };
  await refresh('Upcoming');
  assert.deepEqual([state.asked, planned(), state.drawn], [0, [alertOf(milk)], [milk.id]]);
});

test('a button of an alert says nothing of its task to the account that came after', async () => {
  const milk = task(1, soon(-HOUR));
  const repeat = { ...milk, recurrence_rule: 'FREQ=DAILY', due_at: soon(HOUR) };
  Object.assign(state.api, { task: async () => milk, completeTask: async () => {
    await accounts.accountLeft();
    accounts.accountHere();
    return { task: repeat };
  } });
  await state.button({ data: { actionIdentifier: 'complete', notification: { request: { identifier: alertOf(milk) } } } });
  assert.deepEqual([planned(), JSON.parse(state.disk.get('dayframe-widget')).tasks], [[], []]);
});
