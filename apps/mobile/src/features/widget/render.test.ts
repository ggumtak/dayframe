import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Tag, Task } from '../../lib/shared.ts';
import { kindCopy } from '../tasks/taskKindCopy.ts';
import type { PendingQuickAdd } from './store.ts';
import { unclaimedCopy } from './unclaimedCopy.ts';

// The real tap handler and queue, with the device, the server and the drawing replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export default {
    async getItem(key) { state.read(key); return state.disk.get(key) ?? null; },
    async setItem(key, value) { state.write(key); state.disk.set(key, value); },
    async removeItem(key) { state.disk.delete(key); },
    setFocusUntil(at) { state.android.push(['block', at]); },
    async leaveDiary() { state.diaryLeft = (state.diaryLeft ?? 0) + 1; if (state.diaryFails) throw new Error('ENOSPC'); },
    setFocusQuietUntil() { throw new Error('gone'); },
    setBreakBanners(json) { state.android.push(['banners', json]); },
    dismiss() { state.android.push(['live']); },
    async setTurns() {},
    async forget() { state.android.push(['forget']); return state.cleared; },
    async multiGet(keys) { return keys.map(key => [key, state.disk.get(key) ?? null]); },
  };
  export const accountApi = owner => { state.owners.push(owner); return state.api; };
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) });
  export const completeOccurrence = (...args) => state.api.complete(...args);
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const analyzeTask = ({ text }) => ({ tokens: [],
    task: { title: text.replace(/ @.*/, ''), tags: text.split(' @').slice(1), priority: 4, project: null, due_at: null, all_day: false } });
  export const uuid = () => 'id' + ++state.ids;
  export const requestWidgetUpdate = async ({ widgetName, renderWidget }) => { state.draw(widgetName, renderWidget()); }, recordStorage = { getItem: async () => null, removeItem: async () => {} };
  const noop = () => null, same = props => props;
  export const resolutionWidget = ({ face }) => face;
  export const cancelOccurrence = async () => { await state.withdraw?.(); };
  export { noop as movedOccurrenceSlot, noop as nextOccurrence, noop as occurrenceFloor, noop as recurrence, noop as setFocusSessionMod, noop as moveFocusEnd, noop as startClosedFocus, noop as endLinkedRest,
    noop as cancelHabitAlert, noop as cancelAlert, noop as scheduleAlert,
    same as calendarWidget, noop as focusWidget, same as habitsWidget, noop as diaryWidget, noop as quickAddWidget, same as todayWidget, noop as upcomingWidget };
  export const AppState = { addEventListener() {} }, EMPTY_SESSION_MOD = {}, getCalendars = () => [{ timeZone: state.zone ?? 'Asia/Seoul' }];
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', '../../../modules/widget-quick-add', '../../../modules/resolution-wall',
  '../../../modules/focus-app-guard', '../../../modules/focus-live-notification',
  '@/features/sync/storage', '@/features/focus/extend', '@/features/focus/prefs', '@/features/focus/rest', '@/features/reminders/cancel',
  '@/features/reminders/complete', '@/lib/alerts', '@/lib/api', '@/lib/ids', '@/lib/shared', './shared', './widgets']);
const { state } = await import(mock);
let tap: (text: string) => Promise<void>;
let send: () => Promise<void>;
let click: (clickAction: string, clickActionData?: object) => Promise<void>;
let render: typeof import('./render.ts');
let widgetAlerts: typeof import('./events.ts').widgetAlerts;
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  try {
    render = await import('./render.ts');
    ({ widgetAlerts } = await import('./events.ts'));
    const { widgetTaskHandler, retryPendingQuickAdds } = render;
    const { ACTIONS } = await import('./names.ts');
    send = retryPendingQuickAdds;
    click = (clickAction, clickActionData) => widgetTaskHandler({ widgetInfo: { widgetName: 'QuickAdd' }, widgetAction: 'WIDGET_CLICK',
      clickAction, clickActionData, renderWidget: () => {} } as never);
    tap = text => click(ACTIONS.quickAdd, { text });
  } finally { hooks.deregister(); }
});

let created: string[];
beforeEach(() => {
  created = [];
  Object.assign(state, { disk: new Map([['dayframe-personal-prefs-v1', '{"dayStartHour":0}']]), read: () => {}, write: () => {}, draw: () => {}, cleared: true, owners: [], android: [], ids: 0, api: {
    createTask: async (input: Task) => { created.push(input.title); return input; },
    tags: async () => [],
    createTag: async (name: string) => {
      if (name === 'refused') throw new ApiFailure(400, 'INVALID_INPUT', '');
      return { id: name, name } as Tag;
    },
    attachTag: async () => {},
  } });
});
const queue = () => JSON.parse(state.disk.get('dayframe-widget-pending-adds') ?? '[]') as PendingQuickAdd[];
const notice = () => JSON.parse(state.disk.get('dayframe-widget') ?? '{}').notice;

test('a task typed while signed out, or while the account cannot be read, is saved and announced but not sent', async () => {
  await tap('milk');
  state.disk.set('dayframe-account', 'A');
  state.read = (key: string) => { if (key === 'dayframe-account') throw new Error('SQLITE_BUSY'); };
  await tap('bread');
  assert.deepEqual(queue().map(({ text, owner }) => [text, owner]), [['milk', undefined], ['bread', undefined]]);
  assert.equal(notice(), unclaimedCopy.saved);
  // Nor by a later send: only the owner can say whose they are.
  state.read = () => {};
  await send();
  assert.equal(queue().length, 2);
  assert.deepEqual([created, state.owners], [[], []]);
});

test('one failed read of the account does not turn a signed-in tap into an ownerless one', async () => {
  state.disk.set('dayframe-account', 'A');
  state.read = (key: string) => {
    if (key !== 'dayframe-account') return;
    state.read = () => {};
    throw new Error('SQLITE_BUSY');
  };
  await tap('milk');
  assert.deepEqual([created, state.owners, queue()], [['milk'], ['A'], []]);
});

test('a sign-out between saving and sending keeps the task for that account', async () => {
  state.disk.set('dayframe-account', 'A');
  state.read = (key: string) => { if (key === 'dayframe-account' && queue().length) state.disk.delete(key); };
  await tap('milk');
  assert.deepEqual(created, []);
  assert.deepEqual(queue().map(({ text, owner }) => [text, owner]), [['milk', 'A']]);
});

test('a refused tag is said once and the task is settled', async () => {
  state.disk.set('dayframe-account', 'A');
  await tap('milk @refused @home');
  assert.deepEqual([created, queue(), notice()], [['milk'], [], kindCopy.tagRefused]);
});

const snapshot = () => JSON.parse(state.disk.get('dayframe-widget') ?? '{}');
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const row = (id: string) => ({ id, title: id, due_at: new Date().toISOString(), all_day: false, timezone: 'Asia/Seoul', priority: 4, updated_at: '',
  recurrence_rule: null, completed_at: null });
/** A server with two open tasks and a habit done twice today. It reads its lists at once; they reach the phone when `answer` runs. */
function server() {
  const open = ['a', 'b'];
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const habit = { id: 'h', name: 'h', cadence: 'daily', target_count: 8, timezone: 'Asia/Seoul', start_date: '2020-01-01', archived_at: null };
  let count = 2;
  const waiting: (() => void)[] = [];
  const later = <T,>(value: T) => new Promise<T>(resolve => waiting.push(() => resolve(value)));
  state.disk.set('dayframe-account', 'A');
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: open.map(row),
    habits: [{ ...habit, date, verified: true, todayCount: count, progress: count }] }));
  Object.assign(state.api, {
    openTasks: () => later(open.map(row)), projects: async () => [], completionsSince: async () => [], habits: async () => [habit],
    recentHabitLogs: () => later([{ log_date: date, status: 'completed', count }]),
    setHabitLog: async (_: string, __: string, log: { count: number }) => { count = log.count; },
    complete: async (id: string) => { open.splice(open.indexOf(id), 1); return { status: 'done', completedAt: new Date().toISOString(), task: null }; },
  });
  const answer = () => waiting.splice(0).forEach(run => run());
  return { open, count: () => count, answer,
    asked: async () => { while (!waiting.length) await wait(1); },
    finish: async (job: Promise<void>) => {
      let done = false;
      void job.finally(() => { done = true; });
      while (!done) { answer(); await wait(1); }
    } };
}
const openIds = () => snapshot().tasks.map((task: Task) => task.id);

test('a repeat checked off, undone and checked off again is one finished task on the widget', async () => {
  const phone = server();
  const repeat = { ...row('r'), recurrence_rule: 'FREQ=DAILY' };
  const now = Date.now();
  state.api.openTasks = async () => [{ ...repeat, due_at: new Date(now + 86_400_000).toISOString() }];
  state.api.completionsSince = async () => [now, now - 1000].map(at => (
    { task: repeat, completed_at: new Date(at).toISOString(), occurrence_due_at: repeat.due_at }));
  await phone.finish(click('REFRESH'));
  assert.equal(snapshot().doneToday.count, 1);
});

test('a list the server sent before a tap never brings the finished task back', async () => {
  const phone = server();
  const refresh = click('REFRESH');
  await phone.asked();
  await click('COMPLETE', { id: 'a', occurrence: '' });
  phone.open.push('added elsewhere');
  await phone.finish(refresh);
  assert.deepEqual(openIds(), ['b', 'added elsewhere']);
});

test('a refresh while a tap is still being saved does not undo it on the widget', async () => {
  const phone = server();
  const complete = state.api.complete;
  let saved = () => {};
  state.api.complete = async (id: string) => { await new Promise<void>(resolve => { saved = resolve; }); return complete(id); };
  const tapped = click('COMPLETE', { id: 'a', occurrence: '' });
  await wait(20);
  const refresh = click('REFRESH');
  await wait(20);
  phone.answer();
  await wait(20);
  saved();
  await phone.finish(Promise.all([tapped, refresh]).then(() => {}));
  assert.deepEqual(openIds(), ['b']);
});

test('a check-in tapped during a refresh keeps its count, so the next one adds to it', async () => {
  const phone = server();
  const refresh = click('REFRESH');
  await phone.asked();
  phone.answer();
  await phone.asked();
  await click('HABIT', { id: 'h' });
  await phone.finish(refresh);
  await click('HABIT', { id: 'h' });
  assert.equal(phone.count(), 4);
});

test('ending the timer from the widget with the app closed also ends the blocking, the banners and the live notification', async () => {
  const session = { id: 'f', startedAt: new Date(Date.now() - 300_000).toISOString(), plannedSeconds: 1500 };
  for (const action of ['STOP_FOCUS', 'COMPLETE_FOCUS']) {
    state.android = [];
    state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], focus: { date: '', count: 0, seconds: 0, running: session } }));
    state.api.finishFocus = async () => { throw new Error('offline'); };
    await click(action, { id: 'f' });
    assert.deepEqual(state.android, []);
    state.api.finishFocus = async () => {};
    await click(action, { id: 'f' });
    assert.deepEqual(state.android, [['block', 0], ['banners', '[]'], ['live']]);
  }
});

const words = (text: string) => ({ text, yesterday: {}, done: [] });

test('a 다짐 changed and changed back at once ends as it began', async () => {
  const { saveResolution } = render;
  await saveResolution(words('A'));
  await Promise.all([saveResolution(words('B')), saveResolution(words('A'))]);
  assert.equal(snapshot().resolution.text, 'A');
  await saveResolution(null);
  await Promise.all([saveResolution(words('A')), saveResolution(null)]);
  assert.equal(snapshot().resolution, null);
});

/** What each widget was asked to show last. */
function drawings() {
  const seen: Record<string, any> = {};
  state.draw = (name: string, picture: unknown) => { seen[name] = picture; };
  return seen;
}
const breaks = (key: string) => (asked: string) => { if (asked === key) throw new Error('SQLITE_FULL'); };

test('an account that leaves takes its whole snapshot and its lock screen with it, also when that was not readable', async () => {
  const mine = JSON.stringify({ signedIn: true, tasks: [{ id: 'a' }], habits: [{ id: 'h' }], focus: { running: null },
    calendar: { '2026-12-29': 2 }, resolution: words('A') });
  state.disk.set('dayframe-widget', mine);
  state.read = breaks('dayframe-widget');
  Object.assign(state, { diaryLeft: 0, diaryFails: true });
  assert.equal(await render.leaveAccount(), true);
  assert.equal(state.diaryLeft, 1, 'the next one never sees what this account was writing in the 관찰일기 widget');
  state.diaryFails = false;
  assert.deepEqual(snapshot(), { signedIn: false, tasks: [] });
  // Each time anew: the launcher may have missed the last one.
  const seen = drawings();
  state.cleared = false;
  assert.equal(await render.leaveAccount(), false);
  assert.equal(seen.Resolution.kind, 'signedOut');
  assert.deepEqual(state.android, [['forget'], ['forget']]);
});

test('what an account left on a full disk is shown to nobody, and goes with the next write', async () => {
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [row('a')], resolution: words('A') }));
  state.write = breaks('dayframe-widget');
  const seen = drawings();
  await render.leaveAccount();
  assert.equal(snapshot().resolution.text, 'A');
  await render.redrawWidgets();
  assert.equal(seen.Resolution.kind, 'signedOut');
  state.write = () => {};
  await render.joinAccount();
  assert.deepEqual([snapshot().tasks, snapshot().resolution], [[], undefined]);
});

test('a snapshot that cannot be read is neither replaced nor drawn as if nobody were signed in', async () => {
  const mine = JSON.stringify({ signedIn: true, tasks: [row('a')], resolution: words('A') });
  state.disk.set('dayframe-widget', mine);
  state.read = breaks('dayframe-widget');
  const seen = drawings();
  await render.saveResolution(words('B'));
  await render.joinAccount();
  await render.redrawWidgets();
  let pictures = 0;
  await render.widgetTaskHandler({ widgetInfo: { widgetName: 'Resolution' }, widgetAction: 'WIDGET_UPDATE', renderWidget: () => { pictures++; } } as never);
  assert.deepEqual([state.disk.get('dayframe-widget'), seen, pictures], [mine, {}, 0]);
  // One failed read is asked again.
  let failed = false;
  state.read = (key: string) => { if (key === 'dayframe-widget' && !failed) { failed = true; throw new Error('SQLITE_BUSY'); } };
  await render.saveResolution(words('B'));
  assert.equal(snapshot().resolution.text, 'B');
});

test('someone signed in is not asked to sign in, and an unknown list is not called empty', async () => {
  const seen = drawings();
  await render.joinAccount();
  await render.saveResolution(words('A'));
  assert.equal(seen.Resolution.text, 'A');
  assert.deepEqual([seen.Today.signedIn, seen.Today.unread, seen.Habits.unread], [true, true, true]);
  await render.saveWidget([], { habits: [] });
  assert.deepEqual([seen.Today.unread, seen.Habits.unread, snapshot().resolution.text], [undefined, false, 'A']);
  const before = state.disk.get('dayframe-widget');
  state.write = () => { throw new Error('written although nothing changed'); };
  await render.joinAccount();
  assert.equal(state.disk.get('dayframe-widget'), before);
});

for (const ended of ['refused', 'done', 'moved'] as const) {
  test('a task tapped under one account changes nothing under the next: ' + ended, async () => {
    server();
    let answer = () => {};
    const waiting = new Promise<void>(resolve => { answer = resolve; });
    let updated = 0;
    Object.assign(state.api, {
      complete: async () => { await waiting; return ended === 'done' ? { status: 'done', completedAt: new Date().toISOString(), task: row('a') } : { status: 'failed' }; },
      task: async () => { await waiting; return row('a'); },
      updateTask: async () => { updated++; return row('a'); },
    });
    const tapped = click(ended === 'moved' ? 'POSTPONE' : 'COMPLETE', { id: 'a', occurrence: '' });
    await wait(20);
    await render.leaveAccount();
    await render.joinAccount();
    await render.saveWidget([row('theirs')] as never);
    const theirs = state.disk.get('dayframe-widget');
    answer();
    await tapped;
    assert.deepEqual([state.disk.get('dayframe-widget'), updated], [theirs, 0]);
  });
}

test('an account that leaves while a moved task’s old alert is withdrawn gets no new one', async () => {
  server();
  Object.assign(state.api, { task: async () => row('a'), updateTask: async () => row('a') });
  const alerts: string[] = [], before = widgetAlerts.forTask;
  widgetAlerts.forTask = async ({ id }) => { alerts.push(id); };
  try {
    await click('POSTPONE', { id: 'a', occurrence: '2026-12-29T00:00:00Z' });
    assert.deepEqual(alerts, ['a']);
    state.withdraw = render.leaveAccount;
    await click('POSTPONE', { id: 'a', occurrence: '2026-12-29T00:00:00Z' });
    assert.deepEqual(alerts, ['a']);
  } finally {
    state.withdraw = undefined;
    widgetAlerts.forTask = before;
  }
});

test('a changed time zone reaches the widget although the runtime stays', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T12:30:00Z') });
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], resolution: words('A') }));
  const drawn: { kind: string }[] = [];
  const redraw = () => render.widgetTaskHandler({ widgetInfo: { widgetName: 'Resolution' }, widgetAction: 'WIDGET_RESIZED',
    renderWidget: (picture: unknown) => { drawn.push(picture as never); } } as never);
  await redraw();
  state.zone = 'Asia/Bangkok';
  await redraw();
  state.zone = undefined;
  assert.deepEqual(drawn.map(({ kind }) => kind), ['evening', 'day']);
});
