import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test, type TestContext } from 'node:test';
import { act, createElement, type FunctionComponent } from 'react';
import { createRoot } from 'react-dom/client';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import ts from 'typescript';

// Mount the app's effects with React and its real query client. Android, the disk and the HTTP boundary are in memory.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = { disk: new Map(), zone: 'Asia/Seoul' };
  const noop = () => null, quiet = async () => {}, sub = () => ({ remove() {} });
  const events = new Set();
  export const AppState = { currentState: 'active',
    addEventListener: (_, fn) => { events.add(fn); return { remove: () => events.delete(fn) }; },
    emit: value => { AppState.currentState = value; for (const fn of [...events]) fn(value); } };
  const get = async key => { await state.read?.(key); return state.disk.get(key) ?? null; };
  const set = async (key, value) => {
    await state.write?.(key);
    if (key === 'dayframe-widget') state.snapshots++;
    state.disk.set(key, value);
  };
  const remove = async key => { state.disk.delete(key); };
  export default {
    getItem: get, setItem: set, removeItem: remove, getAllKeys: async () => [...state.disk.keys()],
    multiGet: keys => Promise.all(keys.map(async key => [key, await get(key)])),
    multiSet: rows => Promise.all(rows.map(([key,value]) => set(key,value))), multiRemove: keys => Promise.all(keys.map(remove)),
    configure: noop, setFocusUntil: noop,
    routineDrain: () => '[]', routinePending: () => JSON.stringify(state.native), routineAck: n => state.native.splice(0, n),
    addEventListener: () => noop, addListener: (name, fn) => { state[name] = fn; return { remove: () => delete state[name] }; },
    dismiss: () => { state.dismissed++; }, show: value => { if (state.granted) state.shown.push(value); },
  };
  export const AUTH_STORAGE_KEY = 'auth', auth = {
    getSession: async () => ({ data: { session: { user: { id: state.user } } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  };
  export const accessToken = async () => state.user, refreshedToken = accessToken;
  export const apiBase = 'https://test.invalid', env = { supabaseUrl: apiBase, supabaseKey: 'test' }, isConfigured = true;
  export const randomUUID = () => 'dddddddd-0000-4000-8000-' + String(++state.ids).padStart(12, '0');
  export const Platform = { OS: 'android', Version: 36, select: choices => choices.android ?? choices.default },
    Appearance = { getColorScheme: () => 'dark' }, getCalendars = () => [{ timeZone: state.zone }],
    StyleSheet = { create: Object, hairlineWidth: 1 }, useColorScheme = () => 'dark', Linking = {}, router = {};
  export const getPermissionsAsync = async () => ({ granted: state.granted, canAskAgain: true });
  export const getAllScheduledNotificationsAsync = async () => [...state.alarms.values()];
  export const scheduleNotificationAsync = async request => {
    state.attempts++;
    if (state.reject) throw Error('unavailable');
    state.alarms.set(request.identifier, request);
  };
  export const cancelScheduledNotificationAsync = async id => { state.cancelled++; state.alarms.delete(id); };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {};
  noop.duration = () => noop;
  export const Easing = { out: noop, in: noop, inOut: noop };
  export const audio = { available: false, subscribe: sub, stopPreview: quiet };
  export { noop as useReducedMotion, noop as Defs, noop as Ellipse, noop as G, noop as LinearGradient,
    noop as Path, noop as Stop, noop as FadeInDown, noop as FadeOutDown, noop as Keyboard, noop as useFocusEffect,
    noop as HardwareKeyScope, noop as useNavigation, noop as BackHandler, noop as Rect, noop as TextInput,
    noop as ZoomIn, noop as usePathname, noop as File, noop as Paths, noop as openApplication,
    quiet as selectionAsync, quiet as activateKeepAwakeAsync, quiet as deactivateKeepAwake, sub as addNotificationResponseReceivedListener, noop as getLastNotificationResponse,
    quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, quiet as setNotificationCategoryAsync,
    quiet as registerTaskAsync, quiet as dismissNotificationAsync, noop as setNotificationHandler,
    noop as FlexWidget, noop as ListWidget, noop as SvgWidget, noop as TextWidget,
    noop as ActivityIndicator, noop as KeyboardAvoidingView, noop as Modal, noop as Pressable, noop as ScrollView,
    noop as Switch, noop as Text, noop as View, noop as useWindowDimensions, noop as useSafeAreaInsets,
    noop as Gesture, noop as GestureDetector, noop as GestureHandlerRootView, noop as cancelAnimation, noop as Extrapolation,
    noop as interpolate, noop as useAnimatedStyle, noop as useDerivedValue, noop as useSharedValue, noop as withRepeat,
    noop as withSequence, noop as withSpring, noop as withTiming, noop as FadeInUp, noop as FadeOutUp, noop as FadeIn,
    noop as FadeOut, noop as LinearTransition, noop as Circle, noop as useSegments };
`);
const { state, AppState, Platform, audio } = await import(mock);
const src = new URL('../../', import.meta.url).href;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (/^(?:@?react-native|@expo\/|expo-)/.test(name) || name.includes('/modules/')
      || ['@/lib/auth', '../../lib/auth', './auth', '@/lib/env', './env'].includes(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/') || name.startsWith('.')) {
      const path = name.startsWith('@/') ? src + name.slice(2) : new URL(name, context.parentURL).href;
      for (const suffix of ['.ts', '.tsx', '/index.ts', '/index.tsx', '']) {
        if (existsSync(new URL(path + suffix))) return next(path + suffix, context);
      }
    }
    return next(name, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
Object.assign(globalThis, { __DEV__: false });
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const path = new URL(String(input)).pathname;
  const body = init?.body && JSON.parse(String(init.body));
  state.calls.push({ path, body, user: state.user });
  await state.request?.(path);
  if (path === '/rest/v1/habit_logs') return new Response(JSON.stringify(state.history));
  if (path === '/rest/v1/task_tags' || path === '/rest/v1/tasks_with_kind') return new Response('[]');
  if (init?.method === 'POST' || init?.method === 'PUT') return new Response('{}');
  return new Response(JSON.stringify({ items: [], nextOffset: null }));
};

const { queryClient, setClaimedAccount } = await import('../../data/client.ts');
const defaults = queryClient.getDefaultOptions();
queryClient.setDefaultOptions({ queries: { ...defaults.queries, gcTime: Infinity }, mutations: { ...defaults.mutations, gcTime: Infinity } });
const { keys } = await import('../../data/keys.ts');
const { bindPreferences, unbindPreferences } = await import('../settings/accountPreferences.ts');
const { refreshDeviceTimeZone } = await import('../../lib/dates.ts');
const { BackgroundSync } = await import('./BackgroundSync.tsx');
const { useRoutineReconcile, ROUTINE_PENDING_KEY } = await import('../routineRun/useRoutineReconcile.ts');
const { getTodayPomodoroProgress, pomodoroProgressStore } = await import('../routineRun/pomodoroProgress.ts');

const { FocusLiveNotificationBridge } = await import('../focus/FocusLiveTopBar.tsx');
const { FocusRuntimeProvider } = await import('../focus/runtime.tsx');

// No visible UI. ReactDOM needs just a host for the null-rendering components.
const win = { HTMLIFrameElement: class {} };
const document = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
Object.assign(globalThis, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
let root: ReturnType<typeof createRoot> | undefined;
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
async function mount(Component: FunctionComponent) {
  root = createRoot({ nodeType: 1, ownerDocument: document, tagName: 'DIV', addEventListener() {} } as never);
  await act(async () => root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Component))));
  await act(settle);
}
async function unmount() {
  await act(async () => root?.unmount());
  root = undefined;
}
const habit = { id: 'read', name: 'Read', cadence: 'daily', target_count: 1, timezone: 'Asia/Seoul', start_date: '2026-01-01', archived_at: null };
const now = Date.parse('2026-12-21T14:59:30Z');
beforeEach(async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now });
  Object.assign(state, { disk: new Map(), zone: 'Asia/Seoul', user: 'A', calls: [], history: [], ids: 0, native: [], read: null, write: null, request: null, snapshots: 0,
    attempts: 0, cancelled: 0, alarms: new Map(), reject: false, granted: true, shown: [], dismissed: 0 });
  audio.available = false;
  refreshDeviceTimeZone();
  AppState.emit('active');
  onlineManager.setOnline(true);
  setClaimedAccount(state.user);
  await pomodoroProgressStore.reset();
  queryClient.setQueryData(keys.habits, [habit]);
});
afterEach(async () => {
  await unmount();
  queryClient.clear();
  unbindPreferences();
});
after(() => {
  globalThis.fetch = originalFetch;
  hooks.deregister();
});
function Routine() {
  useRoutineReconcile();
  return null;
}

const liveBridge = () => createElement(FocusRuntimeProvider, null, createElement(FocusLiveNotificationBridge));
function focus(running: boolean, id = 'timer') {
  const session = { id, status: 'running', started_at: new Date().toISOString(),
    planned_seconds: 300, ended_at: null, task_id: null, habit_id: null };
  queryClient.setQueryData(keys.focus, running ? [session] : []);
  queryClient.setQueryData(keys.tasks, []);
  queryClient.setQueryData(keys.projects, []);
}

// Keep this first so the rest store is still cold.
test('a late rest read from an unmounted bridge cannot dismiss the next live notification', async () => {
  const { api } = await import('../../lib/api.ts');
  const release = Promise.withResolvers<void>();
  let waiting = false;
  state.read = (key: string) => {
    if (key === 'dayframe-focus-rest-v1') {
      waiting = true;
      return release.promise;
    }
  };
  focus(false);
  await mount(liveBridge);
  await act(async () => { await queryClient.fetchQuery({ queryKey: keys.focus, queryFn: api.focusSessions, staleTime: 0 }); });
  await unmount();
  const before = state.dismissed;
  release.resolve();
  await settle();
  assert.ok(waiting);
  assert.equal(state.dismissed, before);
});

test('a missing live action does not prevent the next pause', async () => {
  focus(true, 'pausing');
  await mount(liveBridge);
  await act(async () => {
    for (const event of [null, undefined, {}, { action: 'unknown' }, { action: 'pause' }]) state.onFocusLiveAction(event);
  });
  assert.equal(state.shown.at(-1).phase, 'paused');
});

const step = (id = 'read', endedAt = now) => ({ id, endedAt, startedAt: endedAt - 300_000, seconds: 300 });
const stored = () => ({ ...step('read', now - 600_000), key: 'saved', focusId: 'first', checked: true, focusStarted: false, focusDone: false });
const uploads = (path: string) => state.calls.filter((call: { path: string }) => call.path === path);
const starts = () => uploads('/focus-sessions');
const resume = () => act(async () => { AppState.emit('active'); await settle(); });

test('2c.1 one transient queue read cannot carry a linked or unlinked finish across sign-out', async () => {
  const { resetAccountLocalStores } = await import('../../lib/localStore.ts');
  state.native = [step('__slot__:work', now - 300_000), step()];
  state.read = (key: string) => {
    if (key !== ROUTINE_PENDING_KEY) return;
    state.read = null;
    throw Error('busy');
  };
  await mount(Routine);
  await unmount();
  await resetAccountLocalStores();
  state.user = 'B';
  setClaimedAccount(state.user);
  queryClient.clear();
  queryClient.setQueryData(keys.habits, []);
  await mount(Routine);
  assert.deepEqual(starts().map(({ user, body }) => [user, body.habit_id]), [['A', undefined], ['A', 'read']]);
});

test('2c.4 a bad saved row cannot block the saved timer or fifty subsequent finishes', async () => {
  state.disk.set(ROUTINE_PENDING_KEY, JSON.stringify([null, stored()]));
  state.native = Array.from({ length: 50 }, (_, i) => step('__slot__:work', now - 300_000 * (49 - i)));
  await mount(Routine);
  assert.deepEqual([starts().length, starts()[0]?.body.id, state.native.length], [51, 'first', 0]);
});

test('2c.4 a malformed native slot cannot block a valid finish in the same batch', async () => {
  state.native = [null, step()];
  await mount(Routine);
  assert.equal(starts().length, 1);
});

for (const status of ['skipped', 'frozen']) {
  test('2c.5 clearing a ' + status + ' day elsewhere cannot swallow a routine check-in', async () => {
    const { api } = await import('../../lib/api.ts');
    const queryKey = keys.habitLogs('read');
    state.history = [{ habit_id: 'read', log_date: '2026-12-21', status, count: 0 }];
    const cached = await queryClient.fetchQuery({ queryKey, queryFn: () => api.habitLogs('read') });
    assert.equal(cached[0].status, status);
    state.history = [];
    await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    state.native = [step()];
    await mount(Routine);
    assert.deepEqual(uploads('/habits/read/logs/2026-12-21').map(call => call.body), [{ status: 'completed', count: 1 }]);
  });
}

const broken = { ...habit, timezone: 'Invalid/Habit' };
test('2c.8 fixing an earlier zone cannot replace the later day’s 1/3 progress', async () => {
  state.disk.set('dayframe-personal-prefs-v1', JSON.stringify({ dayStartHour: 4 }));
  await bindPreferences(state.user, null);
  const { setHabitMeta } = await import('../habits/habitMeta.ts');
  const first = { ...habit, id: 'first-set' }, second = { ...habit, id: 'write' };
  for (const { id } of [first, second]) setHabitMeta(id, { pomodoro: { focus: 25, rest: 5, rounds: 3 } });
  queryClient.setQueryData(keys.habits, [{ ...broken, id: first.id }, second]);
  state.native = [step(first.id, Date.parse('2026-12-21T03:58:00+09:00')), step('write', Date.parse('2026-12-21T04:28:00+09:00'))];
  await mount(Routine);
  queryClient.setQueryData(keys.habits, [first, second]);
  await resume();
  assert.equal(getTodayPomodoroProgress('2026-12-21').habits.write?.completedSets, 1);
});

test('2c.9 a zone error at the retention limit must not prune the check-in or the focus time', async () => {
  queryClient.setQueryData(keys.habits, [broken]);
  state.native = [step('read', now - 14 * 86_400_000)];
  await mount(Routine);
  queryClient.setQueryData(keys.habits, [habit]);
  await resume();
  assert.deepEqual([uploads('/habits/read/logs/2026-12-07').length, starts().length,
    state.calls.filter(call => call.path.endsWith('/finish')).length], [1, 1, 1]);
});

test('a successful queue retry merges the saved record with the incoming one', async () => {
  state.disk.set(ROUTINE_PENDING_KEY, JSON.stringify([stored()]));
  state.native = [step()];
  state.read = (key: string) => {
    if (key !== ROUTINE_PENDING_KEY) return;
    state.read = null;
    throw Error('busy');
  };
  await mount(Routine);
  assert.deepEqual([starts().length, starts()[0]?.body.id, state.native.length], [2, 'first', 0]);
});

test('acknowledging a mixed native batch does not replay the saved session on resume', async () => {
  state.native = [null, step()];
  await mount(Routine);
  await resume();
  assert.deepEqual([starts().length, state.native], [1, []]);
});

test('a finish missing its planned duration survives a stopped upload and reopens with elapsed time', async () => {
  state.native = [{ ...step(), seconds: undefined, round: true }];
  state.request = (path: string) => { if (path === '/focus-sessions') throw Error('offline'); };
  await mount(Routine);
  await unmount();
  assert.equal(state.native.length, 0);
  state.request = null;
  await mount(Routine);
  assert.deepEqual(starts().map(call => [call.body.id, call.body.planned_seconds]),
    [[starts()[0].body.id, 300], [starts()[0].body.id, 300]]);
  assert.ok(!state.disk.has(ROUTINE_PENDING_KEY));
});

for (const operation of ['read', 'write']) {
  test('a persistent queue ' + operation + ' error keeps both finishes for retry', async () => {
    const raw = JSON.stringify([stored()]);
    state.disk.set(ROUTINE_PENDING_KEY, raw);
    state.native = [step()];
    state[operation] = (key: string) => { if (key === ROUTINE_PENDING_KEY) throw Error('busy'); };
    await mount(Routine);
    assert.deepEqual([state.disk.get(ROUTINE_PENDING_KEY), state.native, starts()], [raw, [step()], []]);
    state[operation] = null;
    await resume();
    assert.deepEqual([starts().length, state.native, state.disk.has(ROUTINE_PENDING_KEY)], [2, [], false]);
  });
}

for (const waiting of ['/rest/v1/habit_logs', '/focus-sessions']) {
  test('unmount during ' + waiting + ' leaves the next account’s routine queue untouched', async () => {
    const release = Promise.withResolvers<void>();
    state.request = (path: string) => path === waiting ? release.promise : undefined;
    state.native = [step()];
    await mount(Routine);
    assert.equal(uploads(waiting).length, 1);
    await unmount();
    state.disk.set(ROUTINE_PENDING_KEY, 'next');
    const sent = state.calls.length;
    release.resolve();
    await settle();
    assert.deepEqual([state.calls.length, state.disk.get(ROUTINE_PENDING_KEY)], [sent, 'next']);
  });
}

test('a bad zone must not consume the first of three sets in the saved run', async () => {
  const { saveActiveRunMeta } = await import('../routineRun/run.ts');
  saveActiveRunMeta({ kind: 'rotation', groupId: 'g', startedDate: '2026-12-21', consumedFocusSteps: 0,
    focusSteps: [{ stepId: habit.id, habitId: habit.id, totalSetsForHabit: 3 }] });
  queryClient.setQueryData(keys.habits, [broken]);
  state.native = [step()];
  await mount(Routine);
  queryClient.setQueryData(keys.habits, [habit]);
  await resume();
  assert.equal(getTodayPomodoroProgress('2026-12-21').habits.read?.completedSets, 1);
  assert.deepEqual(uploads('/habits/read/logs/2026-12-21'), []);
});

const tick = (t: TestContext, ms: number) => act(async () => { t.mock.timers.tick(ms); });
const reminderHabit = { ...habit, id: 'aaaaaaaa-0000-4000-8000-000000000001' };
async function background(t: TestContext, tasks: object[] = []) {
  state.disk.set('dayframe-personal-prefs-v1', JSON.stringify({ dayStartHour: 0 }));
  state.disk.set('dayframe-reminder-settings', JSON.stringify({ enabled: true, leadMinutes: 0, allDayHour: 9, briefingHour: 8 }));
  state.disk.set('dayframe-reminder-overrides', JSON.stringify({ tasks: {}, habits: { [reminderHabit.id]: '22:00' } }));
  await bindPreferences(state.user, null);
  queryClient.setQueryData(keys.tasks, tasks);
  queryClient.setQueryData(keys.projects, []);
  queryClient.setQueryData(keys.focus, []);
  queryClient.setQueryData(keys.habits, [reminderHabit]);
  queryClient.setQueryData(keys.habitLogs(reminderHabit.id), []);
  await mount(BackgroundSync);
  await tick(t, 5);
  await tick(t, 900);
}

test('a failed first read of reminder settings retries on resume', async t => {
  state.read = (key: string) => { if (key === 'dayframe-reminder-overrides') throw Error('busy'); };
  await background(t);
  assert.equal(state.attempts, 0);
  state.read = null;
  await resume();
  await tick(t, 900);
  assert.ok(state.attempts > 0);
});

test('2a.15 a hidden UTC phone withdraws the completed Seoul day’s alarm after midnight', async t => {
  state.zone = 'UTC';
  refreshDeviceTimeZone();
  await background(t);
  const id = 'habit-' + reminderHabit.id + '-2026-12-22';
  assert.ok(state.alarms.has(id));
  await act(async () => AppState.emit('background'));
  await tick(t, 40_000);
  queryClient.setQueryData(keys.habitLogs(reminderHabit.id), [
    { habit_id: reminderHabit.id, log_date: '2026-12-22', status: 'completed', count: 1 },
  ]);
  await tick(t, 5);
  await tick(t, 900);
  assert.ok(!state.alarms.has(id));
});

test('2a.16 ten resumes do not retry seven rejected alarms or cancel the old ones', async t => {
  t.mock.timers.setTime(now - 6 * 3_600_000);
  state.reject = true;
  await background(t);
  for (let i = 0; i < 10; i++) {
    await act(async () => AppState.emit('background'));
    await resume();
    await tick(t, 900);
  }
  assert.deepEqual([state.attempts, state.cancelled], [7, 0]);
});

for (const sdk of [36, 37]) {
  test('2c.10 Android API ' + sdk + ' reposts the countdown after a late permission grant', async t => {
    Platform.Version = sdk;
    state.granted = false;
    focus(true);
    await mount(liveBridge);
    await tick(t, 5_000);
    assert.deepEqual(state.shown, []);
    state.granted = true;
    await tick(t, 10_000);
    assert.deepEqual(state.shown.map(payload => payload.session), ['timer']);
  });
}

test('a zone change on the same calendar date redraws the widget and replans local times once', async t => {
  state.zone = 'UTC';
  refreshDeviceTimeZone();
  await background(t, [{ id: 'task', title: 'Read', due_at: '2026-12-22T06:00:00Z', timezone: 'Asia/Seoul', all_day: false }]);
  const briefing = () => state.alarms.get('briefing-2026-12-22')?.trigger.date;
  assert.equal(briefing(), Date.parse('2026-12-22T08:00:00Z'));
  const before = state.snapshots;
  await act(async () => AppState.emit('background'));
  state.zone = 'Asia/Seoul';
  await resume();
  await tick(t, 900);
  assert.equal(state.snapshots, before + 1);
  assert.equal(briefing(), Date.parse('2026-12-22T08:00:00+09:00'));
  await resume();
  await tick(t, 900);
  assert.equal(state.snapshots, before + 1);
});

test('changing the first weekday redraws an otherwise unchanged widget calendar', async t => {
  const { setPersonalPrefs } = await import('../settings/prefsStore.ts');
  await background(t);
  const before = state.snapshots;
  await act(async () => setPersonalPrefs({ startOfWeek: 'sunday' }));
  await tick(t, 900);
  assert.equal(state.snapshots, before + 1);
});

test('an unsupported habit zone cannot stop other habits reaching the widget', async t => {
  await background(t);
  queryClient.setQueryData(keys.habitLogs(broken.id), []);
  queryClient.setQueryData(keys.habits, [broken, { ...reminderHabit, name: 'Updated' }]);
  await tick(t, 5);
  await tick(t, 900);
  const { habits } = JSON.parse(state.disk.get('dayframe-widget'));
  assert.deepEqual(habits.map(habit => habit.name), ['Updated']);
});

test('the three-minute poll starts a fresh interval on return from the background', async t => {
  await background(t);
  await act(async () => AppState.emit('background'));
  await tick(t, 65_000);
  await resume();
  await tick(t, 5);
  await act(async () => queryClient.invalidateQueries({ queryKey: keys.tasks, refetchType: 'none' }));
  const previous = uploads('/rest/v1/tasks_with_kind').length;
  await tick(t, 120_000);
  assert.equal(uploads('/rest/v1/tasks_with_kind').length, previous);
  await tick(t, 60_000);
  assert.equal(uploads('/rest/v1/tasks_with_kind').length, previous + 1);
});

test('a delayed meditation reservation cannot start or release a replacement after switching accounts', async () => {
  const player = await import('../meditation/transport.ts');
  const first = Promise.withResolvers<void>(), second = Promise.withResolvers<void>();
  audio.available = true;
  audio.call = async (owner: string, operation: string) => {
    if (operation === 'reserve') await (owner === 'A' ? first : second).promise;
    return { version: 1, owner, sequence: 1, pending: 0 };
  };
  const started: string[] = [];
  await player.attach('A');
  const a = player.reserve('A', async () => started.push('A')).catch(() => {});
  await player.detachMeditation('A', false);
  await player.attach('B');
  const b = player.reserve('B', async () => started.push('B'));
  first.resolve();
  await a;
  const stillReserved = player.occupied();
  second.resolve();
  await b;
  assert.deepEqual([started, stillReserved, player.occupied()], [['B'], true, false]);
});

test('2c.11 an idle version-one player without sequence attaches once through the foreground retry window', async t => {
  const { SessionProvider } = await import('../../data/session.tsx');
  const { MeditationBridge } = await import('../meditation/MeditationBridge.tsx');
  state.disk.set('dayframe-account', state.user);
  state.disk.set('auth', JSON.stringify({ user: { id: state.user } }));
  const operations: string[] = [];
  audio.available = true;
  audio.call = async (owner: string, op: string) => {
    operations.push(op);
    return { owner, version: 1, pending: 0 };
  };
  focus(false);
  await mount(() => createElement(SessionProvider, null,
    createElement(FocusRuntimeProvider, null, createElement(MeditationBridge))));
  for (const seconds of [3, 6, 12, 24, 48, 60]) await tick(t, seconds * 1000);
  assert.deepEqual(operations, ['attach']);
});
