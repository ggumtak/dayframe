import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Tag, Task } from '../../lib/shared.ts';
import { kindCopy } from '../tasks/taskKindCopy.ts';
import { widgetAlerts } from './events.ts';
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
    noop as calendarWidget, noop as focusWidget, noop as quickAddWidget, noop as todayWidget, noop as upcomingWidget };
  export const habitsWidget = props => { state.rows = props.rows; state.drawnSignedIn = props.signedIn; };
  export const AppState = { addEventListener() {} }, EMPTY_SESSION_MOD = {}, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', '../../../modules/widget-quick-add',
  '../../../modules/focus-app-guard', '../../../modules/focus-live-notification',
  '@/features/sync/storage', '@/features/focus/extend', '@/features/focus/prefs', '@/features/focus/rest', '@/features/reminders/cancel',
  '@/features/reminders/complete', '@/lib/alerts', '@/lib/api', '@/lib/ids', '@/lib/shared', './shared', './widgets']);
const { state } = await import(mock);
let widgets: typeof import('./render.ts');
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
    widgets = await import('./render.ts');
    const { widgetTaskHandler, retryPendingQuickAdds } = widgets;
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
  state.drawnSignedIn = undefined;
  state.rows = [];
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

for (const action of ['STOP_FOCUS', 'EXTEND_FOCUS', 'COMPLETE_FOCUS']) {
  test(action + ' without an id never changes the current timer', async () => {
    runningFocus('new');
    const finishes: string[] = [];
    state.api.finishFocus = async (id: string) => { finishes.push(id); };
    await click(action);
    assert.deepEqual([finishes, snapshot().focus.running?.plannedSeconds, state.android], [[], 1500, []]);
  });
}

const seed = (extra: object = {}) => {
  state.disk.set('dayframe-account', 'A');
  state.disk.set('dayframe-widget', JSON.stringify({ signedIn: true, tasks: [], ...extra }));
};
const habitRow = () => ({
  id: 'read', name: 'read', cadence: 'daily', target_count: 8, timezone: 'UTC',
  verified: true, date: new Date().toISOString().slice(0, 10), todayCount: 2, progress: 2,
});

test('a late Stop result cannot replace a newer timer in the saved widget', async () => {
  runningFocus('first');
  state.api.finishFocus = async () => runningFocus('second');
  await click('STOP_FOCUS', { id: 'first' });
  assert.equal(snapshot().focus.running?.id, 'second');
});

test('Move Overdue keeps the account that tapped before the preferences read', async () => {
  const task = { ...row('overdue'), due_at: '2026-01-01T03:00:00Z', all_day: true };
  seed({ tasks: [task] });
  const writes: string[] = [];
  state.readPrefs = () => state.disk.set('dayframe-account', 'B');
  state.api.openTasks = async () => [task];
  state.api.rescheduleOverdue = state.api.updateTask = async () => { writes.push(state.disk.get('dayframe-account')); };
  await click('RESCHEDULE_OVERDUE');
  assert.deepEqual([writes, snapshot().tasks], [[], [task]]);
});

test('Move Overdue sends the individual edit and the batch for the account that tapped', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T03:00:00Z') });
  const task = { ...row('early'), due_at: '2026-12-21T01:00:00Z' };
  seed({ tasks: [task] });
  const sent: string[] = [];
  state.api.openTasks = async () => sent.length ? [] : [task];
  state.api.projects = state.api.completionsSince = async () => [];
  state.api.updateTask = async (id: string) => { sent.push(id); };
  state.api.rescheduleOverdue = async () => { sent.push('batch'); };
  await click('RESCHEDULE_OVERDUE');
  assert.deepEqual([state.owners, sent, openIds()], [['A'], ['early', 'batch'], []]);
});

test('Move Overdue stops on sign-out while the list is being retrieved', async () => {
  const task = { ...row('overdue'), due_at: '2026-01-01T03:00:00Z', all_day: true };
  seed({ tasks: [task] });
  state.api.openTasks = async () => { await widgets.saveWidget(null); return [task]; };
  let writes = 0;
  state.api.rescheduleOverdue = state.api.updateTask = async () => { writes++; };
  await click('RESCHEDULE_OVERDUE');
  assert.deepEqual([writes, snapshot().signedIn, openIds()], [0, false, []]);
});

test('Quick Add still creates the typed habit when the account key cannot be read', async () => {
  seed();
  state.read = (key: string) => { if (key === 'dayframe-account') throw Error('busy'); };
  state.api.createHabit = async ({ name }: { name: string }) => { created.push(name); };
  await click('QUICK_ADD_HABIT', { name: 'read' });
  assert.deepEqual([created, snapshot().habits[0].name, notice()], [['read'], 'read', null]);
});

test('a delayed Postpone for an older or missing occurrence cannot move the cached one', async () => {
  const current = row('task');
  seed({ tasks: [current] });
  const writes: string[] = [];
  state.api.task = async () => current;
  state.api.updateTask = async (id: string) => { writes.push(id); return current; };
  await click('POSTPONE', { id: current.id });
  await click('POSTPONE', { id: current.id, occurrence: new Date(Date.parse(current.due_at) - 86_400_000).toISOString() });
  assert.deepEqual([writes, snapshot().tasks], [[], [current]]);
});

test('a late postpone rollback cannot undo a completion', async () => {
  const old = row('task');
  seed({ tasks: [old] });
  state.api.task = async () => {
    await widgets.widgetTaskChanged(old.id, null);
    throw new Error('offline');
  };
  await click('POSTPONE', { id: old.id, occurrence: old.due_at });
  assert.deepEqual(openIds(), []);
});

for (const scenario of ['a lost reply', 'a move to later today on another phone']) {
  test('Postpone requests tomorrow’s alarm after ' + scenario, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T03:00:00Z') });
    const lost = scenario === 'a lost reply';
    const cached = { ...row('task'), due_at: '2026-12-22T04:00:00Z' };
    seed({ tasks: [cached] });
    let current = lost ? cached : { ...cached, due_at: '2026-12-22T05:00:00Z' };
    const tomorrow = Date.parse(current.due_at) + 86_400_000;
    const alarms: number[] = [];
    const original = widgetAlerts.forTask;
    t.after(() => { widgetAlerts.forTask = original; });
    widgetAlerts.forTask = async task => { alarms.push(Date.parse(task.due_at!)); };
    state.api.task = async () => current;
    let first = true;
    state.api.updateTask = async (_: string, patch: { due_at: string }) => {
      current = { ...current, ...patch };
      if (lost && first) { first = false; throw Error('reply lost'); }
      return current;
    };
    const postpone = () => click('POSTPONE', { id: cached.id, occurrence: cached.due_at });
    if (lost) {
      await postpone();
      assert.equal(snapshot().tasks[0].due_at, cached.due_at);
      assert.equal(Date.parse(current.due_at), tomorrow);
    }
    await postpone();
    assert.deepEqual([Date.parse(snapshot().tasks[0].due_at), alarms, notice()], [tomorrow, [tomorrow], null]);
  });
}

test('Postpone can use a healthy task when the cached zone is unreadable', async () => {
  const task = row('task');
  seed({ tasks: [{ ...task, timezone: 'Invalid/Zone' }], calendar: {} });
  state.api.task = async () => task;
  state.api.updateTask = async (_: string, patch: object) => ({ ...task, ...patch });
  await click('POSTPONE', { id: task.id, occurrence: task.due_at });
  assert.equal(snapshot().tasks[0].timezone, task.timezone);
  assert.deepEqual(Object.values(snapshot().calendar), [1]);
});

for (const action of ['POSTPONE', 'COMPLETE']) {
  test(action + ' cannot restore a task after sign-out during the write', async () => {
    const task = row('task');
    seed({ tasks: [task] });
    let writes = 0;
    state.api.task = async () => task;
    state.api.updateTask = state.api.complete = async () => {
      writes++;
      await widgets.saveWidget(null);
      return action === 'POSTPONE' ? task : { status: 'done', task };
    };
    await click(action, { id: task.id, occurrence: task.due_at });
    assert.deepEqual([writes, snapshot().signedIn, openIds()], [1, false, []]);
  });
}

test('a queued widget check-in stops at sign-out', async () => {
  const habit = habitRow();
  seed({ habits: [habit] });
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const writes: number[] = [];
  state.api.setHabitLog = async (_: string, __: string, value: { count: number }) => {
    writes.push(value.count);
    started.resolve();
    await release.promise;
  };
  const first = click('HABIT', { id: habit.id });
  await started.promise;
  const second = click('HABIT', { id: habit.id });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(snapshot().habits[0].todayCount, 4);
  await widgets.saveWidget(null);
  release.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(writes, [3]);
});

test('a widget check-in rejected after sign-out cannot put an error on a new widget', async () => {
  const habit = habitRow();
  seed({ habits: [habit] });
  state.api.setHabitLog = async () => { await widgets.saveWidget(null); throw Error('offline'); };
  await click('HABIT', { id: habit.id });
  assert.equal(notice() ?? null, null);
});

test('a late alert check-in cannot replace a newer widget day', async () => {
  const habit = { ...habitRow(), date: '2026-12-23' };
  seed({ habits: [habit] });
  await widgets.widgetHabitChanged(habit.id, '2026-12-22', 1, () => 1);
  assert.deepEqual(snapshot().habits, [habit]);
});

test('missing or damaged habit rows leave the healthy one visible and tappable', async () => {
  const habit = habitRow();
  seed({ habits: [null, { ...habit, id: 'bad', timezone: 'Invalid/Zone' }, habit] });
  widgets.drawWidget('Habits', snapshot());
  assert.deepEqual(state.rows.map((r: { id: string }) => r.id), [habit.id]);
  const sent: number[] = [];
  state.api.setHabitLog = async (_: string, __: string, next: { count: number }) => sent.push(next.count);
  await click('HABIT', { id: 'bad' });
  await click('HABIT', { id: habit.id });
  assert.deepEqual(sent, [3]);
  await widgets.widgetHabitChanged(habit.id, habit.date, 4, () => 4);
  assert.equal(snapshot().habits[2].todayCount, 4);
});

test('a fresh list with a missing row and a bad zone still updates the other habits', async () => {
  const habit = { ...habitRow(), start_date: '2026-01-01' };
  seed();
  state.api.openTasks = state.api.projects = state.api.completionsSince = state.api.recentHabitLogs = async () => [];
  state.api.habits = async () => [null, { ...habit, id: 'bad', timezone: 'Invalid/Zone' }, habit];
  await click('REFRESH');
  assert.deepEqual(snapshot().habits.map((r: { id: string }) => r.id), [habit.id]);
});

test('an unreadable month or fractional step cannot poison calendar navigation', async () => {
  seed({ calendarOffset: 'bad' });
  widgets.drawWidget('Calendar', snapshot());
  await click('CALENDAR_MOVE', { by: 1 });
  await click('CALENDAR_MOVE', { by: 0.5 });
  assert.equal(snapshot().calendarOffset, 1);
});

test('a failed refresh after sign-out cannot repaint the old account’s tasks', async () => {
  seed({ tasks: [row('previous')] });
  state.api.openTasks = async () => { await widgets.saveWidget(null); throw Error('offline'); };
  state.api.projects = state.api.completionsSince = async () => [];
  await widgets.widgetTaskHandler({ widgetInfo: { widgetName: 'Habits' }, widgetAction: 'WIDGET_UPDATE',
    renderWidget: () => {} } as never);
  assert.equal(state.drawnSignedIn, false);
});

test('a refresh waiting on a tap stops if the widget signs out', async () => {
  const task = row('task');
  seed({ tasks: [task] });
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<typeof task>();
  let reads = 0;
  state.api.task = () => { started.resolve(); return release.promise; };
  state.api.openTasks = async () => { reads++; return [task]; };
  const postponing = click('POSTPONE', { id: task.id, occurrence: task.due_at });
  await started.promise;
  const refresh = click('REFRESH');
  await new Promise(resolve => setImmediate(resolve));
  await widgets.saveWidget(null);
  state.disk.delete('dayframe-account');
  release.resolve(task);
  await Promise.all([postponing, refresh]);
  assert.deepEqual([reads, openIds()], [0, []]);
});
