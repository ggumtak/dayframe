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
    async setItem(key, value) { state.disk.set(key, value); },
    async removeItem(key) { state.disk.delete(key); },
    setFocusUntil(at) { state.android.push(['block', at]); },
    setFocusQuietUntil() { throw new Error('gone'); },
    setBreakBanners(json) { state.android.push(['banners', json]); },
    dismiss() { state.android.push(['live']); },
    async multiGet(keys) { state.readPrefs?.(); return keys.map(key => [key, state.disk.get(key) ?? null]); },
  };
  export const accountApi = owner => { state.owners.push(owner); return state.api; };
  export const api = new Proxy({}, { get: (_, name) => (...args) => state.api[name](...args) });
  export const completeOccurrence = (...args) => state.api.complete(...args);
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const analyzeTask = ({ text }) => ({ tokens: [],
    task: { title: text.replace(/ @.*/, ''), tags: text.split(' @').slice(1), priority: 4, project: null, due_at: null, all_day: false } });
  export const uuid = () => 'id' + ++state.ids;
  export const requestWidgetUpdate = async () => {}, recordStorage = { getItem: async () => null, removeItem: async () => {}, setItem: async () => {} };
  const noop = () => null;
  export { noop as movedOccurrenceSlot, noop as nextOccurrence, noop as occurrenceFloor, noop as recurrence, noop as setFocusSessionMod, noop as moveFocusEnd, noop as startClosedFocus, noop as endLinkedRest,
    noop as cancelHabitAlert, noop as cancelOccurrence, noop as cancelAlert, noop as scheduleAlert,
    noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as quickAddWidget, noop as todayWidget, noop as upcomingWidget };
  export const AppState = { addEventListener() {} }, EMPTY_SESSION_MOD = {}, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', '../../../modules/widget-quick-add',
  '../../../modules/focus-app-guard', '../../../modules/focus-live-notification',
  '@/features/sync/storage', '@/features/focus/extend', '@/features/focus/prefs', '@/features/focus/rest', '@/features/reminders/cancel',
  '@/features/reminders/complete', '@/lib/alerts', '@/lib/api', '@/lib/ids', '@/lib/shared', './shared', './widgets']);
const { state } = await import(mock);
let tap: (text: string) => Promise<void>;
let send: () => Promise<void>;
let click: (clickAction: string, clickActionData?: object) => Promise<void>;
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  try {
    const { widgetTaskHandler, retryPendingQuickAdds } = await import('./render.ts');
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
  state.readPrefs = null;
  Object.assign(state, { disk: new Map([['dayframe-personal-prefs-v1', '{"dayStartHour":0}']]), read: () => {}, owners: [], android: [], ids: 0, api: {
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

test('a widget habit cannot move to a different account while the tap loads settings', async () => {
  state.disk.set('dayframe-account', 'A');
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [] }));
  state.api.createHabit = async (input: { name: string }) => { created.push(input.name); };
  state.readPrefs = () => { state.disk.set('dayframe-account', 'B'); };
  await click('QUICK_ADD_HABIT', { name: 'read' });
  assert.deepEqual([created, snapshot().habits ?? []], [[], []]);
});

test('a widget habit is sent with the account that typed it', async () => {
  state.disk.set('dayframe-account', 'A');
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [] }));
  state.api.createHabit = async (input: { name: string }) => { created.push(input.name); };
  await click('QUICK_ADD_HABIT', { name: 'read' });
  assert.deepEqual([created, state.owners], [['read'], ['A']]);
});

test('a date without an instant on a saved widget task does not block later captures', async () => {
  state.disk.set('dayframe-account', 'A');
  const task = { owner: 'A', id: 'a', text: 'old', defaultDate: 'none', priority: 1, at: '2026-12-01' };
  state.disk.set('dayframe-widget-pending-adds', JSON.stringify([task,
    { ...task, id: 'b', text: 'next', at: '2026-12-02T10:00:00Z' }]));
  await send();
  assert.deepEqual([created, queue()], [['next'], [task]]);
});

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

const runningFocus = (id: string) => state.disk.set('dayframe-widget', JSON.stringify({
  signedIn: true, tasks: [], focus: { date: '', count: 0, seconds: 0,
    running: { id, startedAt: new Date(Date.now() - 300_000).toISOString(), plannedSeconds: 1500 } },
}));

test('a stop for an old widget timer cannot end the current one or withdraw its alerts', async () => {
  runningFocus('new');
  const finishes: string[] = [];
  state.api.finishFocus = async (id: string) => { finishes.push(id); };
  await click('STOP_FOCUS', { id: 'old' });
  assert.deepEqual([finishes, snapshot().focus.running?.id, state.android], [[], 'new', []]);
});

test('a replacement timer survives a stop that was still being saved', async () => {
  runningFocus('old');
  state.api.finishFocus = async () => { runningFocus('new'); };
  await click('STOP_FOCUS', { id: 'old' });
  assert.deepEqual([snapshot().focus.running?.id, state.android], ['new', []]);
});

for (const action of ['STOP_FOCUS', 'EXTEND_FOCUS', 'COMPLETE_FOCUS']) {
  test(action + ' without an id never changes the current timer', async () => {
    runningFocus('new');
    const finishes: string[] = [];
    state.api.finishFocus = async (id: string) => { finishes.push(id); };
    await click(action);
    assert.deepEqual([finishes, snapshot().focus.running?.plannedSeconds, state.android], [[], 1500, []]);
  });
}
