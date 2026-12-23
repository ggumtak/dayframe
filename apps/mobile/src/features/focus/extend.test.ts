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
    setFocusUntil: native('block'), setFocusQuietUntil: native('quiet'), setChimes: native('chimes'), setBreakBanners: native('banners'),
    show: native('live'), dismiss: () => { state.android.live = null; } };
  export const recordStorage = { getItem: read, getWhole: read, setItem: write, removeItem: remove };
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) }), accountApi = () => state.api;
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const uuid = () => 'new';
  const quiet = async () => {}, noop = () => null;
  export { quiet as requestWidgetUpdate, quiet as setNotificationChannelAsync, noop as onRecordChange, noop as cancelOccurrence, noop as cancelHabitAlert,
    noop as completeOccurrence, noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as quickAddWidget, noop as todayWidget,
    noop as upcomingWidget };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = { DATE: 'date' },
    AppState = { addEventListener() {} }, Platform = { OS: 'android' }, Appearance = { getColorScheme: () => 'dark' }, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
  export const readPreference = read, useParsedPreference = noop, writePreference = quiet, useSyncExternalStore = noop;
  export const getPermissionsAsync = async () => ({ granted: true });
  export const getAllScheduledNotificationsAsync = async () => Object.entries(state.alerts).map(([key, { at, title, body }]) =>
    ({ identifier: 'dayframe-' + key, content: { title, body }, trigger: { type: 'date', value: at } }));
  export const scheduleNotificationAsync = async ({ identifier, content, trigger }) => {
    await state.scheduling?.(identifier);
    state.alerts[identifier.slice(9)] = { at: trigger.date, title: content.title, body: content.body, ...(content.sound ? { sound: true } : {}) };
  };
  export const cancelScheduledNotificationAsync = async id => { delete state.alerts[id.slice(9)]; };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'expo-notifications', 'react-native', 'react',
  '../../../modules/widget-quick-add', '../../../modules/focus-app-guard', '../../../modules/focus-live-notification', '@/features/sync/storage',
  '@/features/settings/accountPreferences', '@/features/reminders/cancel', '@/features/reminders/complete', '@/lib/api', '@/lib/ids', './widgets']);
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
beforeEach(() => {
  startedAt = Date.now() - 10 * MIN;
  const running = { id: 'f', startedAt: new Date(startedAt).toISOString(), plannedSeconds: 1500, taskId: null };
  Object.assign(state, { unreadable: '', scheduling: null, api: { finishFocus: async () => {} }, alerts: {}, android: {}, disk: new Map([
    ['dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], focus: { date: '', count: 0, seconds: 0, running } })],
  ]) });
});

test('two quick taps on +5분 add ten minutes', async () => {
  await Promise.all([tap('EXTEND_FOCUS'), tap('EXTEND_FOCUS')]);
  assert.equal(saved('dayframe-focus-session-mod').extraSeconds, 600);
  assert.equal(saved('dayframe-widget').focus.running.plannedSeconds, 2100);
  assert.equal(state.alerts.focus.at, at(35));
});
