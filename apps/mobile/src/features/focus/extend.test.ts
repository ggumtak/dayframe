import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

// The widget's tap handler with the app's own stores and rules; only the disk, the server and Android are replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  const read = async key => { if (state.unreadable === key) throw new Error('SQLITE_BUSY'); return state.disk.get(key) ?? null; };
  const write = async (key, value) => {
    if (state.unwritable === key) throw new Error('busy');
    state.disk.set(key, value);
  }, remove = async key => { state.disk.delete(key); };
  const native = name => value => { state.android[name] = value; };
  export default { getItem: read, setItem: write, removeItem: remove, multiGet: async keys => {
      if (keys.includes('dayframe-theme')) await state.readSettings?.();
      return Promise.all(keys.map(async key => [key, await read(key)]));
    },
    configure: (apps, scopes) => { state.android.choices = { apps, scopes }; }, setFocusUntil: native('block'), setFocusQuietUntil: native('quiet'), setChimes: native('chimes'), setBreakBanners: native('banners'),
    show: native('live'), dismiss: () => { state.android.live = null; } };
  export const recordStorage = { getItem: read, getWhole: read, setItem: write, removeItem: remove };
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) }), accountApi = () => state.api;
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const uuid = () => 'new', widgetStart = (_, begin) => begin();
  const quiet = async () => {}, noop = () => null;
  export { quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, noop as onRecordChange, noop as cancelOccurrence, noop as cancelHabitAlert,
    noop as completeOccurrence, noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as quickAddWidget, noop as todayWidget,
    noop as upcomingWidget };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = { DATE: 'date' },
    AppState = { addEventListener() {} }, Platform = { OS: 'android' }, Appearance = { getColorScheme: () => 'dark' }, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
  export const readPreference = read, useParsedPreference = noop, writePreference = quiet, useSyncExternalStore = noop;
  export const getPermissionsAsync = async () => ({ granted: true });
  export const getAllScheduledNotificationsAsync = async () => {
    const list = Object.entries(state.alerts).map(([key, { at, title, body }]) =>
      ({ identifier: 'dayframe-' + key, content: { title, body }, trigger: { type: 'date', value: at } }));
    await state.waiting?.();
    return state.requests ?? list;
  };
  export const scheduleNotificationAsync = async ({ identifier, content, trigger }) => {
    state.alerts[identifier.slice(9)] = { at: trigger.date, title: content.title, body: content.body, ...(content.sound ? { sound: true } : {}) };
  };
  export const cancelScheduledNotificationAsync = async id => { delete state.alerts[id.slice(9)]; };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'expo-notifications', 'react-native', 'react',
  '../../../modules/widget-quick-add', '../../../modules/focus-app-guard', '../../../modules/focus-live-notification', '@/features/sync/storage',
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
  Object.assign(state, { unreadable: '', unwritable: '', waiting: null, requests: null, readSettings: null, api: { finishFocus: async () => {} }, alerts: {}, android: {}, disk: new Map([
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
async function round({ mode = 'pomodoro', restMinutes = 5, long = false, mod = {}, id = 'f', personal = {}, habits = [] as object[], target = null as object | null } = {}) {
  const prefs = { mode, focusMinutes: 25, timerMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4, autoNextFocus: true };
  state.disk.set('dayframe-focus-meta-v1', JSON.stringify({ active: { id, mode, prefs, ...(target ? { targetOverride: { target, linkedAt: new Date().toISOString() } } : {}) }, modes: {}, cut: {} }));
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
  assert.equal(saved('dayframe-widget').focus.running.paused, true);
  assert.deepEqual(state.alerts, {});
});

for (const action of ['EXTEND_FOCUS', 'STOP_FOCUS', 'COMPLETE_FOCUS', 'START_FOCUS']) {
  test(action + ' cannot discard pause time if reading it fails', async () => {
    const key = 'dayframe-focus-session-mod';
    await round({ mod: { pausedAt: at(3), extraSeconds: 300 } });
    const widget = saved('dayframe-widget');
    widget.focus.running.startedAt = new Date(Date.now() - (action === 'START_FOCUS' ? 40 : 10) * MIN).toISOString();
    widget.focus.running.plannedSeconds = 1800;
    state.disk.set('dayframe-widget', JSON.stringify(widget));
    const original = saved(key);
    const actions: string[] = [];
    state.api.finishFocus = async () => { actions.push('finish'); };
    state.api.startFocus = async () => { actions.push('start'); };
    state.unreadable = key;
    await tap(action);
    assert.deepEqual([actions, saved(key), saved('dayframe-widget').focus.running], [[], original, widget.focus.running]);
  });
}

for (const action of ['EXTEND_FOCUS', 'STOP_FOCUS', 'COMPLETE_FOCUS']) {
  test(action + ' on a stale widget cannot overwrite a replacement timer’s pause', async () => {
    const key = 'dayframe-focus-session-mod';
    await round({ id: 'next', mod: { id: 'next', pausedAt: at(8) } });
    const original = saved(key);
    let finishes = 0;
    state.api.finishFocus = async () => { finishes++; };
    await tap(action);
    assert.deepEqual([saved(key), finishes], [original, 0]);
  });
}

test('a failed extension write leaves the previous widget and alarm deadline in place', async () => {
  await round();
  state.unwritable = 'dayframe-focus-session-mod';
  await tap('EXTEND_FOCUS');
  assert.deepEqual([saved('dayframe-widget').focus.running.plannedSeconds, state.alerts.focus.at, state.android], [1500, at(25), {}]);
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
  const previous = structuredClone(state.alerts);
  await tap('EXTEND_FOCUS');
  assert.deepEqual(state.android, {});
  assert.deepEqual(state.alerts, previous);
  assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 1500);
});

test('an incomplete scheduled request cannot hide a known break when the widget extends a timer', async () => {
  await round();
  state.requests = [
    { identifier: 'dayframe-focus', trigger: { value: at(25) }, content: null },
    { identifier: 'dayframe-rest', trigger: { value: at(30) }, content: state.alerts.rest },
  ];
  await tap('EXTEND_FOCUS');
  assert.equal(state.alerts.rest?.at, at(35));
});

test('a null alarm row cannot hide the focus and break deadlines', async () => {
  await round();
  state.requests = [
    null,
    { identifier: 'dayframe-focus', trigger: { value: at(25) }, content: state.alerts.focus },
    { identifier: 'dayframe-rest', trigger: { value: at(30) }, content: state.alerts.rest },
  ];
  await tap('EXTEND_FOCUS');
  assert.deepEqual([state.alerts.focus?.at, state.alerts.rest?.at], [at(30), at(35)]);
});

for (const key of ['focus', 'rest']) {
  test('an unreadable trigger on a known ' + key + ' alert leaves the widget and both alarms unchanged', async () => {
    await round();
    state.requests = Object.entries(state.alerts).map(([kind, alarm]) => ({
      identifier: 'dayframe-' + kind, trigger: key === kind ? null : { value: (alarm as { at: number }).at }, content: alarm,
    }));
    const before = structuredClone(state.alerts);
    await tap('EXTEND_FOCUS');
    assert.deepEqual(state.alerts, before);
    assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 1500);
  });
}

test('a missing habit row cannot stop a widget extension after the new duration is saved', async () => {
  await round({ habits: [null as never, { id: 'h', name: 'reading' }], target: { kind: 'habit', id: 'h' } });
  await tap('EXTEND_FOCUS');
  assert.deepEqual([state.android.live?.title, state.alerts.focus.at, state.alerts.rest.at], ['reading', at(30), at(35)]);
});

test('an unrepresentable extension cannot displace an active focus or break alarm', async () => {
  await round();
  const before = structuredClone(state.alerts);
  await tap('EXTEND_FOCUS', { id: 'f', addSeconds: 1e14 });
  assert.deepEqual(state.alerts, before);
  assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 1500);
});

test('an unknown timer start cannot be extended even when there are no native alarms', async () => {
  await round();
  const current = saved('dayframe-widget');
  current.focus.running.startedAt = 'not a timestamp';
  state.disk.set('dayframe-widget', JSON.stringify(current));
  state.alerts = {};
  await tap('EXTEND_FOCUS');
  assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 1500);
});

test('a failed alarm read cannot cancel an unknown break or replace another focus alert', async () => {
  await round();
  state.alerts.focus.at = at(40);
  const original = structuredClone(state.alerts);
  state.waiting = async () => { throw Error('unavailable'); };
  await tap('EXTEND_FOCUS');
  assert.deepEqual(state.alerts, original);
  assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 1500);
});

test('an expired widget button cannot restart an elapsed timer with five more minutes', async () => {
  await round();
  const current = saved('dayframe-widget');
  current.focus.running.startedAt = new Date(Date.now() - 26 * MIN).toISOString();
  state.disk.set('dayframe-widget', JSON.stringify(current));
  state.alerts = {};
  await tap('EXTEND_FOCUS');
  assert.deepEqual([state.alerts, saved('dayframe-widget').focus.running.plannedSeconds], [{}, 1500]);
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

test('a start answered after sign-out cannot install alerts or a session in the widget', async () => {
  const { saveWidget } = await import('../widget/render.ts');
  state.api.startFocus = () => saveWidget(null);
  await tap('START_FOCUS', { minutes: 25 });
  const widget = saved('dayframe-widget');
  assert.deepEqual([widget.signedIn, widget.focus?.running?.id, state.alerts, state.android], [false, undefined, {}, {}]);
});

test('a finish answered after sign-out cannot dismiss the next account’s alerts', async () => {
  const { saveWidget } = await import('../widget/render.ts');
  await round();
  const original = structuredClone(state.alerts);
  state.api.finishFocus = () => saveWidget(null);
  await tap('COMPLETE_FOCUS');
  assert.deepEqual([state.alerts, state.android], [original, {}]);
});

test('stopping during a widget start cannot put its finish alert back', async () => {
  state.readSettings = async () => { await tap('STOP_FOCUS', { id: 'new' }); };
  await start();
  assert.equal(saved('dayframe-widget').focus.running, null);
  assert.deepEqual(state.alerts, {});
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

for (const [elapsed, paused] of [[59, false], [60, false], [25, true]] as const) {
  test('completing with ' + elapsed + ' net seconds on the widget follows the one-minute minimum', async t => {
    const now = Date.parse('2026-12-22T03:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now });
    const id = 'timer-' + elapsed;
    const start = now - (paused ? 600 : elapsed) * 1000;
    const widget = saved('dayframe-widget');
    Object.assign(widget.focus.running, { id, startedAt: new Date(start).toISOString() });
    state.disk.set('dayframe-widget', JSON.stringify(widget));
    if (paused) state.disk.set('dayframe-focus-session-mod', JSON.stringify({ ...MOD, id, pausedAt: start + elapsed * 1000 }));
    const sent: string[] = [];
    state.api.finishFocus = async (_: string, body: { status: string }) => { sent.push(body.status); };
    await tap('COMPLETE_FOCUS', { id });
    const { count, seconds } = saved('dayframe-widget').focus;
    assert.deepEqual([sent, count, seconds], elapsed < 60 ? [['cancelled'], 0, 0] : [['completed'], 1, 60]);
  });
}

for (const value of [[], { ...MOD, pausedAt: 'unknown' }, { ...MOD, pausedMs: -60_000 }]) {
  test('a damaged pause cannot turn into an unpaused completion ' + JSON.stringify(value), async () => {
    const raw = JSON.stringify(value);
    const key = 'dayframe-focus-session-mod';
    state.disk.set(key, raw);
    let sent = 0;
    state.api.finishFocus = async () => { sent++; };
    await tap('COMPLETE_FOCUS');
    assert.deepEqual([sent, state.disk.get(key)], [0, raw]);
  });
}
