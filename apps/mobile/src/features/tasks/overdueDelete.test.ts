import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';
import { QueryClient } from '@tanstack/react-query';

import { keys } from '../../data/keys.ts';
import type { Task } from '../../lib/shared.ts';
import { type OverdueRow, overduePlan, overdueRows } from './overdueDelete.ts';

// The real task writes, toast, waiting deletes, links and reminders, with the account, the storage and the network replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = { disk: new Map(), haptics: [], who: 'A' };
  export let queryClient;
  export const setClient = client => { queryClient = client; };
  export const recordStorage = {
    getItem: async key => state.disk.get(key) ?? null,
    setItem: async (key, value) => { state.disk.set(key, value); }, removeItem: async key => { state.disk.delete(key); },
  };
  export const onRecordChange = () => () => {}, writePreference = async () => {}, getPreference = () => null;
  export const getPersonalPrefs = () => ({ dayStartHour: 0 }), usePersonalPrefs = getPersonalPrefs;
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
const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, networkMode: 'always', retry: false } } });

let removal: typeof import('./taskRemoval.ts');
let toast: typeof import('../../lib/toast.ts');
let data: typeof import('../../data/tasks.ts');
let links: typeof import('./taskLinks.ts').taskLinks;
let reminders: typeof import('../reminders/overrides.ts');
let restarted: typeof import('./pendingDeletes.ts');
let actions: ReturnType<typeof import('../../data/tasks.ts').useTaskActions>;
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
    // The same module as the next start of the app loads it: only what is on the disk is left.
    restarted = await import('./pendingDeletes.ts' + '?restart') as typeof restarted;
    actions = data.useTaskActions();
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
    ['a', 'delete', 3], ['r', 'skip', 1], ['e', 'keep', 0], ['bad', 'keep', 0],
    // Deleting it would end the series beneath it.
    ['b', 'keep', 1],
    // An overdue subtask goes alone when its parent is not overdue.
    ['c1', 'delete', 0],
  ]);
});

test('the plan reads every id again: gone, finished, moved and unticked ones stay out, and nothing new comes in', () => {
  const listed = ['a', 'sub', 'gone', 'done', 'moved', 'kept', 'r', 'e'];
  const tasks = [row('a'), row('sub', { parent_task_id: 'a' }), row('moved', { due_at: day(0) }), row('kept'), daily('r'), ended('e'), row('later')];
  const ticked = listed.filter(id => id !== 'kept');
  assert.deepEqual(plan(tasks, listed, ticked, [row('done', { completed_at: day(0) })]), { remove: ['a'], skip: ['r'], left: 1 });
  // Moved beneath a chosen one meanwhile: what was left out is not taken along.
  assert.deepEqual(plan([row('a'), row('mid', { parent_task_id: 'a', due_at: null }), row('kept', { parent_task_id: 'mid' })], ['a', 'kept'], ['a']),
    { remove: [], skip: [], left: 0 });
  assert.deepEqual(plan([], listed), { remove: [], skip: [], left: 0 });
});

let calls: string[];
let online: boolean;
let unhost: () => void;
const originalFetch = globalThis.fetch;
beforeEach(async () => {
  client.clear();
  calls = [];
  online = true;
  state.haptics = [];
  links.set({});
  unhost = toast.registerToastHost(toast.newToastHostId());
  globalThis.fetch = async (input, init) => {
    if (!online) throw new TypeError('offline');
    const { pathname } = new URL(String(input));
    calls.push(init?.method + ' ' + pathname);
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
  assert.equal(said(), '할 일 1개는 삭제하고, 반복 1개는 이번만 넘겼어요 · 반복 1개는 다음 일정을 못 정해 남겼어요');
  const moved = cached('r')!;
  assert.ok(moved.due_at! > now.toString(), 'the next occurrence');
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

test('repeating ones without a next date are left alone and said so', async () => {
  const ids = load(ended('e'), daily('bad', { recurrence_rule: 'nonsense' }));
  removal.deleteAllOverdue(ids, actions);
  await tick();
  assert.equal(said(), '반복 2개는 다음 일정을 못 정해 남겼어요');
  assert.deepEqual([shown(), calls, toast.getToastSnapshot().toast?.actionLabel], [['e', 'bad'], [], undefined]);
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
  assert.ok(cached('r')!.due_at! > now.toString());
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
