import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';
import { MutationCache, QueryClient } from '@tanstack/react-query';

import { keys } from '../../data/keys.ts';
import { nextDueAfterCompleteWith } from '../../data/optimistic.ts';
import { nextOccurrence, occurrenceFloor, type Task } from '../../lib/shared.ts';
import { skipTarget } from './batchUndo.ts';
import { heldPress, missedTarget, type OverdueRow, overduePlan, overdueRows, stillListed } from './overdueDelete.ts';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy.ts';

// The real task writes, toast, waiting deletes, links and reminders, with the account, the storage and the network replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = { disk: new Map(), haptics: [], who: 'A', dayStartHour: 0 };
  export let queryClient;
  export const setClient = client => { queryClient = client; };
  export const recordStorage = {
    getItem: async key => state.disk.get(key) ?? null,
    setItem: async (key, value) => { state.disk.set(key, value); }, removeItem: async key => { state.disk.delete(key); },
  };
  export const onRecordChange = () => () => {}, writePreference = async () => {}, getPreference = () => null;
  export const getPersonalPrefs = () => ({ dayStartHour: state.dayStartHour }), usePersonalPrefs = getPersonalPrefs;
  export const haptic = { warning: () => state.haptics.push('warning'), tap: () => state.haptics.push('tap') };
  export const claimedAccountId = () => 'A', accessToken = async () => 'h.' + btoa(JSON.stringify({ sub: 'A' })) + '.s', refreshedToken = accessToken;
  export const checkpointWrites = async () => {}, flushPersistedClient = async () => true, hold = async () => {}, settle = () => {};
  export const apiBase = 'https://example.invalid', env = { supabaseKey: 'anon', supabaseUrl: 'https://example.invalid' };
  let ids = 0; export const uuid = () => 'id' + ids++;
  export const useSyncExternalStore = (_, get) => get(), useEffect = run => { run(); }, useMemo = make => make(), useCallback = fn => fn, useState = value => [value, () => {}], useRef = current => ({ current }), useContext = () => null, createContext = () => ({});
  export const getCalendars = () => [{ timeZone: 'UTC' }], useCalendars = getCalendars, getLocales = () => [], Platform = { OS: 'android' }, AppState = { addEventListener: () => ({ remove() {} }) };
`);
const { state, setClient } = await import(mock);
const mocked = new Set(['@/features/sync/storage', '@/features/settings/prefsStore', '@/lib/haptics', '@/lib/ids', '@/data/client', './client', './auth', './env', 'react', 'react-native', 'expo-localization']);
// As in data/client.ts: what never reached the server is tried again, what it refused is told.
const client = new QueryClient({
  mutationCache: new MutationCache({ onError: () => toast.showToast('실패', { tone: 'error' }) }),
  defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, networkMode: 'always', retry: () => !online, retryDelay: 5 } },
});

let removal: typeof import('./taskRemoval.ts');
let toast: typeof import('../../lib/toast.ts');
let data: typeof import('../../data/tasks.ts');
let links: typeof import('./taskLinks.ts').taskLinks;
let reminders: typeof import('../reminders/overrides.ts');
let pending: typeof import('./pendingDeletes.ts');
let restarted: typeof pending;
let actions: ReturnType<typeof import('../../data/tasks.ts').useTaskActions>;
let flow: ReturnType<typeof import('./useTaskFlow.ts').useTaskFlow>;
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  // The hooks of React Query outside React: a write goes straight to its registered handler.
  const query = 'data:text/javascript,' + encodeURIComponent(`
    export * from '${import.meta.resolve('@tanstack/react-query')}';
    export const useIsRestoring = () => false;
    export const useMutation = ({ mutationKey }) => ({ mutate: vars => {
      const client = globalThis.overdueDeleteClient;
      void client.getMutationCache().build(client, { mutationKey }).execute(vars).catch(() => {});
    } });
  `);
  Object.assign(globalThis, { overdueDeleteClient: client });
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name === '@tanstack/react-query') return { shortCircuit: true, url: query };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !/\.ts(\?|$)/.test(name) ? name + '.ts' : name, context);
  } });
  try {
    setClient(client);
    data = await import('../../data/tasks.ts');
    removal = await import('./taskRemoval.ts');
    toast = await import('../../lib/toast.ts');
    ({ taskLinks: links } = await import('./taskLinks.ts'));
    reminders = await import('../reminders/overrides.ts');
    pending = await import('./pendingDeletes.ts');
    // The same module as the next start of the app loads it: only what is on the disk is left.
    restarted = await import('./pendingDeletes.ts' + '?restart') as typeof restarted;
    actions = data.useTaskActions();
    flow = (await import('./useTaskFlow.ts')).useTaskFlow();
  } finally { hooks.deregister(); }
});

const now = Temporal.Now.instant();
const day = (offset: number) => now.toZonedDateTimeISO('UTC').startOfDay().add({ days: offset }).add({ hours: 9 }).toInstant().toString();
const row = (id: string, extra: Partial<Task> = {}) => ({
  id, user_id: 'A', title: id, kind: 'focus', project_id: null, parent_task_id: null, completed_at: null, due_at: day(-2), all_day: true,
  timezone: 'UTC', recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null, ...extra,
}) as Task;
const daily = (id: string, extra: Partial<Task> = {}) =>
  row(id, { recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: day(-2), ...extra });
/** Where a missed all-day one goes. */
const TODAY = now.toZonedDateTimeISO('UTC').startOfDay().toInstant().toString();
/** Rules that give no next occurrence: a kind the app does not know, and an unreadable one. */
const ended = (id: string) => daily(id, { recurrence_rule: 'FREQ=DAILY;UNTIL=20200101T000000Z' });

const rowsOf = (tasks: Task[], ids = tasks.map(task => task.id), completed: Task[] = []) =>
  overdueRows(ids, { open: tasks, completed, now, dayStartHour: 0 });
const summary = (rows: OverdueRow[]) => rows.map(item => [item.task.id, item.effect, item.family.size - 1]);
const plan = (tasks: Task[], listed: string[], ticked = listed, completed: Task[] = []) => {
  const { remove, skip, left } = overduePlan(listed, new Set(ticked), { open: tasks, completed, now, dayStartHour: 0 });
  return { remove: remove.map(task => task.id), skip: skip.map(task => task.id), left };
};

test('rows say what happens to each: deleted with what is beneath it, passed over once, or kept', () => {
  const tasks = [
    row('a'), row('a1', { parent_task_id: 'a' }), row('a2', { parent_task_id: 'a1', due_at: null }),
    daily('r'), daily('r1', { parent_task_id: 'r' }), ended('e'), daily('bad', { recurrence_rule: 'nonsense' }),
    row('b', {}), daily('b1', { parent_task_id: 'b', due_at: day(3) }),
    row('future', { due_at: day(1) }), row('c1', { parent_task_id: 'future' }),
  ];
  assert.deepEqual(summary(rowsOf(tasks, undefined, [row('done', { parent_task_id: 'a', completed_at: day(-1) })])), [
    ['a', 'delete', 3], ['r', 'skip', 1], ['r1', 'skip', 0], ['e', 'keep', 0], ['bad', 'keep', 0],
    // Deleting it would end the series beneath it.
    ['b', 'keep', 1],
    // An overdue subtask goes alone when its parent is not overdue.
    ['c1', 'delete', 0],
  ]);
});

test('an overdue task shown by itself, beneath one that stays, is listed and cleared too', () => {
  // On 할 일 the undated task between them hides neither; the same beneath a one-off one goes with it.
  const under = (id: string) => [row(id + '1', { parent_task_id: id, due_at: null }), row(id + '2', { parent_task_id: id + '1' })];
  const tasks = [daily('r'), ...under('r'), ended('e'), ...under('e'), row('a'), ...under('a')], ids = ['r', 'r2', 'e', 'e2', 'a', 'a2'];
  assert.deepEqual(summary(rowsOf(tasks, ids)), [['r', 'skip', 2], ['r2', 'delete', 0], ['e', 'keep', 2], ['e2', 'delete', 0], ['a', 'delete', 2]]);
  assert.deepEqual(plan(tasks, ids), { remove: ['r2', 'e2', 'a'], skip: ['r'], left: 1 });
});

test('one that counts from its completion goes where completing or skipping it now would take it', () => {
  const clock = Temporal.Instant.from('2026-03-10T15:00:00Z');
  for (const [rule, next] of [['FREQ=WEEKLY', '2026-03-17'], ['FREQ=MONTHLY', '2026-04-10'], ['FREQ=DAILY;INTERVAL=3', '2026-03-13'],
    ['FREQ=DAILY', '2026-03-11'], ['FREQ=WEEKLY;BYDAY=MO,TH', '2026-03-12']]) for (const all_day of [true, false]) {
    const due = '2026-03-03T' + (all_day ? '00' : '09') + ':00:00Z';
    const task = daily('r', { due_at: due, recurrence_anchor_at: due, recurrence_rule: rule, recurrence_mode: 'completion', all_day });
    const target = missedTarget(task, clock, 0);
    assert.equal(target, next + due.slice(10), rule);
    assert.equal(target, skipTarget(task, clock));
    assert.equal(target, nextDueAfterCompleteWith(task, { occurrenceFloor, nextOccurrence }, clock.toString()));
  }
});

test('a missed repeating task goes to the first occurrence of the owner’s today, also when its time has passed', () => {
  const at = (due: string, extra: Partial<Task> = {}) => daily('r', { due_at: due, recurrence_anchor_at: due, all_day: false, ...extra });
  const target = (task: Task, clock: string, dayStartHour = 0) => missedTarget(task, Temporal.Instant.from(clock), dayStartHour);
  // Daily at 09:00, due yesterday, now 15:00: today's own is not given up.
  assert.equal(target(at('2026-03-09T09:00:00Z'), '2026-03-10T15:00:00Z'), '2026-03-10T09:00:00Z');
  // Weekly, due a week ago and again today; and all day.
  assert.equal(target(at('2026-03-03T09:00:00Z', { recurrence_rule: 'FREQ=WEEKLY' }), '2026-03-10T15:00:00Z'), '2026-03-10T09:00:00Z');
  assert.equal(target(at('2026-03-03T00:00:00Z', { recurrence_rule: 'FREQ=WEEKLY', all_day: true }), '2026-03-10T15:00:00Z'), '2026-03-10T00:00:00Z');
  // The day starts at 04:00: at 02:00 on the 10th it is still the 9th, at 04:00 no longer.
  assert.equal(target(at('2026-03-08T09:00:00Z'), '2026-03-10T02:00:00Z', 4), '2026-03-09T09:00:00Z');
  assert.equal(target(at('2026-03-08T00:00:00Z', { all_day: true }), '2026-03-10T02:00:00Z', 4), '2026-03-09T00:00:00Z');
  assert.equal(target(at('2026-03-08T09:00:00Z'), '2026-03-10T04:00:00Z', 4), '2026-03-10T09:00:00Z');
  // Seoul, 09:00 there: 16:00 UTC on the 9th is already the 10th.
  const seoul = at('2026-03-09T00:00:00Z', { timezone: 'Asia/Seoul' });
  assert.equal(target(seoul, '2026-03-09T16:00:00Z'), '2026-03-10T00:00:00Z');
  assert.equal(target(seoul, '2026-03-10T14:00:00Z'), '2026-03-10T00:00:00Z');
  // Moved to an earlier day before: the slot it was moved off does not come back.
  assert.equal(target(at('2026-03-09T09:00:00Z', { occurrence_at: '2026-03-10T09:00:00Z' }), '2026-03-10T15:00:00Z'), '2026-03-11T09:00:00Z');
});

test('a one-off stays if something repeating or left out may be beneath it, as far as the lists tell', () => {
  const lists = (open: Task[], completed?: Task[]) => ({ open, completed, now, dayStartHour: 0 });
  const removed = (open: Task[], completed: Task[] | undefined, listed: string[], ticked = listed) => {
    const { remove, skip, left } = overduePlan(listed, new Set(ticked), lists(open, completed));
    return [[...remove, ...skip].map(task => task.id), left];
  };
  const done = row('done', { parent_task_id: 'a', completed_at: day(-1) });
  // a → done → s, which repeats.
  const series = [row('a'), row('b'), daily('s', { parent_task_id: 'done', due_at: day(3) })];
  assert.deepEqual(removed(series, undefined, ['a', 'b']), [[], 2]);
  assert.deepEqual(removed(series, [done], ['a', 'b']), [['b'], 1]);
  // The same one step further down: the open task between them hides nothing.
  const deeper = [row('a'), row('mid', { parent_task_id: 'done', due_at: null }), daily('s', { parent_task_id: 'mid', due_at: day(3) })];
  assert.deepEqual(removed(deeper, undefined, ['a']), [[], 1]);
  // a → done → out, which was unticked.
  const out = [row('a'), row('b'), row('out', { parent_task_id: 'done' }), daily('r')];
  assert.deepEqual(removed(out, undefined, ['a', 'b', 'out', 'r'], ['a', 'b', 'r']), [['r'], 2]);
  assert.deepEqual(removed(out, [done], ['a', 'b', 'out', 'r'], ['a', 'b', 'r']), [['b', 'r'], 1]);
  // The list is there, but was read before the other phone finished that task.
  assert.deepEqual(removed(series, [], ['a', 'b']), [[], 2]);
  assert.deepEqual(removed(deeper, [row('old', { completed_at: day(-3) })], ['a']), [[], 1]);
  assert.deepEqual(removed(out, [], ['a', 'b', 'out', 'r'], ['a', 'b', 'r']), [['r'], 2]);
  // Nothing of the kind: they go without waiting for the list.
  assert.deepEqual(removed([row('a'), row('a1', { parent_task_id: 'a' }), daily('r')], undefined, ['a', 'r']), [['a', 'r'], 0]);
});

test('a ticked task moved elsewhere leaves the sheet for good, so midnight does not delete it unseen', () => {
  const tomorrow = now.add({ hours: 24 });
  const listed = ['a', 'moved', 'out'], ticked = new Set(['a', 'moved']);
  const open = [row('a'), row('moved', { due_at: day(0) }), row('out', { due_at: day(0) })];
  const left = stillListed(listed, ticked, overdueRows(listed, { open, completed: [], now, dayStartHour: 0 }));
  assert.deepEqual(left, ['a', 'out']);
  assert.equal(stillListed(left, ticked, overdueRows(left, { open, completed: [], now, dayStartHour: 0 })), left);
  assert.deepEqual(overduePlan(left, ticked, { open, completed: [], now: tomorrow, dayStartHour: 0 }).remove.map(task => task.id), ['a']);
});

test('a press acts on what the finger came down on, a screen reader’s on the latest', async () => {
  const held = heldPress(), ran: string[] = [], touches = (count: number) => ({ nativeEvent: { touches: Array(count).fill(0) } });
  const show = (name: string) => held(() => { ran.push(name); });
  // The first of the two is sent before or after the other.
  for (const order of [['onTouchStart', 'onPressIn'], ['onPressIn', 'onTouchStart']] as const) {
    for (const event of order) show('old')[event](touches(1));
    // Slid off, long enough for something new to come, and back; a second finger beside it.
    show('old').onPressOut();
    await new Promise(resolve => setTimeout(resolve, 520));
    show('new').onPressIn();
    show('new').onTouchStart(touches(2));
    show('new').onTouchEnd();
    show('new').onPress();
    show('new').onPressOut();
  }
  assert.deepEqual(ran.splice(0), ['old', 'old']);
  // A mouse or a key has no touch.
  show('old').onPressIn();
  show('new').onPressOut();
  show('new').onPress();
  show('new').onPress();
  assert.deepEqual(ran.splice(0), ['old', 'new']);
  // Lifted off the button: that press is over.
  show('old').onTouchStart(touches(1));
  show('old').onPressIn();
  show('old').onPressOut();
  show('old').onTouchEnd();
  await new Promise(resolve => setTimeout(resolve, 520));
  show('new').onPress();
  assert.deepEqual(ran, ['new']);
});

test('the plan reads every id again: gone, finished, moved and unticked ones stay out, and nothing new comes in', () => {
  const listed = ['a', 'sub', 'gone', 'done', 'moved', 'kept', 'r', 'e'];
  const tasks = [row('a'), row('sub', { parent_task_id: 'a' }), row('moved', { due_at: day(0) }), row('kept'), daily('r'), ended('e'), row('later')];
  const ticked = listed.filter(id => id !== 'kept');
  assert.deepEqual(plan(tasks, listed, ticked, [row('done', { completed_at: day(0) })]), { remove: ['a'], skip: ['r'], left: 1 });
  // Moved beneath a chosen one meanwhile: what was left out is not taken along.
  assert.deepEqual(plan([row('a'), row('mid', { parent_task_id: 'a', due_at: null }), row('kept', { parent_task_id: 'mid' })], ['a', 'kept'], ['a']),
    { remove: [], skip: [], left: 1 });
  assert.deepEqual(plan([], listed), { remove: [], skip: [], left: 0 });
});

let calls: string[];
let online: boolean;
/** Ids whose update the server refuses: the occurrence changed on another phone. */
let stale: Set<string>;
let unhost: () => void;
const originalFetch = globalThis.fetch;
beforeEach(async () => {
  client.clear();
  calls = [];
  online = true;
  stale = new Set();
  state.haptics = [];
  links.set({});
  unhost = toast.registerToastHost(toast.newToastHostId());
  globalThis.fetch = async (input, init) => {
    if (!online) throw new TypeError('offline');
    const { pathname } = new URL(String(input));
    calls.push(init?.method + ' ' + pathname);
    const id = pathname.split('/').at(-1)!;
    if (id === 'tasks_with_kind') return Response.json(client.getQueryData<Task[]>(keys.tasks));
    if (id === 'reschedule-overdue') return Response.json({ count: 0 });
    if (init?.method === 'PATCH' && stale.has(id)) return Response.json({ error: { code: 'STALE_RESOURCE', message: 'changed' } }, { status: 409 });
    const cached = client.getQueryData<Task[]>(keys.tasks)?.find(task => pathname.endsWith(task.id));
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(cached ?? {});
  };
  await tick();
});
afterEach(async () => {
  toast.dismissToast();
  await tick();
  unhost();
  // Past the guard against a second tap.
  await new Promise(resolve => setTimeout(resolve, removal.SECOND_TAP_MS + 20));
  globalThis.fetch = originalFetch;
});
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const load = (...tasks: Task[]) => { client.setQueryData(keys.tasks, tasks); client.setQueryData(keys.completedTasks, []); return tasks.map(task => task.id); };
const cached = (id: string) => client.getQueryData<Task[]>(keys.tasks)!.find(task => task.id === id);
const shown = () => client.getQueryData<Task[]>(keys.tasks)!.filter(task => !data.isTaskHidden(task.id)).map(task => task.id);
const said = () => toast.getToastSnapshot().toast?.message;
const waiting = () => JSON.parse(state.disk.get('dayframe-pending-deletes-v1') ?? '[]');

test('모두 삭제 is one tap: hidden at once, sent only when the 10-second toast closes, with links and reminders', async () => {
  const ids = load(row('a'), row('a1', { parent_task_id: 'a' }), row('b'), row('other', { due_at: day(1) }));
  links.set({ other: { kind: 'task', id: 'a1' }, b: { kind: 'habit', id: 'h' } });
  await reminders.loadReminderOverrides();
  reminders.setTaskReminder('a1', 10);
  removal.deleteAllOverdue(ids.slice(0, 3), actions);
  assert.equal(said(), '지난 할 일 2개를 삭제했어요');
  assert.equal(toast.getToastSnapshot().toast?.duration, 10_000);
  assert.deepEqual(shown(), ['other']);
  await tick();
  assert.deepEqual([calls, waiting(), state.haptics], [[], ['a', 'b'], ['warning']]);
  toast.dismissToast();
  await tick();
  assert.deepEqual(calls.filter(call => call.startsWith('DELETE')), ['DELETE /tasks/a', 'DELETE /tasks/b']);
  assert.deepEqual([shown(), waiting(), links.get()], [['other'], [], {}]);
  assert.equal((await reminders.loadReminderOverrides()).tasks.a1, undefined);
});

test('one undo takes back both the deletes and the passed over occurrences', async () => {
  const before = day(-2);
  const ids = load(row('a'), row('a1', { parent_task_id: 'a' }), daily('r', { due_at: before, occurrence_at: day(-3) }), ended('e'));
  removal.deleteAllOverdue(ids, actions);
  await tick();
  assert.equal(said(), '할 일 1개는 삭제하고, 반복 1개는 이번만 넘겼어요 · ' + copy.kept(1));
  const moved = cached('r')!;
  assert.equal(moved.due_at, TODAY, 'the next occurrence');
  assert.equal(moved.recurrence_rule, 'FREQ=DAILY');
  assert.deepEqual(shown(), ['r', 'e']);
  assert.equal(toast.triggerActiveToastAction(), true);
  await tick();
  assert.deepEqual(shown(), ['a', 'a1', 'r', 'e']);
  assert.equal(Temporal.Instant.from(cached('r')!.due_at!).toString(), Temporal.Instant.from(before).toString());
  assert.equal(cached('r')!.occurrence_at, day(-3));
  assert.deepEqual([waiting(), calls.filter(call => call.startsWith('DELETE'))], [[], []]);
});

test('a second tap changes nothing, not even the undo, and only what the bar listed goes', async () => {
  const [a, r] = load(row('a'), daily('r'), row('unlisted'));
  removal.deleteAllOverdue([a, r], actions);
  const first = toast.getToastSnapshot().toast;
  removal.deleteAllOverdue([a, r], actions);
  removal.deleteAllOverdue(['unlisted'], actions);
  await tick();
  assert.equal(toast.getToastSnapshot().toast, first);
  assert.equal(calls.filter(call => call === 'PATCH /tasks/r').length, 1);
  assert.deepEqual(shown(), ['r', 'unlisted']);
});

test('what cannot go is left alone and said so: no next date, or a repeating subtask', async () => {
  const ids = load(ended('e'), daily('bad', { recurrence_rule: 'nonsense' }), row('one'), daily('sub', { parent_task_id: 'one', due_at: day(3) }));
  removal.deleteAllOverdue(ids, actions);
  await tick();
  assert.equal(said(), copy.kept(3));
  assert.deepEqual([shown(), calls, toast.getToastSnapshot().toast?.actionLabel], [ids, [], undefined]);
});

test('today’s own occurrence stays when a missed one is passed over, and is still there after undo', async () => {
  const midnight = (offset: number) => now.toZonedDateTimeISO('UTC').startOfDay().add({ days: offset }).toInstant().toString();
  // At 00:00 every day, so today's time has always passed.
  const ids = load(daily('r', { due_at: midnight(-1), recurrence_anchor_at: midnight(-1), all_day: false }));
  removal.deleteAllOverdue(ids, actions);
  await tick();
  assert.equal(cached('r')!.due_at, midnight(0));
  toast.triggerActiveToastAction();
  await tick();
  assert.equal(cached('r')!.due_at, midnight(-1));
});

test('one refused by the server: the undo stays for the rest and leaves that one alone, then the failure is said', async () => {
  const ids = load(daily('r'), daily('s'), row('a'));
  stale = new Set(['r']);
  removal.deleteAllOverdue(ids, actions);
  const undoToast = toast.getToastSnapshot().toast;
  await tick();
  assert.equal(toast.getToastSnapshot().toast, undoToast, 'the undo is not covered');
  // What the other phone made of it, read since: left alone.
  client.setQueryData<Task[]>(keys.tasks, list => list?.map(task => (task.id === 'r' ? { ...task, due_at: day(5) } : task)));
  stale = new Set();
  calls = [];
  assert.equal(toast.triggerActiveToastAction(), true);
  assert.equal(said(), '실패');
  await tick();
  assert.deepEqual(calls, ['PATCH /tasks/s']);
  assert.deepEqual([cached('r')!.due_at, cached('s')!.due_at, shown()], [day(5), day(-2), ids]);
});

test('only repeating ones, one refused: the undo is not lost either, before or after the list is read again', async () => {
  const ids = load(daily('r'), daily('s'));
  stale = new Set(['r']);
  removal.deleteAllOverdue(ids, actions);
  await tick();
  stale = new Set();
  calls = [];
  assert.equal(toast.triggerActiveToastAction(), true);
  await tick();
  // The list does not tell that it was refused: asking again changes nothing there.
  assert.deepEqual([calls, cached('r')!.due_at, cached('s')!.due_at], [['PATCH /tasks/r', 'PATCH /tasks/s'], day(-2), day(-2)]);
});

test('the undo also takes back one that a late answer shows on its old date, or not at all', async () => {
  const ids = load(daily('late'), daily('fresh'));
  const before = client.getQueryData<Task[]>(keys.tasks)!;
  removal.deleteAllOverdue(ids, actions);
  await tick();
  // Read before the moves arrived; one was made on this phone and had not reached the server either.
  client.setQueryData(keys.tasks, before.filter(task => task.id === 'late'));
  calls = [];
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual(calls, ['PATCH /tasks/late', 'PATCH /tasks/fresh']);
});

test('what repeats by the time the delete is sent, or has something repeating beneath it, is shown again instead', async () => {
  const ids = load(row('a'), row('b'), row('b1', { parent_task_id: 'b', due_at: null }), row('c'));
  links.set({ a: { kind: 'habit', id: 'h' }, c: { kind: 'habit', id: 'h' } });
  removal.deleteAllOverdue(ids, actions);
  await tick();
  assert.deepEqual([shown(), waiting()], [[], ['a', 'b', 'c']]);
  client.setQueryData<Task[]>(keys.tasks, list => list?.map(task => (
    task.id === 'a' || task.id === 'b1' ? { ...task, recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: day(-2) } : task)));
  toast.dismissToast();
  await tick();
  assert.deepEqual(calls.filter(call => call.startsWith('DELETE')), ['DELETE /tasks/c']);
  assert.deepEqual([shown(), waiting(), Object.keys(links.get())], [['a', 'b', 'b1'], [], ['a']]);
});

test('the undo does not write over a date set elsewhere since', async () => {
  const ids = load(daily('r'), daily('s'));
  removal.deleteAllOverdue(ids, actions);
  await tick();
  client.setQueryData<Task[]>(keys.tasks, list => list?.map(task => (task.id === 'r' ? { ...task, due_at: day(4) } : task)));
  calls = [];
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual([calls, cached('r')!.due_at, cached('s')!.due_at], [['PATCH /tasks/s'], day(4), day(-2)]);
});

test('an undo at once, before the list shows the move, still takes it back', async () => {
  const ids = load(daily('r'));
  removal.deleteAllOverdue(ids, actions);
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual([calls, cached('r')!.due_at], [['PATCH /tasks/r', 'PATCH /tasks/r'], day(-2)]);
});

test('모두 오늘로 leaves what waits behind a delete: it is sent first, and the undo does not touch it', async () => {
  const [a, b] = load(row('a'), row('b'));
  removal.deleteOverdue([a], new Set([a]), actions);
  await tick();
  const undo = flow.moveOverdueToday([cached(b)!]);
  await tick();
  assert.deepEqual(calls.filter(call => !call.startsWith('GET')), ['DELETE /tasks/a', 'POST /tasks/reschedule-overdue']);
  calls = [];
  undo();
  await tick();
  assert.deepEqual([calls, cached('b')!.due_at], [['PATCH /tasks/b'], day(-2)]);
});

test('deleted and then 모두 오늘로 in one batch of the assistant: the undo puts back the date and time of both', async () => {
  const at = day(-2);
  const [a, b] = load(row('a', { all_day: false }), row('b'));
  data.hideTasks([a]);
  const held = pending.deferDelete([a], actions.remove);
  const undo = flow.moveOverdueToday([cached(a)!, cached(b)!]);
  // What the server made of the hidden one, read since.
  client.setQueryData<Task[]>(keys.tasks, list => list?.map(task => ({ ...task, due_at: TODAY })));
  await tick();
  held.undo();
  data.unhideTasks([a]);
  undo();
  await tick();
  assert.deepEqual([shown(), cached('a')!.due_at, cached('a')!.all_day, cached('b')!.due_at], [['a', 'b'], at, false, at]);
});

test('the sheet deletes the ticked ones, says when only repeating ones or nothing was left', async () => {
  let ids = load(row('a'), row('b'), daily('r'));
  removal.deleteOverdue(ids, new Set(['a']), actions);
  assert.deepEqual([said(), shown()], ['할 일 1개를 삭제했어요', ['b', 'r']]);
  removal.deleteOverdue(ids, new Set(['r']), actions);
  assert.equal(said(), '반복 할 일 1개는 이번만 넘겼어요');
  await tick();
  calls = [];
  // Finished or moved on the other phone while the sheet was open.
  ids = load(row('a', { due_at: day(0) }));
  removal.deleteOverdue(['a', 'x'], new Set(['a', 'x']), actions);
  await tick();
  assert.deepEqual([said(), calls, shown()], ['삭제할 지난 할 일이 없어요', [], ids]);
});

test('offline: hidden and moved at once, undone without the server, and the deletes stay remembered', async () => {
  online = false;
  const ids = load(row('a'), daily('r'));
  removal.deleteAllOverdue(ids, actions);
  await tick();
  assert.deepEqual([shown(), waiting()], [['r'], ['a']]);
  assert.equal(cached('r')!.due_at, TODAY);
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual([shown(), cached('r')!.due_at, waiting()], [['a', 'r'], day(-2), []]);
});

test('killed during the toast: the next start finishes the confirmed deletes and nothing else', async () => {
  const ids = load(row('a'), row('kept'), daily('r'), ended('e'));
  removal.deleteOverdue(ids, new Set(['a', 'r', 'e']), actions);
  await tick();
  const disk = new Map(state.disk);
  calls = [];
  data.unhideTasks(ids);
  // The first call starts reading the disk, as the first render does.
  restarted.useFinishPendingDeletes();
  await tick();
  restarted.useFinishPendingDeletes();
  await tick();
  assert.deepEqual(JSON.parse(disk.get('dayframe-pending-deletes-v1') as string), ['a']);
  assert.deepEqual([calls, shown(), waiting()], [['DELETE /tasks/a'], ['kept', 'r', 'e'], []]);
  assert.equal(cached('r')!.recurrence_rule, 'FREQ=DAILY');
});
