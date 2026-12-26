import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import { after, before, beforeEach, test } from 'node:test';

// The widget's tap handler with the app's own stores and rules; only the disk, the server and Android are replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  const read = async key => { await state.read?.(key); if (state.unreadable === key) throw new Error('SQLITE_BUSY'); return state.disk.get(key) ?? null; };
  const write = async (key, value) => {
    await state.write?.(key);
    if (state.unwritable === key) throw new Error('busy');
    state.disk.set(key, value);
  }, remove = async key => { state.disk.delete(key); state.removed?.(key); };
  const native = name => value => { state.android[name] = value; };
  export default { getItem: read, setItem: write, removeItem: remove, multiGet: async keys => {
      if (keys.includes('dayframe-theme')) await state.readSettings?.();
      return Promise.all(keys.map(async key => [key, await read(key)]));
    },
    multiSet: entries => Promise.all(entries.map(([key,value]) => write(key,value))), multiRemove: keys => Promise.all(keys.map(remove)),
    getAllKeys: async () => [...state.disk.keys()],
    configure: (apps, scopes) => { state.android.choices = { apps, scopes }; }, setFocusUntil: native('block'), setFocusQuietUntil: native('quiet'), setChimes: native('chimes'), setBreakBanners: native('banners'),
    show: native('live'), dismiss: () => { state.android.live = null; } };
  export const auth = { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) };
  export const accessToken = async () => 'me', refreshedToken = accessToken;
  export const apiBase = 'https://test.invalid', env = { supabaseUrl: apiBase, supabaseKey: 'test' };
  export const randomUUID = () => state.id, audio = { available: true, call: async () => ({}) };
  const quiet = async () => {}, noop = () => null;
  export { quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, quiet as dismissNotificationAsync,
    noop as FlexWidget, noop as ListWidget, noop as SvgWidget, noop as TextWidget };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = { DATE: 'date' },
    AppState = { addEventListener() {} }, Platform = { OS: 'android' }, Appearance = { getColorScheme: () => 'dark' }, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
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
  export const cancelScheduledNotificationAsync = async id => { await state.cancel?.(id); delete state.alerts[id.slice(9)]; };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'expo-notifications', 'react-native',
  '../../../modules/widget-quick-add', '../../../modules/focus-app-guard', '../../../modules/focus-live-notification', '../../../modules/meditation-audio',
  'expo-crypto', './auth', '../../lib/auth', '@/lib/auth', './env', '@/lib/env']);
const { state } = await import(mock);
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });
globalThis.fetch = async (input, init) => {
  const [, resource, id, action, date] = new URL(String(input)).pathname.split('/');
  const body = init?.body && JSON.parse(String(init.body));
  if (resource === 'habits' && action === 'logs') await state.api.setHabitLog(id, date, body);
  else if (resource !== 'focus-sessions') throw Error('Unexpected request ' + input);
  else if (action === 'finish') await state.api.finishFocus(id, body);
  else await state.api.startFocus(body);
  return new Response('{}');
};
let tap: (clickAction: string, data?: object) => Promise<void>;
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
  Object.assign(state, { id: 'new', read: null, write: null, removed: null, cancel: null, unreadable: '', unwritable: '', waiting: null, requests: null, readSettings: null, api: { finishFocus: async () => {} }, alerts: {}, android: {}, disk: new Map([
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

const widgetKey = 'dayframe-widget', modKey = 'dayframe-focus-session-mod';
const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));

// A new id for each round, as a delayed +5 cannot be applied to the last session ended.
async function running(id: string, options: Parameters<typeof round>[0] = {}) {
  const widget = saved(widgetKey);
  widget.focus.running.id = id;
  state.disk.set(widgetKey, JSON.stringify(widget));
  await round({ ...options, id, mod: { id, ...options.mod } });
}

test('2b.2 / 2c.2 pausing while the widget saves +5 excludes the entire pause from the record', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: at(10) });
  const id = 'paused', { setFocusSessionMod } = await import('./prefs.ts');
  await running(id);
  const pausedAt = Date.now();
  state.write = (key: string) => {
    if (key !== modKey) return;
    state.write = null;
    setFocusSessionMod({ ...MOD, id, pausedAt, extraSeconds: 300 });
  };
  await tap('EXTEND_FOCUS', { id });
  t.mock.timers.tick(13 * MIN);
  let seconds = 0;
  state.api.finishFocus = (_: string, body: { ended_at: string }) => { seconds = (Date.parse(body.ended_at) - startedAt) / 1000; };
  await tap('COMPLETE_FOCUS', { id });
  assert.equal(seconds, 600);
});

test('2c.3 an original break armed during +5 persistence moves with the round and still rings', async () => {
  const id = 'break';
  await running(id, { personal: { focusSound: 'alert' } });
  const rest = state.alerts.rest;
  delete state.alerts.rest;
  state.write = (key: string) => { if (key === modKey) state.alerts.rest = rest; };
  await tap('EXTEND_FOCUS', { id });
  assert.deepEqual([state.alerts.focus.at, state.alerts.rest?.at, state.alerts.rest?.sound], [at(30), at(35), true]);
});

test('2c.7 a +5 after a restart between snapshot and alarm updates repairs the old alarm', async () => {
  const id = 'restart';
  await running(id, { mod: { extraSeconds: 300 }, restMinutes: 0 });
  const widget = saved(widgetKey);
  widget.focus.running.plannedSeconds = 1800;
  state.disk.set(widgetKey, JSON.stringify(widget));
  await tap('EXTEND_FOCUS', { id });
  assert.deepEqual([saved(widgetKey).focus.running.plannedSeconds, state.alerts.focus.at], [2100, at(35)]);
});

for (const action of ['COMPLETE_FOCUS', 'START_FOCUS']) {
  test('2b.8 a previous timer’s modifier cannot prevent ' + action, async () => {
    const id = 'replacement-' + action;
    await running(id, { mod: { id: 'old', extraSeconds: 300 } });
    const sent: string[] = [];
    state.api.finishFocus = (ended: string) => sent.push(ended);
    state.api.startFocus = () => sent.push('started');
    if (action === 'START_FOCUS') {
      const widget = saved(widgetKey);
      widget.focus.running.startedAt = new Date(at(-30)).toISOString();
      state.disk.set(widgetKey, JSON.stringify(widget));
    }
    await tap(action, { id, minutes: 25 });
    assert.deepEqual(sent, action === 'START_FOCUS' ? [id, 'started'] : [id]);
  });
}

for (const action of ['STOP_FOCUS', 'COMPLETE_FOCUS']) {
  test('2b.9 a failed widget read after ' + action + ' cannot leave the guard or alarms on', async () => {
    const id = 'cleanup-' + action;
    await running(id);
    state.api.finishFocus = () => {
      state.read = (key: string) => {
        if (key !== widgetKey) return;
        state.read = null;
        throw Error('busy');
      };
    };
    await tap(action, { id });
    assert.deepEqual([state.alerts, state.android.block, state.android.quiet], [{}, 0, 0]);
  });
}

test('2b.10 the completed four minutes are on disk by the time the pause is cleared', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T03:00:00Z') });
  beforeRound();
  const id = 'interrupted';
  await running(id, { mod: { pausedAt: at(4) } });
  let atRemoval;
  state.removed = (key: string) => { if (key === modKey) atRemoval ??= saved(widgetKey).focus; };
  await tap('COMPLETE_FOCUS', { id });
  assert.deepEqual(atRemoval, { date: '2026-12-21', count: 1, seconds: 240, running: null });
});

test('2b.12 stalled native cancellation cannot hold up another tap or sign-out', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T03:00:00Z') });
  beforeRound();
  const id = 'held', { saveWidget } = await import('../widget/render.ts');
  await running(id, { habits: [{ id: 'h', timezone: 'Asia/Seoul', cadence: 'daily', target: 1,
    date: '2026-12-21', todayCount: 0, progress: 0, verified: true }] });
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  state.cancel = (key: string) => { if (key === 'dayframe-focus') { started.resolve(); return release.promise; } };
  let writes = 0;
  state.api.setHabitLog = () => { writes++; };
  const finishing = tap('COMPLETE_FOCUS', { id });
  await started.promise;
  const checking = tap('HABIT', { id: 'h' });
  await nextTurn();
  const signingOut = saveWidget(null);
  await nextTurn();
  const beforeRelease = [writes, saved(widgetKey).signedIn];
  release.resolve();
  await Promise.all([finishing, checking, signingOut]);
  assert.deepEqual(beforeRelease, [1, false]);
});

for (const action of ['STOP_FOCUS', 'COMPLETE_FOCUS']) {
  test(action + ' cannot erase the next account’s saved pause or break alarm while cancellation is pending', async () => {
    const { saveWidget } = await import('../widget/render.ts');
    const { setFocusSessionMod } = await import('./prefs.ts');
    const id = 'sign-out-' + action;
    await running(id);
    const replacement = { ...MOD, id: 'other-account', pausedAt: Date.now() };
    state.cancel = async (key: string) => {
      if (key !== 'dayframe-focus') return;
      await saveWidget(null);
      setFocusSessionMod(replacement);
      await nextTurn();
      state.alerts.rest = { at: at(35) };
    };
    await tap(action, { id });
    assert.deepEqual(saved(modKey), replacement);
    assert.equal(state.alerts.rest?.at, at(35));
  });
}

test('2b.13 Quick Add can start a timer before the first snapshot', async () => {
  state.disk.delete(widgetKey);
  state.id = 'first';
  let end = 0;
  state.api.startFocus = (body: { started_at: string }) => { end = Date.parse(body.started_at) + 25 * MIN; };
  await tap('START_FOCUS', { minutes: 25 });
  assert.ok(end);
  assert.deepEqual([saved(widgetKey).focus.running.id, state.alerts.focus.at], ['first', end]);
});

test('2c.6 retrying a failed +5 disk save leaves the same deadline on all three surfaces', async () => {
  const id = 'retry', storage = await import('../sync/storage.ts');
  await running(id);
  await storage.bindRecords('me', 'me');
  try {
    state.unwritable = modKey;
    await tap('EXTEND_FOCUS', { id });
    assert.equal(saved(modKey).extraSeconds, 0);
    state.unwritable = '';
    await storage.retryFailedSaves('me');
    assert.deepEqual([saved(modKey).extraSeconds, saved(widgetKey).focus.running.plannedSeconds, state.alerts.focus.at],
      [300, 1800, at(30)]);
  } finally {
    state.unwritable = '';
    await storage.detachRecords('me');
  }
});
