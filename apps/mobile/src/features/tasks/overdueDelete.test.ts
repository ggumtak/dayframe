import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, before, beforeEach, test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';
import { dehydrate, hydrate, MutationCache, QueryClient } from '@tanstack/react-query';

import { OPERATIONS } from '../../../../../packages/shared/operations.ts';
import { completionPlan } from '../../../../../packages/shared/completionPlan.ts';
import { keys, writes } from '../../data/keys.ts';
import { matchesCombo } from '../keyboard/normalize.ts';
import type { KeyHandler } from '../keyboard/types.ts';
import { dueBucket, logicalToday } from '../../lib/dayMath.ts';
import { movedOccurrenceSlot, type Task } from '../../lib/shared.ts';
import { parsePending } from './pendingDeletesModel.ts';
import * as rowsOf from './overdueDelete.ts';
import { deletePlan } from './batchUndo.ts';
import { splitToday } from './todayList.ts';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy.ts';

// The real task writes, toast, waiting deletes, links and reminders, with the account, the storage and the network replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = { disk: new Map(), haptics: [], who: 'A', dayStartHour: 0 };
  export let queryClient;
  export const setClient = client => { queryClient = client; };
  export const recordStorage = {
    getItem: async key => state.disk.get(key) ?? null,
    setItem: async (key, value) => { state.disk.set(key, value); if (key === 'dayframe-pending-deletes-v1') state.saved.push(value); }, removeItem: async key => { state.disk.delete(key); },
  };
  export const onRecordChange = () => () => {}, writePreference = async () => {}, getPreference = () => null;
  export const getPersonalPrefs = () => ({ dayStartHour: state.dayStartHour }), usePersonalPrefs = getPersonalPrefs;
  export const haptic = { warning: () => state.haptics.push('warning'), success: () => state.haptics.push('success'), tap: () => state.haptics.push('tap') };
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
let apps: typeof import('../appLink/taskApps.ts').taskApps;
let reminders: typeof import('../reminders/overrides.ts');
let restarted: typeof import('./pendingDeletes.ts');
let flow: ReturnType<typeof import('./useTaskFlow.ts').useTaskFlow>;
let skip: typeof import('./batchSkip.ts').batchSkip;
let dates: typeof import('../../lib/dates.ts');
let shared: typeof import('../../lib/shared.ts');
let lists: Record<string, unknown>;
let launches = 0;
before(() => launch());
async function launch() {
  const boot = ++launches;
  const src = new URL('../../', import.meta.url).href;
  // The hooks of React Query outside React: a write goes straight to its registered handler.
  const query = 'data:text/javascript,' + encodeURIComponent(`
    export * from '${import.meta.resolve('@tanstack/react-query')}';
    export const useIsRestoring = () => false;
    export const useQuery = ({ queryKey }) => ({ data: globalThis.overdueDeleteClient.getQueryData(queryKey) });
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
    const resolved = next(name.startsWith('@/') ? src + name.slice(2) + '.ts'
      : name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
    if (/\/(tasks|useTaskFlow|toast|taskRemoval|pendingDeletes)\.ts$/.test(resolved.url)) resolved.url += '?launch=' + boot;
    return resolved;
  } });
  try {
    setClient(client);
    data = await import('../../data/tasks.ts');
    ({ batchSkip: skip } = await import('./batchSkip.ts'));
    removal = await import('./taskRemoval.ts');
    toast = await import('../../lib/toast.ts');
    ({ taskLinks: links } = await import('./taskLinks.ts'));
    ({ taskApps: apps } = await import('../appLink/taskApps.ts'));
    reminders = await import('../reminders/overrides.ts');
    restarted = await import('./pendingDeletes.ts');
    flow = (await import('./useTaskFlow.ts')).useTaskFlow();
    dates = await import('../../lib/dates.ts');
    shared = await import('../../lib/shared.ts');
    lists = Object.assign({}, ...await Promise.all([import('./todayList.ts'), import('./dayEntries.ts'), import('./planningDays.ts'),
      import('./weekNav.ts'), import('./taskKind.ts'), import('./nextTask.ts'), import('../planning/review.ts'), import('../../lib/occurrences.ts'), import('./todayOrder.ts')]));
  } finally { hooks.deregister(); }
}

const now = Temporal.Instant.from('2026-03-10T15:00:00Z');
const midnight = now.toZonedDateTimeISO('UTC').startOfDay().toInstant();
const day = (days: number, hours = 9) => midnight.add({ hours: 24 * days + hours }).toString();
const row = (id: string, extra: Partial<Task> = {}) => ({
  id, user_id: 'A', updated_at: day(-3), title: id, notes: null, priority: 4, position: 0, section_id: null, duration_minutes: null, kind: 'focus', project_id: null, parent_task_id: null, completed_at: null, due_at: day(-2), all_day: true,
  timezone: 'UTC', recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null, ...extra,
}) as Task;
const daily = (id: string, extra: Partial<Task> = {}) =>
  row(id, { recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: day(-2), ...extra });
const TOMORROW = day(1, 0);
const ended = (id: string) => daily(id, { recurrence_rule: 'FREQ=DAILY;UNTIL=20200101T000000Z' });

const late = (task: Task) => dueBucket(task, 0, now) === 'overdue';
const summary = (open: Task[], shown = open.map(t => t.id), completed?: Task[]) => {
  const can = rowsOf.rowCheck({ open, completed });
  return rowsOf.overdueRows(open.filter(t => shown.includes(t.id)), { open, completed }, late)
    .map(row => [row.task.id, can(row) ? row.effect : 'keep', row.family.size - 1]);
};

test('a parent that would take a repeating descendant is kept, a finished series under a finished child too; a skip takes nothing', () => {
  const mid = row('mid', { parent_task_id: 'parent', completed_at: day(-1) });
  const repeat = daily('series', { parent_task_id: 'mid', due_at: day(4) });
  for (const [open, completed] of [[[repeat], [mid]], [[], [mid, { ...repeat, completed_at: day(-1) }]]]) {
    assert.deepEqual(summary([row('parent'), ...open], ['parent'], completed), [['parent', 'keep', 2]]);
    assert.deepEqual(summary([daily('parent'), ...open], ['parent'], completed), [['parent', 'skip', 0]]);
  }
});

test('an unknown parent cannot hide a grandchild from a cascading delete', () => {
  const tasks = [row('parent'), row('other'), row('child', { parent_task_id: 'missing' }), daily('r')];
  assert.deepEqual(summary(tasks), [['parent', 'keep', 0], ['other', 'keep', 0], ['child', 'keep', 0], ['r', 'skip', 0]]);
  const done = row('missing', { parent_task_id: 'parent', completed_at: day(-1) });
  assert.deepEqual(summary(tasks, undefined, [done]), [['parent', 'delete', 2], ['other', 'delete', 0], ['child', 'delete', 0], ['r', 'skip', 0]]);
});

test('overdue deletion is excluded from both command surfaces and documented as screen only', () => {
  assert.deepEqual(OPERATIONS.filter(op => /overdue.*delete|delete.*overdue/.test(op.id)), []);
  const doc = readFileSync(new URL('../../../../../docs/action-parity.md', import.meta.url), 'utf8');
  assert.match(doc, /^\|T\d+ overdue delete\|.*\|none\|none\|.*\|excluded: .*screen.*\|\r?$/m);
});

let patches: unknown[], done: string[][], calls: string[], online: boolean, unhost: () => void;
let server: Map<string, Task>;
const originalFetch = globalThis.fetch;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const refresh = () => {
  const tasks = structuredClone([...server.values()]);
  client.setQueryData(keys.tasks, tasks.filter(task => !task.completed_at));
  client.setQueryData(keys.completedTasks, tasks.filter(task => task.completed_at));
};
const load = (...tasks: Task[]) => {
  server = new Map(tasks.map(task => [task.id, task]));
  refresh();
  return tasks.map(task => task.id);
};
const cached = (id: string) => data.useTasks().data?.find(task => task.id === id);
const shown = () => data.useTasks().data!.map(task => task.id);
const said = () => toast.getToastSnapshot().toast?.message;
const waiting = () => parsePending(state.disk.get('dayframe-pending-deletes-v1') ?? '[]');
const sent = () => calls.filter(call => !call.startsWith('GET'));
let elapsed = 0;
beforeEach(async t => {
  assert.ok('mock' in t);
  client.clear();
  state.dayStartHour = 0;
  online = true;
  calls = [];
  patches = [];
  done = [];
  state.saved = [];
  state.haptics = [];
  links.set({});
  elapsed += 1000;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(Temporal.Now, 'instant', () => now);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: now.epochMilliseconds });
  unhost = toast.registerToastHost(toast.newToastHostId());
  globalThis.fetch = async (input, init) => {
    if (!online) throw new TypeError('offline');
    const { pathname, searchParams } = new URL(String(input));
    const id = pathname.split('/').at(-1)!;
    calls.push(init?.method + ' ' + pathname);
    if (id === 'tasks_with_kind') {
      const parents = searchParams.get('parent_task_id')?.slice(4, -1).split(',');
      // In the app a write to a task stops this read, so it only ends after them.
      if (searchParams.get('completed_at') === 'not.is.null') for (let i = 0; i < 20; i++) await tick();
      return Response.json([...server.values()].filter(t => parents ? parents.includes(t.parent_task_id!) : !!t.completed_at === (searchParams.get('completed_at') === 'not.is.null')));
    }
    if (id === 'reschedule-overdue') {
      for (const task of server.values()) if (task.due_at && task.due_at < day(0, 0)) task.due_at = day(0, 0);
      return Response.json({ count: 0 });
    }
    if (id === 'complete') {
      const task = server.get(pathname.split('/').at(-2)!)!;
      const { completed_at = now.toString() } = JSON.parse(String(init!.body)), due = task.due_at;
      done.push([task.id, completed_at]);
      if (task.recurrence_rule) task.due_at = data.nextDueAfterComplete(task, completed_at);
      else task.completed_at = completed_at;
      return Response.json({ task, completed_at, occurrence_due_at: due });
    }
    if (id === 'reopen') {
      const task = server.get(pathname.split('/').at(-2)!)!;
      task.completed_at = null;
      return Response.json(task);
    }
    // The DELETE route returns 204 even if the first request already removed the row.
    if (init?.method === 'DELETE') {
      const drop = (root: string) => {
        server.delete(root);
        for (const item of server.values()) if (item.parent_task_id === root) drop(item.id);
      };
      drop(id);
      return new Response(null, { status: 204 });
    }
    const task = server.get(id);
    if (!task) return new Response(null, { status: 404 });
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body));
      patches.push([id, patch]);
      if (patch.preserve_recurrence) {
        if (task.due_at === patch.due_at) return Response.json(task);
        if (task.due_at !== patch.expected_due_at || !task.recurrence_rule || task.completed_at) return new Response(null, { status: 409 });
        task.occurrence_at = movedOccurrenceSlot(task, patch.due_at);
        task.due_at = patch.due_at;
      } else Object.assign(task, patch);
      task.updated_at = now.toString();
    }
    return Response.json(task);
  };
  await tick();
});
afterEach(async () => {
  online = true;
  while (toast.getToastSnapshot().toast) toast.dismissToast();
  await tick();
  unhost();
  globalThis.fetch = originalFetch;
});

/** The rows as a screen showed them, held until the call. */
const prepare = (shown: string[]) => {
  const open = data.useTasks().data ?? [];
  const rows = rowsOf.overdueRows(shown.flatMap(id => open.find(t => t.id === id) ?? []), { open, completed: data.useCompletedTasks().data });
  return () => removal.deleteOverdue(data.useTaskActions(), rows);
};
const clearAll = (ids: string[]) => prepare(ids)();

test('모두 삭제 is one tap: hidden at once, sent only when the 10-second toast closes, with links and reminders', async t => {
  load(row('a'), row('a1', { parent_task_id: 'a' }), row('b'), row('other', { due_at: day(1) }));
  links.set({ other: { kind: 'task', id: 'a1' }, b: { kind: 'habit', id: 'h' } });
  await reminders.loadReminderOverrides();
  reminders.setTaskReminder('a1', 10);
  clearAll(['a', 'b']);
  assert.equal(said(), '지난 할 일 2개를 삭제했어요.');
  assert.equal(toast.getToastSnapshot().toast?.duration, 10_000);
  assert.deepEqual(shown(), ['other']);
  await tick();
  assert.deepEqual([calls, waiting(), state.haptics], [[], ['a', 'b'], ['warning']]);
  t.mock.timers.tick(9_999);
  assert.deepEqual(sent(), []);
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(sent(), ['DELETE /tasks/a', 'DELETE /tasks/b']);
  assert.deepEqual([shown(), waiting(), links.get()], [['other'], [], {}]);
  assert.equal((await reminders.loadReminderOverrides()).tasks.a1, undefined);
});

test('mixed selection skips immediately and one undo restores both, even offline', async t => {
  online = false;
  const before = daily('r', { due_at: day(-1), recurrence_mode: 'completion', occurrence_at: day(-3) });
  const ids = load(row('a'), row('child', { parent_task_id: 'a' }), before, ended('e'), row('unlisted'));
  clearAll(['a', 'r', 'e']);
  const first = toast.getToastSnapshot().toast;
  await tick();
  assert.equal(said(), copy.done(1, 1) + ' ' + copy.kept(1));
  assert.equal(first?.duration, 10_000);
  assert.equal(first?.actionLabel, '실행 취소');
  assert.deepEqual([shown(), waiting(), cached('r')!.due_at], [['r', 'e', 'unlisted'], ['a'], TOMORROW]);
  assert.equal(cached('r'), client.getQueryData<Task[]>(keys.tasks)!.find(t => t.id === 'r'));
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  t.mock.timers.tick(0);
  assert.deepEqual([shown(), cached('r'), waiting(), sent()], [ids, before, [], []]);
  const queue = client.getMutationCache().getAll();
  assert.deepEqual(queue.map(m => [m.options.mutationKey, m.meta]), [[writes.updateTask, undefined], [writes.updateTask, undefined]]);
  online = true;
  t.mock.timers.tick(5);
  await tick();
  assert.deepEqual(sent(), ['PATCH /tasks/r', 'PATCH /tasks/r']);
  assert.equal(server.get('r')?.due_at, day(-1));
});

test('schedule and completion repeats use the batch floor, including an occurrence moved off its slot', async () => {
  const ids = load(daily('scheduled', { all_day: false }), daily('completion', { recurrence_mode: 'completion' }),
    daily('weekly', { recurrence_rule: 'FREQ=WEEKLY', recurrence_mode: 'completion' }),
    daily('moved', { occurrence_at: day(3) }));
  clearAll(ids);
  await tick();
  assert.deepEqual(ids.map(id => cached(id)?.due_at), [day(1), TOMORROW, day(7, 0), day(4, 0)]);
  assert.deepEqual(calls, ids.map(id => 'PATCH /tasks/' + id));
  assert.deepEqual(state.saved, []);
  assert.equal(said(), copy.done(0, 4));
  toast.dismissToast();
  await tick();
  assert.equal(calls.length, 4);
});

test('checking the 9am daily at 7am completes today’s actual occurrence', async t => {
  const early = now.subtract({ hours: 8 });
  t.mock.timers.setTime(early.epochMilliseconds);
  t.mock.method(Temporal.Now, 'instant', () => early);
  clearAll(load(daily('r', { due_at: day(-1), all_day: false })));
  await tick();
  assert.equal(server.get('r')?.due_at, day(0));
  flow.complete(cached('r')!);
  await tick();
  const check = client.getMutationCache().find({ mutationKey: writes.completeTask });
  assert.equal((check?.state.variables as import('../../data/tasks.ts').CompleteTaskVars).occurrence_due_at, day(0));
  assert.deepEqual(sent(), ['PATCH /tasks/r', 'POST /tasks/r/complete']);
});

test('postponing or skipping the new occurrence uses the actual saved date', async () => {
  clearAll(load(daily('postpone'), daily('skip')));
  await tick();
  flow.postpone(cached('postpone')!);
  flow.skipOccurrence(cached('skip')!);
  await tick();
  assert.equal(server.get('skip')?.due_at, day(2, 0));
  assert.equal(server.get('postpone')?.due_at, cached('postpone')?.due_at);
  for (const mutation of client.getMutationCache().getAll()) assert.equal(mutation.state.status, 'success');
});

test('a move replacing the toast sees the skipped weekly task on its real next date', async () => {
  load(row('a'), daily('weekly', { recurrence_rule: 'FREQ=WEEKLY' }), row('remaining'));
  clearAll(['a', 'weekly']);
  await tick();
  const next = cached('weekly')!.due_at;
  controls(true).render('PlanDaySheet', [cached('remaining')!]).get('모두 오늘로')!.onPress();
  await tick();
  assert.equal(server.get('remaining')!.due_at, day(0, 0));
  assert.equal(server.get('weekly')!.due_at, next);
  assert.equal(server.has('a'), false);
});

test('completing a parent during the toast still deletes its hidden child, as after any other delete', async t => {
  load(row('today', { due_at: day(0) }), row('past', { parent_task_id: 'today' }), row('future', { parent_task_id: 'past', due_at: day(5) }));
  clearAll(['past']);
  controls().render('TaskRow', [cached('today')!]).get('today 완료')!.onPress();
  await tick();
  t.mock.timers.tick(160);
  await tick();
  assert.deepEqual([...server.values()].map(t => [t.id, !!t.completed_at]), [['today', true]]);
});

test('what cannot go is left alone and said so: no next date, or a repeating subtask', async () => {
  const ids = load(ended('e'), daily('bad', { recurrence_rule: 'nonsense' }), row('one'), daily('sub', { parent_task_id: 'one', due_at: day(3) }));
  clearAll(ids.slice(0, 3));
  await tick();
  assert.equal(said(), copy.kept(3));
  assert.deepEqual([shown(), calls, toast.getToastSnapshot().toast?.actionLabel], [ids, [], undefined]);
});

test('the message names what was deleted, or skipped when that was all', async () => {
  load(row('a'), row('b'), daily('r'));
  clearAll(['a']);
  assert.deepEqual([said(), shown()], ['지난 할 일 1개를 삭제했어요.', ['b', 'r']]);
  clearAll(['r']);
  assert.equal(said(), '반복 할 일 1개는 이번만 건너뛰었어요.');
  await tick();
});

// A mutation before, during or between network attempts is pending in all three cases.
function saving(key: readonly string[], variables: unknown, state = {}) {
  const cache = client.getMutationCache();
  const mutation = cache.build(client, { mutationKey: key, scope: { id: 'edits' } }, {
    status: 'pending', variables, isPaused: false, failureCount: 0, ...state,
  } as never);
  return () => cache.remove(mutation);
}

test('a task being saved, or one above or below it, is kept', async t => {
  const ids = ['parent', 'child', 'repeat', 'tags', 'copy', 'fresh', 'free'];
  const tasks = [row('parent'), row('mid', { parent_task_id: 'parent', completed_at: day(-1) }),
    row('deep', { parent_task_id: 'mid' }), row('above'), row('child', { parent_task_id: 'above' }),
    daily('repeat'), row('tags'), row('copy'), row('fresh'), row('free')];
  load(...tasks);
  saving(writes.updateTask, { id: 'deep', patch: { notes: 'x' } }, { isPaused: true });
  online = false;
  const actions = data.useTaskActions();
  actions.update('repeat', { priority: 1 }); // Retrying.
  actions.update('above', { priority: 2 }); // Queued behind the first.
  await tick();
  saving(writes.setTaskTags, { taskId: 'tags' });
  saving(writes.createTask, { id: 'x', copyOf: 'copy', input: {} });
  saving(writes.createTask, { id: 'y', input: { parent_task_id: 'fresh' } });
  clearAll(ids);
  assert.equal(said(), copy.done(1) + ' ' + copy.kept(6));
  assert.deepEqual(waiting(), ['free']);
  assert.deepEqual(shown(), tasks.filter(t => !t.completed_at && t.id !== 'free').map(t => t.id));
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual(sent(), []);
  online = true;
  t.mock.timers.tick(5);
  await tick();
  assert.deepEqual(sent(), ['PATCH /tasks/repeat', 'PATCH /tasks/above']);
});

test('the last check keeps what is gone, finished, hidden, moved, being saved, changed its effect or takes something new', () => {
  const ids = load(row('gone'), row('done'), row('hidden'), row('tree'), row('one'), daily('series'), daily('advanced'), row('moved'),
    row('moved-child'), row('edit'), row('saving'), row('waiting'), row('lost-child'), row('repeat-child'));
  server.set('lost', row('lost', { parent_task_id: 'lost-child' }));
  server.set('deep', row('deep', { parent_task_id: 'moved-child' }));
  server.set('child', row('child', { parent_task_id: 'repeat-child', completed_at: day(-3) }));
  refresh();
  const finish = saving(writes.updateTask, { id: 'waiting' });
  const run = prepare(ids);
  finish();
  server.delete('gone');
  server.delete('lost');
  server.get('done')!.completed_at = day(0);
  data.hideTasks(['hidden']);
  server.set('one', daily('one'));
  server.set('series', row('series'));
  server.get('advanced')!.due_at = day(0, 0);
  server.get('moved')!.due_at = day(1);
  server.get('deep')!.due_at = day(1);
  server.set('new', row('new', { parent_task_id: 'tree', completed_at: day(-1) }));
  server.get('child')!.recurrence_rule = 'FREQ=DAILY';
  Object.assign(server.get('edit')!, { notes: 'changed', due_at: day(-2).replace('Z', '+00:00') });
  server.set('arrived', row('arrived'));
  const stop = saving(writes.updateTask, { id: 'saving' });
  refresh();
  run();
  assert.deepEqual([waiting(), calls], [['edit', 'waiting', 'lost-child'], []]);
  assert.equal(said(), copy.done(3) + ' ' + copy.kept(11));
  assert.ok(toast.triggerActiveToastAction());
  stop();
  data.unhideTasks(['hidden']);
});

test('changes known only to the server are outside the last check and an ordinary queued delete', async t => {
  online = false;
  clearAll(load(row('a')));
  toast.dismissToast();
  await tick();
  assert.deepEqual(shown(), []);
  const [mutation] = client.getMutationCache().getAll();
  assert.deepEqual([mutation.options.mutationKey, mutation.state.variables, mutation.meta], [writes.deleteTask, 'a', undefined]);
  server.set('a', daily('a'));
  online = true;
  t.mock.timers.tick(5);
  await tick();
  assert.deepEqual(calls, ['DELETE /tasks/a']);
});

test('a lost delete reply retries the ordinary delete and finishes cleanup', async t => {
  const ids = load(row('a'));
  apps.set({ a: { app: 'example.test' } });
  links.set({ other: { kind: 'task', id: 'a' } });
  await reminders.loadReminderOverrides();
  reminders.setTaskReminder('a', 10);
  const send = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    await send(...args);
    globalThis.fetch = send;
    online = false;
    throw new TypeError('reply lost');
  };
  clearAll(ids);
  toast.dismissToast();
  await tick();
  assert.equal(server.size, 0);
  online = true;
  t.mock.timers.tick(5);
  await tick();
  assert.deepEqual(calls, ['DELETE /tasks/a', 'DELETE /tasks/a']);
  assert.deepEqual([apps.get().a, links.get().other, (await reminders.loadReminderOverrides()).tasks.a], [undefined, undefined, undefined]);
});

test('adding and undoing 60 pending deletions each leaves exactly one possible restart state', async () => {
  const ids = load(...Array.from({ length: 60 }, (_, i) => row(String(i))));
  clearAll(ids);
  assert.ok(toast.triggerActiveToastAction());
  assert.deepEqual(state.saved.map((s: string) => parsePending(s).length), [60, 0]);
  assert.deepEqual(shown(), ids);
  await restart();
  assert.deepEqual(sent(), []);
  assert.deepEqual([...server.keys()], ids);
});

test('a blocked action covering the toast leaves the rest of its ten seconds to undo', async t => {
  clearAll(load(row('a')));
  t.mock.timers.tick(1000);
  toast.showToast('blocked', { why: 'blocked' });
  toast.dismissToast();
  t.mock.timers.tick(8999);
  assert.deepEqual(waiting(), ['a']);
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual([shown(), calls], [['a'], []]);
});

test('the latest action wins Ctrl+Z even if the label is different, and a covered older undo never returns', () => {
  const ran: string[] = [];
  toast.showToast('first', { actionLabel: '실행 취소', onAction: () => ran.push('old') });
  toast.showToast('blocked', { why: 'blocked' });
  clearAll(load(row('a')));
  toast.showToast('held', { why: 'blocked' });
  assert.ok(toast.triggerActiveToastAction());
  assert.deepEqual([shown(), ran], [['a'], []]);
  clearAll(['a']);
  toast.showToast('next', { actionLabel: '모두 취소', onAction: () => ran.push('new') });
  assert.equal(toast.triggerActiveToastAction(), true);
  assert.deepEqual(ran, ['new']);
  assert.equal(toast.triggerActiveToastAction(), false);
});

// Re-open the store from its actual serialized value, discarding the toast and all transient UI state.
async function restart() {
  const disk = JSON.stringify(dehydrate(client, {
    shouldDehydrateQuery: q => q.queryKey[1] !== 'completed',
    shouldDehydrateMutation: m => m.state.status === 'pending',
  }));
  unhost();
  client.clear();
  await launch();
  hydrate(client, JSON.parse(disk));
  for (const m of client.getMutationCache().getAll()) void m.continue().catch(() => {});
  unhost = toast.registerToastHost(toast.newToastHostId());
  restarted.useFinishPendingDeletes();
  await tick();
  restarted.useFinishPendingDeletes();
  await tick();
}

test('a restart replays bare one-off ids, even without completed rows, and never re-skips a repeat', async () => {
  const ids = load(row('a'), daily('r'), row('child', { parent_task_id: 'a', completed_at: day(-1) }));
  clearAll(ids.slice(0, 2));
  await tick();
  assert.deepEqual([waiting(), calls], [['a'], ['PATCH /tasks/r']]);
  await restart();
  assert.deepEqual([shown(), waiting(), calls], [['r'], [], ['PATCH /tasks/r', 'DELETE /tasks/a']]);
  assert.equal(server.get('r')?.due_at, TOMORROW);
});

test('a queued delete stays out of the restored list while its reply is delayed', async () => {
  online = false;
  clearAll(load(row('a')));
  toast.dismissToast();
  await tick();
  assert.deepEqual([shown(), waiting()], [[], []]);
  const send = globalThis.fetch;
  const reply = Promise.withResolvers<void>();
  globalThis.fetch = async (...args) => {
    const response = await send(...args);
    await reply.promise;
    return response;
  };
  online = true;
  await restart();
  assert.deepEqual([calls, shown()], [['DELETE /tasks/a'], []]);
  reply.resolve();
  await tick();
  assert.deepEqual(shown(), []);
});

test('discarding unsent writes and refreshing leaves no hidden rows or skipped dates behind', async () => {
  online = false;
  const original = [row('a'), daily('r')];
  clearAll(load(...original));
  await tick();
  toast.endUndo();
  await tick();
  client.clear();
  refresh();
  assert.deepEqual(data.useTasks().data, original);
});

// Exercise the real JSX handlers with synthetic hook state and no native views.
type Control = {
  onPress: (e?: object) => void; onPressIn?: () => void; onPressOut: (e: object) => void;
  onTouchStart: () => void; onTouchEnd?: () => void; onTouchCancel: () => void; onPointerDown: () => void;
  onPointerCancel: () => void; onPointerLeave: (event: object) => void;
  label?: string; accessibilityLabel?: string; disabled?: boolean; accessibilityState?: { checked: boolean };
};
const VIEWS = ['PlanDaySheetInner', 'OverdueDeleteActions', 'All', 'Halves', 'DeleteOverdueList'];
function controls(liveToast = false) {
  const buttons = new Map<string, Control>();
  let handler: KeyHandler;
  let scope = '', slot = 0;
  const close: Record<string, () => void> = {};
  const state = new Map<string, unknown>();
  const seen = new Set<string>();
  const views: Record<string, (props: object) => void> = {};
  let selecting = false;
  const feedback: (import('../../lib/toast.ts').ShowToastOptions & { message: string })[] = [];
  const jsx = (view: (props: Control) => void, props: Control) => {
    if (VIEWS.includes(view?.name)) {
      const outer = { scope, slot };
      scope = view.name;
      slot = 0;
      seen.add(scope);
      view(props);
      ({ scope, slot } = outer);
    }
    if (view === mocks.Sheet) {
      const sheet = props as unknown as { title: string; onClose: () => void };
      close[sheet.title === copy.title ? 'picker' : 'planner'] = sheet.onClose;
    }
    const key = props.label ?? props.accessibilityLabel;
    if (key && typeof props.onPress === 'function') buttons.set(key, {
      ...props, onPress: (event = { nativeEvent: { detail: 0 } }) => props.onPress(event),
    });
  };
  const noop = () => {};
  const mocks = {
    ...data, ...toast, ...removal, ...restarted, ...reminders, ...rowsOf, queryClient: client, keys, taskLinks: links, batchSkip: skip, deletePlan,
    overdueDeleteCopy: copy, completionPlan, Sheet: noop, matchesCombo, dueBucket: (task: Task) => dueBucket(task, 0, now),
    showToast: liveToast ? toast.showToast : (message: string, opts: typeof feedback[number]) => feedback.push({ ...opts, message }),
    useKeyHandler: (fn: KeyHandler) => { handler = fn; },
    jsx, jsxs: jsx, useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), useEffect: noop, useLayoutEffect: (fn: () => void) => fn(),
    useState: (init: unknown) => {
      const i = scope + slot++;
      if (!state.has(i)) state.set(i, typeof init === 'function' ? init() : init);
      return [state.get(i), (v: unknown) => state.set(i, typeof v === 'function' ? v(state.get(i)) : v)];
    },
    useRef: (current: unknown) => mocks.useState({ current })[0], useTheme: () => ({ colors: {} }), useTaskFlow: () => flow,
    useTaskSelectionContext: () => ({ selecting }), useTaskKinds: () => ({ focusable: new Set() }), useDailyFocus: () => ({ isMit: noop, isEvening: noop }),
    haptic: { warning: noop, tap: noop, success: noop }, Platform: { select: noop }, StyleSheet: { create: (x: object) => x },
    memo: (fn: unknown) => fn, useSortableRow: () => ({ pressBlocked: noop }), useSharedValue: () => ({ set: noop }),
    useLayout: () => ({ column: { width: 380 } }), PixelRatio: { getFontScale: () => 1 },
    usePersonalPrefs: () => ({ dayStartHour: 0, density: 'default' }), Temporal, useMinute: () => now.epochMilliseconds / 60_000,
    logicalToday: () => now.toZonedDateTimeISO('UTC').toPlainDate(), formatDue: () => 'due', formatDate: String,
    useMutationState: ({ filters, select }: { filters: object; select: (m: unknown) => unknown }) =>
      client.getMutationCache().findAll(filters).map(select),
    batchGroupTargets: () => ({ roots: [], existingParents: [] }), orderProjects: () => [], useTaskMoreActions: () => [],
    suggestForToday: () => [], planAutoTimeSlots: () => [], usePlacementGuard: () => () => true,
    planBalancedReschedule: (tasks: Task[]) => tasks.map(task => ({ task, targetDate: mocks.logicalToday(), reason: '' })),
    redistributionDate: (_: Task, date: unknown) => date,
  };
  const ui = new Proxy(mocks, { get: (obj, key) => views[String(key)] ?? Reflect.get(obj, key) ?? (() => ({})) });
  const loadView = (file: string) => {
    const code = ts.transpileModule(readFileSync(new URL('./' + file + '.tsx', import.meta.url), 'utf8'), {
      fileName: file + '.tsx', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    runInNewContext(code, { exports: views, require: () => ui, Date, setTimeout, clearTimeout });
  };
  return {
    feedback,
    select: (on: boolean) => { selecting = on; },
    key: (key: string, ctrl = false) => handler({ key, ctrl, shift: false, alt: false, meta: false, repeat: false, modal: true, editing: false }),
    close: () => close.picker(),
    checkbox: (id: string) => [...buttons.values()].find(b => b.accessibilityLabel?.startsWith(id + ', ')),
    ticked: () => [...buttons.values()].filter(b => b.accessibilityState?.checked).map(b => b.accessibilityLabel!.split(',')[0]),
    /** The section with its two buttons, and the picker while it is open. */
    render(name: string, tasks: Task[], visible = true) {
      if (!views[name]) {
        if (name === 'TaskRow') loadView('../../components/TaskRow');
        else if (name === 'BatchBar') loadView(name);
        else for (const file of ['OverdueBar', 'DeleteOverdueSheet', 'PlanDaySheet']) loadView(file);
      }
      scope = '';
      slot = 0;
      seen.clear();
      buttons.clear();
      if (name === 'OverdueBar') {
        const hook = (views.useOverdueDelete as (...given: unknown[]) => unknown)(tasks, !selecting) as { completeAll: () => void; deleteAll: () => void; pick: () => void };
        if (!selecting) views.OverdueBar({ count: tasks.length, onCompleteAll: hook.completeAll, onDeleteAll: hook.deleteAll, onPickDelete: hook.pick });
      } else if (name === 'BatchBar') views.BatchBar({ selected: tasks, totalCount: tasks.length, onCancel: noop });
      else if (name === 'TaskRow') views.TaskRow({ task: tasks[0], onComplete: flow.complete });
      else views[name]({ visible, overdue: tasks, allOpen: data.useTasks().data!, openRoots: [], onClose: noop });
      for (const view of VIEWS) if (!seen.has(view)) for (const key of [...state.keys()]) if (key.startsWith(view)) state.delete(key);
      return buttons;
    },
    /** Opens the picker on these rows. The drawing it returns takes the ids that are still in the section. */
    open(tasks: Task[]) {
      this.render('OverdueBar', tasks).get(copy.pick)!.onPress();
      return () => this.render('OverdueBar', data.useTasks().data!.filter(late));
    },
  };
}
const base = (tasks: readonly Task[]) => splitToday(tasks, data.bySchedule, now.epochMilliseconds).overdue;

test('a disabled row stays unchecked after its save finishes, until explicitly selected', () => {
  const ui = controls();
  const tasks = Array.from({ length: 10 }, (_, i) => row(String(i)));
  load(...tasks);
  const finish = saving(writes.updateTask, { id: '9' });
  const render = ui.open(tasks);
  assert.ok(render().has(copy.confirm(9)));
  assert.ok(ui.checkbox('9')!.disabled);
  finish();
  render();
  assert.equal(ui.checkbox('9')?.accessibilityState?.checked, false);
  ui.checkbox('9')!.onPress();
  assert.ok(render().has(copy.confirm(10)));
  ui.checkbox('9')!.onPress();
  render().get(copy.confirm(9))!.onPress();
  assert.deepEqual(shown(), ['9']);
});

test('unticking a parent shows its overdue children unticked, and the number goes down (review31, 1)', () => {
  const ui = controls();
  load(daily('series'), row('child', { parent_task_id: 'series' }), row('later', { parent_task_id: 'series', due_at: day(3) }),
    ...Array.from({ length: 9 }, (_, i) => row(String(i))));
  const shownRows = base(data.useTasks().data!);
  assert.equal(shownRows.length, 10);
  const draw = ui.open(shownRows);
  assert.ok(draw().has(copy.confirm(10)));
  assert.equal(ui.checkbox('child'), undefined);
  ui.checkbox('series')!.onPress();
  assert.ok(draw().has(copy.confirm(9)));
  assert.equal(ui.checkbox('child')?.accessibilityState?.checked, false);
  assert.equal(ui.checkbox('later'), undefined);
  draw().get(copy.confirm(9))!.onPress();
  assert.deepEqual(shown(), ['series', 'child', 'later']);
});

test('a parent postponed on another device leaves without its child taking the place (review31, 1)', () => {
  const ui = controls();
  load(row('parent'), row('child', { parent_task_id: 'parent' }), row('other'));
  const draw = ui.open(base(data.useTasks().data!));
  assert.ok(draw().has(copy.confirm(2)));
  server.get('parent')!.due_at = day(4);
  refresh();
  assert.ok(draw().has(copy.confirm(1)));
  assert.deepEqual(ui.ticked(), ['other']);
  assert.equal(ui.checkbox('child'), undefined);
  draw().get(copy.confirm(1))!.onPress();
  assert.deepEqual(shown(), ['parent', 'child']);
});

test('a skip never becomes a delete, or a delete a skip, when the rule changes while the picker is open (review31, 2)', () => {
  for (const [before, after] of [[daily('r'), row('r')], [row('r'), daily('r')]]) {
    const ui = controls();
    load(before, row('one'));
    const draw = ui.open(data.useTasks().data!);
    const stale = draw().get(copy.confirm(2))!;
    server.set('r', after);
    refresh();
    // Pressed between the refresh and the next drawing.
    stale.onPress();
    assert.deepEqual([waiting(), said()], [['one'], copy.done(1) + ' ' + copy.kept(1)]);
    toast.triggerActiveToastAction();
    const again = ui.open(data.useTasks().data!);
    again();
    server.set('r', before);
    refresh();
    assert.ok(again().has(copy.confirm(1)));
    assert.deepEqual([ui.ticked(), ui.checkbox('r')!.disabled], [['one'], true]);
  }
});

test('whatever changes on another device, the number only goes down and only an own tap brings it back', () => {
  const changes: Record<string, () => void> = {
    gone: () => server.delete('x'), completed: () => { server.get('x')!.completed_at = day(0); }, moved: () => { server.get('x')!.due_at = day(-1); },
    child: () => server.set('new', row('new', { parent_task_id: 'x' })), saving: () => saving(writes.updateTask, { id: 'x' }),
  };
  for (const [name, change] of Object.entries(changes)) {
    client.clear();
    load(row('x'), row('y'));
    const ui = controls();
    const draw = ui.open(data.useTasks().data!);
    assert.ok(draw().has(copy.confirm(2)), name);
    change();
    server.set('arrived', row('arrived'));
    refresh();
    assert.ok(draw().has(copy.confirm(1)), name);
    assert.deepEqual([ui.ticked(), ui.checkbox('x')!.disabled, ui.checkbox('new'), ui.checkbox('arrived')], [['y'], true, undefined, undefined], name);
    client.getMutationCache().clear();
    load(row('x'), row('y'));
    draw();
    assert.deepEqual([ui.ticked(), ui.checkbox('x')!.disabled], [['y'], false], name);
    ui.checkbox('x')!.onPress();
    assert.ok(draw().has(copy.confirm(2)), name);
  }
});

test('a repeat that already moved on is not skipped twice, from either button', async () => {
  for (const press of [(ui: ReturnType<typeof controls>) => ui.open(data.useTasks().data!)().get(copy.confirm(1))!,
    (ui: ReturnType<typeof controls>) => ui.render('OverdueBar', data.useTasks().data!).get(copy.allLabel(1))!]) {
    load(daily('r'));
    const button = press(controls());
    server.get('r')!.due_at = day(0, 0);
    refresh();
    button.onPress();
    await tick();
    assert.deepEqual([sent(), server.get('r')!.due_at, said()], [[], day(0, 0), copy.kept(1)]);
    toast.dismissToast();
  }
});

test('a row shown on its own goes with its ancestor: their ticks follow each other', () => {
  const ui = controls();
  const tasks = [row('root'), row('bridge', { parent_task_id: 'root', due_at: null }), row('deep', { parent_task_id: 'bridge' })];
  load(...tasks);
  const rows = base(tasks);
  const draw = ui.open(rows);
  assert.ok(draw().has(copy.allLabel(2)));
  assert.ok(draw().has(copy.confirm(2)));
  ui.checkbox('deep')!.onPress();
  draw();
  assert.deepEqual(ui.ticked(), []);
  ui.checkbox('root')!.onPress();
  draw();
  assert.deepEqual(ui.ticked().sort(), ['deep', 'root']);
  ui.checkbox('root')!.onPress();
  draw();
  ui.checkbox('deep')!.onPress();
  draw().get(copy.confirm(1))!.onPress();
  assert.deepEqual([waiting(), shown()], [['deep'], ['root', 'bridge']]);
});

test('after a refused skip the returning message says only what happened, and undo leaves that repeat alone (review31, 3)', async () => {
  const ids = load(row('a'), daily('conflict'), daily('ok'));
  server.get('conflict')!.due_at = day(5);
  clearAll(ids);
  await tick();
  assert.equal(said(), '실패');
  refresh();
  toast.dismissToast();
  assert.equal(said(), '1개 삭제했어요. 다음 반복은 남아요.');
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual([shown(), server.get('conflict')?.due_at, server.get('ok')?.due_at], [ids, day(5), day(-2)]);
  assert.deepEqual(sent(), ['PATCH /tasks/conflict', 'PATCH /tasks/ok', 'PATCH /tasks/ok']);
});

test('일정 분산 distributes, moves and counts the rows it was given (review31, 4)', () => {
  const tasks = [row('root'), row('bridge', { parent_task_id: 'root', due_at: null }), row('deep', { parent_task_id: 'bridge' })];
  load(...tasks);
  const ui = controls();
  const buttons = ui.render('PlanDaySheet', base(tasks));
  assert.ok(buttons.has('2개 나눠 옮기기'));
  assert.ok(buttons.has(copy.allLabel(2)));
  buttons.get('모두 오늘로')!.onPress();
  assert.match(ui.feedback[0].message, / 2개를/);
});

test('Ctrl+Enter cannot submit after Ctrl+A unticked everything', () => {
  const ui = controls();
  const tasks = [row('a'), row('b')];
  load(...tasks);
  const draw = ui.open(tasks);
  draw();
  ui.key('a', true);
  assert.ok(draw().get(copy.confirm(0))!.disabled);
  ui.key('enter', true);
  assert.deepEqual([shown(), waiting(), said()], [['a', 'b'], [], undefined]);
});

test('select all ticks a parent instead of the child under it, never both', () => {
  const ui = controls();
  const tasks = [row('root'), row('child', { parent_task_id: 'root' })];
  load(...tasks);
  saving(writes.createTask, { id: 'x', copyOf: 'root', input: {} });
  const draw = ui.open([tasks[0]]);
  draw();
  assert.ok(ui.checkbox('root')!.disabled);
  assert.deepEqual(ui.ticked(), []);
  client.getMutationCache().clear();
  draw();
  ui.key('a', true);
  draw();
  assert.deepEqual([ui.ticked(), ui.checkbox('child')], [['root'], undefined]);
});

test('cancellation and drag-off do not leak the rows of 모두 삭제 into release, accessibility, or another press', () => {
  const ui = controls();
  load(row('a'), row('b'));
  const render = () => ui.render('OverdueBar', data.useTasks().data!).get(copy.allLabel(data.useTasks().data!.length))!;
  const touch = { nativeEvent: { touches: [] } };
  const click = { nativeEvent: { detail: 1 } };
  const first = render();
  first.onTouchStart();
  first.onTouchCancel();
  first.onPress(touch);
  first.onPointerDown();
  first.onPointerCancel();
  first.onPress(click);
  first.onPointerDown();
  first.onPointerLeave({ nativeEvent: { buttons: 1 } });
  first.onPress(click);
  assert.deepEqual([shown(), waiting(), said()], [['a', 'b'], [], undefined]);
  load(row('a'));
  const latest = render();
  latest.onPress();
  assert.deepEqual(waiting(), ['a']);
  toast.triggerActiveToastAction();
  latest.onTouchStart();
  latest.onPress(touch);
  assert.deepEqual(waiting(), ['a']);
});

test('a closing picker ignores the held confirmation and keyboard confirmation', () => {
  const ui = controls();
  load(row('a'));
  const button = ui.open(data.useTasks().data!)().get(copy.confirm(1))!;
  ui.close();
  button.onPress();
  assert.equal(ui.key('enter', true), true, 'the sheet below must not take it either');
  assert.deepEqual([shown(), waiting(), said()], [['a'], [], undefined]);
});

test('web pointer-down fixes the bar selection before a delayed press-in', t => {
  const ui = controls();
  load(row('a'), row('b'));
  const render = () => ui.render('OverdueBar', data.useTasks().data!).get(copy.allLabel(shown().length))!;
  render().onPointerDown();
  t.mock.timers.tick(20);
  load(row('a'), row('b'), row('new'));
  const refreshed = render();
  t.mock.timers.tick(30);
  refreshed.onPressIn?.();
  refreshed.onPressOut({ nativeEvent: { type: 'mouseup' } });
  refreshed.onPress({ nativeEvent: { detail: 1 } });
  assert.deepEqual([waiting(), shown()], [['a', 'b'], ['new']]);
});

test('a press on 모두 삭제 or 선택 삭제 that ends while the planner closes does nothing', () => {
  const ui = controls();
  load(row('a'));
  const tasks = data.useTasks().data!;
  const button = ui.render('PlanDaySheet', tasks).get(copy.allLabel(1))!;
  const pick = ui.render('PlanDaySheet', tasks).get(copy.pick)!;
  button.onTouchStart();
  ui.render('PlanDaySheet', tasks, false);
  button.onPress({ nativeEvent: { touches: [] } });
  pick.onPress();
  ui.render('PlanDaySheet', tasks, false);
  assert.deepEqual([shown(), waiting(), said(), ui.checkbox('a')], [['a'], [], undefined, undefined]);
});

test('an optimistic date left in the cache is not proof that a failed skip happened', async () => {
  clearAll(load(row('one'), daily('r')));
  server.get('r')!.due_at = day(4);
  await tick();
  assert.equal(cached('r')!.due_at, TOMORROW);
  assert.equal(said(), '실패');
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual(sent(), ['PATCH /tasks/r']);
  assert.equal(server.get('r')!.due_at, day(4));
});

test('immediate undo reverses the queued skip even before the optimistic date appears', async () => {
  const ids = load(row('a'), daily('r'));
  clearAll(ids);
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual([shown(), server.get('r')?.due_at, waiting()], [ids, day(-2), []]);
});

test('undo of a successful skip cannot overwrite a later move', async () => {
  clearAll(load(row('a'), daily('r')));
  await tick();
  assert.equal(server.get('r')!.due_at, TOMORROW);
  server.get('r')!.due_at = day(6);
  refresh();
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual([server.get('r')!.due_at, cached('r')!.due_at, sent()], [day(6), day(6), ['PATCH /tasks/r']]);
});

test('batch completion of a parent during undo still deletes its hidden child and future descendants', async () => {
  load(row('today', { due_at: day(0) }), row('past', { parent_task_id: 'today' }),
    row('future', { parent_task_id: 'past', due_at: day(5) }), row('other'));
  clearAll(['past']);
  controls(true).render('BatchBar', [cached('today')!, cached('other')!]).get('완료')!.onPress();
  await tick();
  assert.ok(server.get('today')?.completed_at);
  assert.deepEqual([...server.keys()], ['today', 'other']);
  assert.ok(sent().includes('DELETE /tasks/past'));
});

test('a child hidden behind a previous undo does not block the two deletions the picker promises', async () => {
  load(row('parent'), row('today', { due_at: day(0), parent_task_id: 'parent' }),
    daily('finished', { parent_task_id: 'today', completed_at: day(-1) }), row('other'));
  flow.remove(cached('today')!);
  controls().open(data.useTasks().data!)().get(copy.confirm(2))!.onPress();
  assert.deepEqual([said(), shown()], [copy.done(2), []]);
  toast.dismissToast();
  await tick();
  assert.equal(server.size, 0);
});

for (const screen of ['OverdueBar', 'PlanDaySheet']) {
  test(screen + ': 모두 삭제 holds the rows under the finger, their children and rules across a refresh', async t => {
    const ui = controls();
    const render = () => {
      const tasks = data.useTasks().data!.filter(task => !task.parent_task_id);
      return ui.render(screen, tasks).get(copy.allLabel(tasks.length))!;
    };
    load(row('safe'), row('tree'), daily('skip'));
    const first = render();
    const reads = t.mock.method(client, 'getQueryData');
    first.onTouchStart();
    assert.equal(reads.mock.callCount(), 0);
    reads.mock.restore();
    load(row('safe'), row('tree'), row('skip'), row('new'), row('child', { parent_task_id: 'tree' }));
    render().onPress({ nativeEvent: { touches: [] } });
    assert.deepEqual(waiting(), ['safe']);
    assert.equal(said(), copy.done(1) + ' ' + copy.kept(2));
    toast.dismissToast();
    await tick();
    assert.deepEqual(calls, ['DELETE /tasks/safe']);
  });
}

// Whole screens with the real date rules and lists. Everything else they import is an empty stand-in.
type Drawn = { name: string; props: Record<string, any> };
function screen(file: string, component: string, props: object, zone: string, at = now, selecting = false): Drawn[] {
  const drawn: Drawn[] = [];
  const names = new Map<unknown, string>();
  const blank = (name: string): unknown => {
    const value: unknown = new Proxy(function () {}, {
      get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* () {} : key === 'length' || key === 'size' ? 0 : value),
      apply: () => value,
    });
    names.set(value, name);
    return value;
  };
  const jsx = (view: unknown, given: { renderToday?: (open: () => void) => void }) => {
    drawn.push({ name: names.get(view) ?? '', props: given });
    given.renderToday?.(() => {});
  };
  const open = data.useTasks().data!;
  const children = Map.groupBy(open.filter(t => t.parent_task_id), t => t.parent_task_id!);
  const index = { tasks: open, byId: new Map(open.map(t => [t.id, t])), children, roots: open.filter(t => !t.parent_task_id), isLoading: false, isError: false };
  const known: Record<string, unknown> = {
    ...dates, ...shared, ...lists, jsx, jsxs: jsx, bySchedule: data.bySchedule, checks: new Set(),
    createTodayReuser: () => (value: unknown) => value,
    useState: (init: unknown) => [typeof init === 'function' ? init() : init, () => {}], useRef: (current: unknown) => ({ current }),
    useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn, useEffect: () => {}, useLayoutEffect: () => {},
    deviceTimeZone: () => zone, useLogicalTodayKey: () => logicalToday(zone, 0, at).toString(), useMinute: () => at.epochMilliseconds / 60_000,
    usePersonalPrefs: () => ({ dayStartHour: 0, startOfWeek: 'monday', timeFormat: '24', todayHabitsPosition: 'hidden' }),
    useTaskIndex: () => index,
    useTaskListModel: () => ({ model: blank('model'), sheets: {}, flow: {}, index, dailyFocus: { mitIds: [], eveningIds: [] } }),
    useWindowDimensions: () => ({ width: 412, height: 900, fontScale: 1 }), useTodayFoldedGroups: () => new Set(),
    useTaskKinds: () => ({ checks: new Set() }), useDailyFocus: () => ({ mitIds: [], eveningIds: [], isMit: () => false }),
    usePersistentState: () => ['list', () => {}], useTaskSelection: () => ({ selectedIds: selecting ? new Set() : null, selecting, clear: () => {}, toggle: () => {}, start: () => {} }),
    useOverdueDelete: (rows: Task[]) => { drawn.push({ name: 'useOverdueDelete', props: { rows } }); return { completeAll: () => {}, deleteAll: () => {}, pick: () => {} }; },
    useHabits: () => ({ data: [] }), useDoneOn: () => [], useHabitMetaMap: () => new Map(),
  };
  const source = ts.transpileModule(readFileSync(new URL('../../app/' + file, import.meta.url), 'utf8'), {
    fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const made = new Map<string, unknown>();
  const module = new Proxy(known, { get: (_, key) => {
    const name = String(key);
    if (name in known) return known[name];
    if (!made.has(name)) made.set(name, blank(name));
    return made.get(name);
  } });
  const exports: Record<string, (props: object) => unknown> = {};
  runInNewContext(source + `;exports.probe = ${component};`, { exports, require: () => module, setTimeout, clearTimeout });
  exports.probe(props);
  return drawn;
}

const drawnIds = (drawn: Drawn[], name = 'TaskRows') => drawn.filter(d => d.name === name).map(d => (d.props.tasks as Task[]).map(t => t.id));

test('morning review and its planner offer the same number (review31, 5)', () => {
  load(row('today', { due_at: day(0) }), row('child', { parent_task_id: 'today' }), row('other'));
  const drawn = screen('morning-plan.tsx', 'Review', { date: '2026-03-10' }, 'UTC');
  const planner = drawn.find(d => d.name === 'PlanDaySheet')!.props.overdue as Task[];
  assert.deepEqual(planner.map(t => t.id), ['other']);
  assert.ok(controls().render('PlanDaySheet', planner).has(copy.allLabel(1)));
});

test('after travel the week shows each task exactly once, and the buttons take what the section shows (review31, 6 and 7)', () => {
  const at = Temporal.Instant.from('2026-03-10T15:15:00Z');
  for (const [zone, past, task] of [
    ['Asia/Seoul', ['utc'], row('utc', { due_at: '2026-03-10T20:00:00Z', all_day: false })],
    ['UTC', [], row('seoul', { due_at: '2026-03-10T03:00:00Z', all_day: false, timezone: 'Asia/Seoul' })],
  ] as const) {
    load(task);
    const drawn = screen('(tabs)/upcoming.tsx', 'UpcomingScreen', { view: 'week' }, zone, at);
    assert.deepEqual(drawnIds(drawn).flat(), [task.id], zone);
    // The buttons and 오늘 of the planner are offered for what the section shows, and only for that.
    assert.deepEqual(drawn.filter(d => d.name === 'OverdueBar').map(d => d.props.count), past.map(() => past.length), zone);
    for (const rows of [drawn.find(d => d.name === 'useOverdueDelete')!.props.rows, drawn.find(d => d.name === 'PlanDaySheet')!.props.overdue])
      assert.deepEqual(rows.map((t: Task) => t.id), past, zone);
  }
});

test('할 일 shows an overdue child only under its parent of today (review31, 8)', () => {
  load(row('today', { due_at: day(0) }), row('child', { parent_task_id: 'today' }), row('other'));
  const drawn = screen('(tabs)/index.tsx', 'Today', {}, 'UTC');
  const bar = drawn.find(d => d.name === 'OverdueBar')?.props ?? drawn.find(d => d.name === 'DaySummary')!.props.overdue;
  assert.equal(bar.count, 1);
  assert.ok(drawnIds(drawn).every(ids => !ids.includes('child')));
  assert.deepEqual((drawn.find(d => d.name === 'useOverdueDelete')!.props.rows as Task[]).map(t => t.id), ['other']);
});

test('multi-select hides the three buttons of the bar on 할 일 and 예정, and keeps the ones of before', () => {
  load(row('a'), daily('r'));
  for (const [file, component, props] of [['(tabs)/index.tsx', 'Today', {}], ['(tabs)/upcoming.tsx', 'UpcomingScreen', { view: 'week' }]] as const) {
    for (const selecting of [false, true]) {
      const bar = screen(file, component, props, 'UTC', now, selecting).find(d => d.name === 'OverdueBar')!.props;
      assert.deepEqual([!!(bar.onCompleteAll && bar.onDeleteAll && bar.onPickDelete), !!bar.onMoveToday, !!bar.onSpread], [!selecting, true, true], file);
    }
  }
});

test('multi-select hides both buttons of 일정 분산 too', () => {
  const ui = controls();
  load(row('a'), daily('r'));
  const labels = [copy.allLabel(2), copy.pick, '모두 오늘로', '2개 나눠 옮기기'];
  const offered = () => labels.map(label => ui.render('PlanDaySheet', data.useTasks().data!).has(label));
  assert.deepEqual(offered(), [true, true, true, true]);
  ui.select(true);
  assert.deepEqual(offered(), [false, false, true, true]);
});

test('an open picker closes when multi-select starts, for good, and presses begun before do nothing', () => {
  for (const name of ['OverdueBar', 'PlanDaySheet']) {
    const ui = controls();
    load(row('a'), daily('r'));
    const draw = () => ui.render(name, data.useTasks().data!);
    const all = draw().get(copy.allLabel(2))!;
    const pick = draw().get(copy.pick)!;
    pick.onPress();
    const confirm = draw().get(copy.confirm(2))!;
    ui.select(true);
    draw();
    assert.equal(draw().has(copy.confirm(2)), false, name);
    confirm.onPress();
    all.onPress();
    pick.onPress();
    assert.equal(draw().has(copy.confirm(2)), false, name);
    assert.deepEqual([shown(), waiting(), calls], [['a', 'r'], [], []], name);
    ui.select(false);
    assert.equal(draw().has(copy.confirm(2)), false, name);
    draw().get(copy.pick)!.onPress();
    assert.ok(draw().has(copy.confirm(2)), name);
  }
});

test('a repeat with another rule or mode is not skipped, from the picker or 모두 삭제', () => {
  for (const change of [{ recurrence_rule: 'FREQ=MONTHLY' }, { recurrence_mode: 'completion' }] as Partial<Task>[]) {
    const ui = controls();
    load(daily('r'), row('one'));
    const draw = ui.open(data.useTasks().data!);
    const stale = draw().get(copy.allLabel(2))!;
    Object.assign(server.get('r')!, change);
    refresh();
    assert.ok(draw().has(copy.confirm(1)));
    assert.deepEqual([ui.ticked(), ui.checkbox('r')!.disabled], [['one'], true]);
    stale.onPress();
    assert.deepEqual([said(), calls, waiting()], [copy.done(1) + ' ' + copy.kept(1), [], ['one']]);
    toast.triggerActiveToastAction();
  }
});

test('the picker promises only the children that are still there', () => {
  const ui = controls();
  load(row('parent'), row('x', { parent_task_id: 'parent', due_at: null }), row('y', { parent_task_id: 'parent', due_at: null }));
  const draw = ui.open(base(data.useTasks().data!));
  const says = () => { draw(); return ui.checkbox('parent')!.accessibilityLabel; };
  assert.ok(says()!.endsWith(copy.subtasks(2)));
  server.delete('x');
  refresh();
  assert.ok(says()!.endsWith(copy.subtasks(1)));
  assert.deepEqual(ui.ticked(), ['parent']);
  server.delete('y');
  refresh();
  assert.equal(says(), 'parent, due');
});

test('random selections match the batch bar’s own delete and skip handlers, including undo', async t => {
  const bar = controls();
  let seed = 137;
  const pick = (n: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
  const events = ['unchanged', 'unchanged', 'unchanged', 'saving', 'hidden', 'series'];
  for (let round = 0; round < 240; round++) {
    const undo = !!pick(2), ticked = new Set<string>();
    const trees = Array.from({ length: 8 }, (_, i) => {
      const id = round + '-' + i, parent = row('p' + id, { due_at: null });
      const root = i < 2 || !pick(3) ? daily(id, {
        recurrence_rule: ['FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=MONTHLY'][pick(3)],
        recurrence_mode: pick(2) ? 'schedule' : 'completion', all_day: !!pick(2),
        occurrence_at: pick(3) ? null : day(-7), parent_task_id: parent.id,
      }) : row(id, { parent_task_id: parent.id });
      const family = [root], size = 1 + pick(5);
      while (family.length < size) family.push(row(id + '-' + family.length, {
        parent_task_id: family[pick(family.length)].id, completed_at: pick(4) ? null : day(-1),
      }));
      // Two eligible repeats keep the actual multi-select skip button available in every round.
      if (i < 2 || pick(2)) ticked.add(id);
      const event = i < 2 ? 'unchanged' : events[pick(events.length)];
      if (event === 'series') family.push(daily(id + '-r', {
        parent_task_id: family.at(-1)!.id, due_at: day(2), completed_at: pick(2) ? null : day(-1),
      }));
      return { root, parent, family, target: [parent, ...family][pick(size + 1)], event };
    });
    const hidden = trees.filter(tree => tree.event === 'hidden').flatMap(tree => tree.family.map(item => item.id));
    data.hideTasks(hidden);
    const run = async (reference: boolean) => {
      client.clear();
      calls = [];
      patches = [];
  done = [];
      elapsed += 1000;
      load(...structuredClone(trees.flatMap(tree => [tree.parent, ...tree.family])));
      for (const { event, target } of trees) if (event === 'saving') saving(writes.updateTask, { id: target.id }, { isPaused: true });
      if (reference) {
        const selected = trees.filter(({ root, event, target }) =>
          ticked.has(root.id) && event !== 'hidden' && (root.recurrence_rule
            ? event !== 'saving' || (target !== root && target.parent_task_id) : !['saving', 'series'].includes(event)));
        const skips = selected.filter(t => t.root.recurrence_rule).map(t => t.root);
        const deletes = selected.filter(t => !t.root.recurrence_rule).map(t => t.root);
        bar.render('BatchBar', skips).get('이번만 건너뛰기')!.onPress();
        if (deletes.length) bar.render('BatchBar', deletes).get('삭제')!.onPress();
      } else clearAll([...ticked]);
      await tick();
      const immediate = structuredClone(patches);
      refresh();
      if (reference) for (const action of bar.feedback.splice(0)) {
        if (undo) action.onAction!();
        else action.onDismiss?.();
      }
      else if (undo) toast.triggerActiveToastAction();
      else t.mock.timers.tick(10_000);
      await tick();
      t.mock.timers.tick(0);
      assert.deepEqual(waiting(), []);
      return { immediate, calls, patches, server, visible: data.useTasks().data };
    };
    const expected = await run(true);
    assert.deepEqual(await run(false), expected, 'round ' + round);
    data.unhideTasks(hidden);
  }
});

const YESTERDAY = midnight.subtract({ milliseconds: 1 }).toString();
const completeAll = (ids: string[]) => {
  const tasks = data.useTasks().data!.filter(task => ids.includes(task.id));
  return () => removal.completeOverdue(flow, tasks);
};

test('모두 완료 is one tap: done as of yesterday with the subtasks, and one undo reopens exactly those', async () => {
  load(row('a'), row('a1', { parent_task_id: 'a', due_at: null }), row('b', { due_at: day(-5) }), row('other', { due_at: day(0) }),
    row('before', { completed_at: day(-1) }));
  completeAll(['a', 'b'])();
  await tick();
  assert.deepEqual([said(), toast.getToastSnapshot().toast?.duration, state.haptics], [copy.completed(2, false), 10_000, ['success']]);
  assert.deepEqual([shown(), done], [['other'], [['a', YESTERDAY], ['a1', YESTERDAY], ['b', YESTERDAY]]]);
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual([...server.values()].map(task => [task.id, task.completed_at, task.due_at]), [
    ['a', null, day(-2)], ['a1', null, null], ['b', null, day(-5)], ['other', null, day(0)], ['before', day(-1), day(-2)]]);
  assert.deepEqual(shown().sort(), ['a', 'a1', 'b', 'other']);
});

test('모두 완료 keeps today’s own occurrence of every repeat, where one check goes past it', async () => {
  const today = day(0, 0);
  const repeats = () => [daily('allday', { due_at: day(-1, 0), recurrence_anchor_at: day(-9, 0) }), daily('old', { due_at: day(-6, 0), recurrence_anchor_at: day(-9, 0) }),
    daily('nine', { due_at: day(-1), all_day: false, recurrence_anchor_at: day(-9) }), daily('after', { due_at: day(-1, 0), recurrence_mode: 'completion' }),
    // Every Monday; the 10th of March 2026 is a Tuesday.
    daily('weekly', { due_at: day(-1, 0), recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO', recurrence_anchor_at: day(-8, 0) })];
  const before = load(...repeats()).map(id => [id, server.get(id)!.due_at]);
  assert.equal(data.nextDueAfterComplete(cached('allday')!), TOMORROW);
  completeAll(['allday', 'old', 'nine', 'after', 'weekly'])();
  await tick();
  const next = [['allday', today], ['old', today], ['nine', day(0)], ['after', today], ['weekly', day(6, 0)]];
  assert.deepEqual([...server.values()].map(task => [task.id, task.due_at]), next);
  assert.deepEqual(data.useTasks().data!.map(task => [task.id, task.due_at]), next);
  assert.deepEqual([said(), data.useTasks().data!.filter(late)], [copy.completed(5, true), []]);
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual([...server.values()].map(task => [task.id, task.due_at]), before);
});

test('모두 완료 offline, with its undo pressed before anything was sent, leaves everything as it was', async t => {
  load(row('a'), daily('r', { due_at: day(-1, 0) }), row('box', { parent_task_id: 'r', completed_at: day(-1) }));
  online = false;
  completeAll(['a', 'r'])();
  await tick();
  assert.deepEqual([cached('r')!.due_at, shown().sort()], [day(0, 0), ['box', 'r']]);
  toast.triggerActiveToastAction();
  await tick();
  online = true;
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(10); await tick(); }
  assert.deepEqual([server.get('a')!.completed_at, server.get('r')!.due_at, server.get('box')!.completed_at], [null, day(-1, 0), day(-1)]);
});

test('right after a start, a subtask completed with a parent above the repeat is not taken for one to reset', async () => {
  load(row('p'), row('x', { parent_task_id: 'p', due_at: null }), daily('r', { parent_task_id: 'x' }), row('c', { parent_task_id: 'r', due_at: null }),
    row('ticked', { parent_task_id: 'r', completed_at: day(-1) }));
  client.removeQueries({ queryKey: keys.completedTasks });
  completeAll(['p', 'r'])();
  for (let i = 0; i < 40; i++) await tick();
  const state = () => ['p', 'x', 'c', 'ticked'].map(id => !!server.get(id)!.completed_at);
  assert.deepEqual(state(), [true, true, true, false]);
  toast.triggerActiveToastAction();
  for (let i = 0; i < 40; i++) await tick();
  assert.deepEqual(state(), [false, false, false, true]);
});

test('모두 완료 takes the rows under the finger: not one that arrived, moved or was finished since', async () => {
  const ui = controls();
  load(row('safe'), row('moved'), row('finished'));
  const press = () => ui.render('OverdueBar', data.useTasks().data!).get(copy.completeLabel(shown().length))!;
  press().onTouchStart();
  load(row('safe'), row('moved', { due_at: day(3) }), row('finished', { completed_at: day(0) }), row('new'), row('x'));
  press().onPress({ nativeEvent: { touches: [] } });
  await tick();
  assert.deepEqual([done, said()], [[['safe', YESTERDAY]], copy.completed(1, false) + ' ' + copy.kept(2)]);
});

test('a repeating subtask of a later day is done early and never goes back in time', async () => {
  load(row('a'), daily('sub', { parent_task_id: 'a', due_at: day(2, 0), recurrence_mode: 'completion' }));
  completeAll(['a'])();
  await tick();
  assert.deepEqual([done.map(([id]) => id), server.get('sub')!.due_at], [['a', 'sub'], TOMORROW]);
  assert.notEqual(done[1][1], YESTERDAY);
});
