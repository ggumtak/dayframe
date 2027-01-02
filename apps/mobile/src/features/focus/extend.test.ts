import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

// The widget's tap handler with the app's own stores and rules; only the disk, the server and Android are replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  const read = async key => { if (state.unreadable === key) throw new Error('SQLITE_BUSY'); return state.disk.get(key) ?? null; };
  const write = async (key, value) => { state.disk.set(key, value); }, remove = async key => { state.disk.delete(key); };
  const native = name => value => { state.android[name] = value; };
  export default { getItem: read, setItem: write, removeItem: remove, multiGet: keys => Promise.all(keys.map(async key => [key, await read(key)])),
    configure: (apps, scopes) => { state.android.choices = { apps, scopes }; }, setFocusUntil: native('block'), setFocusQuietUntil: native('quiet'), setChimes: native('chimes'), setBreakBanners: native('banners'),
    show: native('live'), dismiss: () => { state.android.live = null; } };
  export const recordStorage = { getItem: read, getWhole: read, setItem: write, removeItem: remove };
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) }), accountApi = () => state.api;
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const uuid = () => 'new', widgetStart = (_, begin) => begin();
  const quiet = async () => {}, noop = () => null;
  export { quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, noop as onRecordChange, noop as cancelOccurrence, noop as cancelHabitAlert,
    noop as completeOccurrence, noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as diaryWidget, noop as quickAddWidget, noop as resolutionWidget, noop as todayWidget,
    noop as upcomingWidget };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = { DATE: 'date' },
    AppState = { addEventListener() {} }, Platform = { OS: 'android' }, Appearance = { getColorScheme: () => 'dark' }, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
  export const readPreference = read, useParsedPreference = noop, writePreference = quiet, useSyncExternalStore = noop;
  export const getPermissionsAsync = async () => ({ granted: true });
  export const getAllScheduledNotificationsAsync = async () => {
    const list = Object.entries(state.alerts).map(([key, { at, title, body }]) =>
      ({ identifier: 'dayframe-' + key, content: { title, body }, trigger: { type: 'date', value: at } }));
    await state.waiting?.();
    return list;
  };
  export const scheduleNotificationAsync = async ({ identifier, content, trigger }) => {
    state.alerts[identifier.slice(9)] = { at: trigger.date, title: content.title, body: content.body, ...(content.sound ? { sound: true } : {}) };
  };
  export const cancelScheduledNotificationAsync = async id => { delete state.alerts[id.slice(9)]; };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'expo-notifications', 'react-native', 'react',
  '../../../modules/widget-quick-add', '../../../modules/resolution-wall', '../../../modules/focus-app-guard', '../../../modules/focus-live-notification', '@/features/sync/storage',
  '@/features/settings/accountPreferences', '../meditation/transport', '@/features/reminders/cancel', '@/features/reminders/complete', '@/lib/api', '@/lib/ids', './widgets']);
const { state } = await import(mock);
let tap: (clickAction: string, data?: object) => Promise<void>;
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  const { widgetTaskHandler } = await import('../widget/render.ts');
  tap = (clickAction, clickActionData = { id: 'f' }) => widgetTaskHandler({ widgetInfo: { widgetName: 'Focus' }, widgetAction: 'WIDGET_CLICK',
    clickAction, clickActionData, renderWidget: () => {} } as never);
});

const MIN = 60_000;
let startedAt: number;
const at = (minutes: number) => startedAt + minutes * MIN;
const saved = (key: string) => JSON.parse(state.disk.get(key) ?? 'null');
function beforeRound() {
  startedAt = Date.now() - 10 * MIN;
  const running = { id: 'f', startedAt: new Date(startedAt).toISOString(), plannedSeconds: 1500, taskId: null };
  Object.assign(state, { unreadable: '', waiting: null, api: { finishFocus: async () => {} }, alerts: {}, android: {}, disk: new Map([
    ['dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], focus: { date: '', count: 0, seconds: 0, running } })],
  ]) });
}
beforeEach(beforeRound);

test('two quick taps on +5분 add ten minutes', async () => {
  await Promise.all([tap('EXTEND_FOCUS'), tap('EXTEND_FOCUS')]);
  assert.equal(saved('dayframe-focus-session-mod').extraSeconds, 600);
  assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 2100);
  assert.equal(state.alerts.focus.at, at(35));
});

const MOD = { id: 'f', pausedAt: null, pausedMs: 0, extraSeconds: 0 };
/** What the app leaves behind when it is closed ten minutes into a 25-minute round with a short break. */
async function round({ mode = 'pomodoro', restMinutes = 5, long = false, mod = {}, id = 'f', personal = {}, habits = [] as object[], target = null as object | null, counted = {} } = {}) {
  const prefs = { mode, focusMinutes: 25, timerMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4, autoNextFocus: true };
  state.disk.set('dayframe-focus-meta-v1', JSON.stringify({ active: { id, mode, prefs, ...counted, ...(target ? { targetOverride: { target, linkedAt: new Date().toISOString() } } : {}) }, modes: {}, cut: {} }));
  state.disk.set('dayframe-focus-session-mod', JSON.stringify({ ...MOD, ...mod }));
  state.disk.set('dayframe-personal-prefs-v1', JSON.stringify({ focusQuiet: 'silent', focusQuietBreaks: true, focusSound: 'earphones', ...personal }));
  if (habits.length) state.disk.set('dayframe-widget', JSON.stringify({ ...saved('dayframe-widget'), habits }));
  state.alerts = { focus: { at: at(25), title: '', body: '' },
    ...(restMinutes ? { rest: { at: at(25 + restMinutes), title: (long ? '긴 ' : '') + '휴식이 끝났습니다', body: '다음 집중을 자동으로 시작합니다.' } } : {}) };
  await (await import('./meta.ts')).metaStore.reload();
}
const times = (json: string) => JSON.parse(json).map((item: { at: number }) => item.at);

test('+5분 with the app closed moves blocking, quiet time, chimes, banners and the notification with the end', async () => {
  await round();
  for (const end of [30, 35]) {
    await tap('EXTEND_FOCUS');
    assert.deepEqual([state.android.block, state.android.quiet], [at(end + 5), at(end + 7)]);
    assert.deepEqual([times(state.android.chimes), times(state.android.banners)], [[at(end), at(end + 5)], [at(end), at(end + 5)]]);
    assert.equal(state.android.live.targetEpochMs, at(end));
    assert.deepEqual([state.alerts.focus.at, state.alerts.rest.at], [at(end), at(end + 5)]);
  }
});

test('+5분 with the app closed moves what follows the round along, as far as the app knew it', async () => {
  const shown = () => (state.android.live.next ?? '').split('\n').filter(Boolean).map((line: string) => line.split(',').slice(0, 2).join(' '));
  await round();
  await tap('EXTEND_FOCUS');
  assert.deepEqual(shown(), [`break ${at(35)}`]);
  beforeRound();
  await round({ counted: { done: 1, remainingRounds: 2, totalRounds: 3 } });
  await tap('EXTEND_FOCUS');
  assert.deepEqual(shown(), [`break ${at(35)}`, `focus ${at(60)}`]);
  beforeRound();
  await round({ restMinutes: 0, counted: { done: 1, remainingRounds: 1, totalRounds: 3 } });
  await tap('EXTEND_FOCUS');
  assert.deepEqual(shown(), []);
});

test('a break that is long, over or unknown never lengthens the block', async () => {
  for (const rest of [{ restMinutes: 15, long: true }, { restMinutes: 0 }, { restMinutes: 9 }]) {
    state.android = {};
    beforeRound();
    await round(rest);
    await tap('EXTEND_FOCUS');
    assert.equal(state.android.block, at(30));
  }
});

test('only a pomodoro blocks apps, and a session the app wrote nothing about is left as it is', async () => {
  await round({ mode: 'timer', restMinutes: 0 });
  await tap('EXTEND_FOCUS');
  assert.deepEqual([state.android.block, state.android.banners, state.android.live.targetEpochMs], [0, '[]', at(30)]);
  beforeRound();
  state.android = {};
  await round({ id: 'another' });
  await tap('EXTEND_FOCUS');
  assert.deepEqual(state.android, {});
  assert.equal(state.alerts.focus.at, at(30));
});

test('a paused round keeps the end of its pause', async () => {
  const pausedAt = at(8);
  await round({ mod: { pausedAt } });
  state.alerts = {};
  await tap('EXTEND_FOCUS');
  assert.deepEqual([state.android.block, state.android.quiet, state.android.banners], [pausedAt + 60 * MIN, pausedAt + 60 * MIN, '[]']);
  assert.equal(state.android.live.phase, 'paused');
  assert.deepEqual(state.alerts, {});
});

test('settings that cannot be read, and an alert at another time, leave Android as it is', async () => {
  await round();
  state.unreadable = 'dayframe-personal-prefs-v1';
  await tap('EXTEND_FOCUS');
  assert.deepEqual(state.android, {});
  state.unreadable = '';
  beforeRound();
  await round();
  state.alerts.focus.at = at(40);
  await tap('EXTEND_FOCUS');
  assert.deepEqual(state.android, {});
});

test('while the app is open its own timer hands the new end to Android', async () => {
  const { onExternalChange } = await import('../widget/events.ts');
  const close = onExternalChange(() => {});
  await round();
  await tap('EXTEND_FOCUS');
  close();
  assert.deepEqual(state.android, {});
  assert.deepEqual([state.alerts.focus.at, state.alerts.rest.at], [at(30), at(35)]);
});

test('the notification keeps the name of what the session is for', async () => {
  await round({ habits: [{ id: 'h', name: '독서' }], target: { kind: 'habit', id: 'h' } });
  await tap('EXTEND_FOCUS');
  assert.equal(state.android.live.title, '독서');
});

/** One tap on ▶ of a widget: the start is on the server at `state.sent`. */
async function start(minutes = 50, { mode = 'pomodoro', personal = {} } = {}) {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], focus: { date: '', count: 0, seconds: 0, running: null } }));
  state.disk.set('dayframe-focus-prefs', JSON.stringify({ mode }));
  state.disk.set('dayframe-personal-prefs-v1', JSON.stringify({ focusQuiet: 'silent', focusSound: 'earphones', ...personal }));
  state.disk.set('dayframe-focus-guard-v1', JSON.stringify({ apps: ['com.google.android.youtube'], scopes: ['pomodoro'] }));
  state.disk.set('dayframe-focus-meta-v1', JSON.stringify({ active: null, modes: { old: 'timer' }, cut: { old: true } }));
  await (await import('./meta.ts')).metaStore.reload();
  await (await import('../focusGuard/settings.ts')).guardSettings.reload();
  state.api = { ...state.api, startFocus: async (vars: { started_at: string }) => { state.sent = Date.parse(vars.started_at); } };
  await tap('START_FOCUS', { minutes });
  return (end: number) => state.sent + end * MIN;
}

test('a session started from a widget with the app closed blocks apps until its end', async () => {
  const ends = await start();
  assert.deepEqual([state.android.block, state.android.quiet, times(state.android.chimes)], [ends(50), ends(50), [ends(50)]]);
  // No break is promised: nobody knows here whether a long one is due.
  assert.equal(state.android.banners, '[]');
  assert.deepEqual(state.android.choices, { apps: ['com.google.android.youtube'], scopes: ['pomodoro'] });
  assert.equal(state.android.live.targetEpochMs, ends(50));
  assert.equal(state.alerts.focus.at, ends(50));
  const meta = saved('dayframe-focus-meta-v1');
  assert.deepEqual([meta.active.id, meta.active.mode, meta.modes, meta.cut], ['new', 'pomodoro', { old: 'timer', new: 'pomodoro' }, { old: true }]);
  await tap('EXTEND_FOCUS', { id: 'new' });
  assert.deepEqual([state.android.block, state.alerts.focus.at], [ends(55), ends(55)]);
});

test('a widget start takes the mode the app would, and leaves an open app to do it', async () => {
  await start(25, { mode: 'timer' });
  assert.equal(state.android.block, 0);
  assert.equal(saved('dayframe-focus-meta-v1').active.mode, 'timer');
  beforeRound();
  const { onExternalChange } = await import('../widget/events.ts');
  const close = onExternalChange(() => {});
  await start();
  close();
  assert.deepEqual(state.android, {});
  assert.equal(saved('dayframe-focus-meta-v1').active, null);
});

test('a widget start whose settings cannot be read still runs with its alert', async () => {
  state.unreadable = 'dayframe-personal-prefs-v1';
  const ends = await start();
  assert.deepEqual([state.android, state.alerts.focus.at], [{}, ends(50)]);
});

// Last: the app never uses an ended session's id again.
test('a +5분 still being worked out when the session ends sets nothing for it', async () => {
  await round();
  let stopped: Promise<void> | undefined;
  state.waiting = async () => {
    // The first tap has read the alerts of a running session; the whole stop comes in before it goes on.
    state.waiting = null;
    stopped = tap('STOP_FOCUS');
    await stopped;
  };
  await tap('EXTEND_FOCUS');
  assert.ok(stopped);
  assert.deepEqual(state.alerts, {});
  assert.deepEqual(state.android, { block: 0, quiet: 0, chimes: '[]', banners: '[]', live: null });
});
