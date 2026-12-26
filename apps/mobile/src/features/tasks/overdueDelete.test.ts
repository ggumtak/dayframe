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
import { dueBucket, logicalDayStart, logicalToday } from '../../lib/dayMath.ts';
import { movedOccurrenceSlot, type Task } from '../../lib/shared.ts';
import { splitToday } from './todayList.ts';
import { parsePending } from './pendingDeletesModel.ts';
import { overduePlan } from './overdueDelete.ts';
import { deletePlan, toggleSelected } from './batchUndo.ts';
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
let apps: typeof import('../appLink/taskApps.ts').taskApps;
let reminders: typeof import('../reminders/overrides.ts');
let restarted: typeof import('./pendingDeletes.ts');
let flow: ReturnType<typeof import('./useTaskFlow.ts').useTaskFlow>;
let skip: typeof import('./batchSkip.ts').batchSkip;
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

const plan = (open: Task[], listed = open.map(t => t.id), ticked = listed, completed?: Task[]) =>
  overduePlan(open.filter(t => listed.includes(t.id)), { open, completed },
    { listed: new Set(listed), ticked: new Set(ticked) });
const summary = ({ rows }: ReturnType<typeof plan>) => rows.map(row => [row.task.id, row.effect, row.family.size - 1]);

test('the screen chooses which tasks are overdue, including any child that can later stand alone', () => {
  const tasks = [row('parent'), row('child', { parent_task_id: 'parent' }), row('other')];
  const { allOverdue: overdue } = splitToday(tasks, data.bySchedule, now.epochMilliseconds);
  const listed = overdue.filter(t => t.id !== 'other').map(t => t.id);
  assert.deepEqual(summary(plan(tasks, listed)), [['parent', 'delete', 1]]);
  assert.deepEqual(plan(tasks, listed, ['child']).chosen.map(r => r.task.id), ['child']);
});

test('a repeat under either kind of parent stays protected, including a finished series under a finished child', () => {
  for (const root of [row('parent'), daily('parent')]) {
    const mid = row('mid', { parent_task_id: root.id, completed_at: day(-1) });
    const repeat = daily('series', { parent_task_id: mid.id, due_at: day(4) });
    const done = { ...repeat, completed_at: day(-1) };
    for (const child of [repeat, done]) {
      const result = plan(child.completed_at ? [root] : [root, child], [root.id], undefined, child.completed_at ? [mid, done] : [mid]);
      assert.deepEqual(summary(result), [['parent', 'keep', 2]]);
      assert.equal(result.left, 1);
    }
  }
});

test('an unticked descendant cannot be taken via a parent, even after the descendant moves out of the overdue list', () => {
  for (const root of [row('parent'), daily('parent')]) {
    const tasks = [root, row('mid', { parent_task_id: 'parent', due_at: null }), row('out', { parent_task_id: 'mid', due_at: day(2) })];
    const result = plan(tasks, ['parent', 'out'], ['parent']);
    assert.deepEqual([result.chosen, result.left], [[], 1]);
  }
});

test('an unknown parent cannot hide a grandchild from a cascading delete', () => {
  const child = row('child', { parent_task_id: 'missing' });
  const tasks = [row('parent'), row('other'), child, daily('r')];
  assert.deepEqual(summary(plan(tasks)), [
    ['parent', 'keep', 0], ['other', 'keep', 0], ['child', 'keep', 0], ['r', 'skip', 0],
  ]);
  const done = row('missing', { parent_task_id: 'parent', completed_at: day(-1) });
  assert.deepEqual(summary(plan(tasks, ['parent', 'other', 'child'], ['parent', 'other'], [done])),
    [['parent', 'keep', 2], ['other', 'delete', 0], ['child', 'delete', 0]]);
});

test('overdue deletion is excluded from both command surfaces and documented as screen only', () => {
  assert.deepEqual(OPERATIONS.filter(op => /overdue.*delete|delete.*overdue/.test(op.id)), []);
  const doc = readFileSync(new URL('../../../../../docs/action-parity.md', import.meta.url), 'utf8');
  assert.match(doc, /^\|T\d+ overdue delete\|.*\|none\|none\|.*\|excluded: .*screen.*\|\r?$/m);
});

test('a ticked task moved out of the list cannot come back checked at midnight', () => {
  const ui = controls();
  const tasks = [row('a'), row('moved')];
  load(...tasks);
  ui.render('DeleteOverdueList', tasks);
  ui.render('DeleteOverdueList', [tasks[0]]);
  assert.ok(ui.render('DeleteOverdueList', tasks).has(copy.confirm(1)));
  assert.equal(ui.checkbox('moved')?.accessibilityState?.checked, false);
});

let patches: unknown[], calls: string[], online: boolean, unhost: () => void;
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
      return Response.json([...server.values()].filter(t => parents ? parents.includes(t.parent_task_id!) : !t.completed_at));
    }
    if (id === 'reschedule-overdue') {
      for (const task of server.values()) if (task.due_at && task.due_at < day(0, 0)) task.due_at = day(0, 0);
      return Response.json({ count: 0 });
    }
    if (id === 'complete') {
      const task = server.get(pathname.split('/').at(-2)!)!;
      task.completed_at = now.toString();
      return Response.json({ task, completed_at: task.completed_at, occurrence_due_at: task.due_at });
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

const prepare = (listed: string[], ticked?: Set<string>) => {
  const open = data.useTasks().data ?? [];
  const overdue = open.filter(t => listed.includes(t.id));
  const pending = client.getMutationCache().findAll({ mutationKey: ['write'], status: 'pending' })
    .map(m => ({ mutationKey: m.options.mutationKey, status: m.state.status, variables: m.state.variables }));
  const drawn = overduePlan(overdue, { open, completed: data.useCompletedTasks().data, pending, hidden: data.isTaskHidden },
    ticked && { listed: new Set(listed), ticked });
  return () => removal.deleteOverdue(data.useTaskActions(), drawn, !ticked);
};
const clearAll = (ids: string[]) => prepare(ids)();
const clearPicked = (ids: string[], ticked: Set<string>) => prepare(ids, ticked)();

test('모두 삭제 is one tap: hidden at once, sent only when the 10-second toast closes, with links and reminders', async t => {
  const ids = load(row('a'), row('a1', { parent_task_id: 'a' }), row('b'), row('other', { due_at: day(1) }));
  links.set({ other: { kind: 'task', id: 'a1' }, b: { kind: 'habit', id: 'h' } });
  await reminders.loadReminderOverrides();
  reminders.setTaskReminder('a1', 10);
  clearAll(ids.slice(0, 3));
  assert.equal(said(), '지난 할 일 2개를 삭제했어요');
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
  clearAll(ids.slice(0, 4));
  const first = toast.getToastSnapshot().toast;
  clearAll(ids);
  await tick();
  assert.equal(toast.getToastSnapshot().toast, first);
  assert.equal(said(), copy.done(1, 1) + ' · ' + copy.kept(1));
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
  const ids = load(row('a'), daily('weekly', { recurrence_rule: 'FREQ=WEEKLY' }), row('remaining'));
  clearPicked(ids, new Set(['a', 'weekly']));
  await tick();
  const next = cached('weekly')!.due_at;
  controls().render('PlanDaySheet', [cached('remaining')!]).get('모두 오늘로')!.onPress();
  await tick();
  assert.equal(server.get('remaining')!.due_at, day(0, 0));
  assert.equal(server.get('weekly')!.due_at, next);
  assert.equal(server.has('a'), false);
});

test('completing a parent during the toast does not replace a deferred delete with completion', async t => {
  load(row('today', { due_at: day(0) }), row('past', { parent_task_id: 'today' }), row('future', { parent_task_id: 'past', due_at: day(5) }));
  clearAll(['past']);
  controls().render('TaskRow', [cached('today')!]).get('today 완료')!.onPress();
  await tick();
  t.mock.timers.tick(160);
  await tick();
  assert.deepEqual(sent(), ['DELETE /tasks/past', 'POST /tasks/today/complete']);
  assert.deepEqual([...server.keys()], ['today']);
});

test('what cannot go is left alone and said so: no next date, or a repeating subtask', async () => {
  const ids = load(ended('e'), daily('bad', { recurrence_rule: 'nonsense' }), row('one'), daily('sub', { parent_task_id: 'one', due_at: day(3) }));
  clearAll(ids.slice(0, 3));
  await tick();
  assert.equal(said(), copy.kept(3));
  assert.deepEqual([shown(), calls, toast.getToastSnapshot().toast?.actionLabel], [ids, [], undefined]);
});

test('the sheet deletes the ticked ones, says when only repeating ones or nothing was left', async () => {
  let ids = load(row('a'), row('b'), daily('r'));
  clearPicked(ids, new Set(['a']));
  assert.deepEqual([said(), shown()], ['할 일 1개를 삭제했어요', ['b', 'r']]);
  clearPicked(ids, new Set(['r']));
  assert.equal(said(), '반복 할 일 1개는 이번만 넘겼어요');
  await tick();
  calls = [];
  // Finished or moved on the other phone while the sheet was open.
  ids = load(row('a', { due_at: day(0) }));
  clearPicked([], new Set());
  await tick();
  assert.deepEqual([said(), calls, shown()], ['삭제할 지난 할 일이 없어요', [], ids]);
});

// A mutation before, during or between network attempts is pending in all three cases.
function saving(key: readonly string[], variables: unknown, state = {}) {
  const cache = client.getMutationCache();
  const mutation = cache.build(client, { mutationKey: key, scope: { id: 'edits' } }, {
    status: 'pending', variables, isPaused: false, failureCount: 0, ...state,
  } as never);
  return () => cache.remove(mutation);
}

test('both buttons leave pending edits above, below and on the selected task, counting each root once', async t => {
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
  for (const all of [true, false]) {
    if (all) clearAll(ids);
    else clearPicked(ids, new Set(ids));
    assert.equal(said(), (all ? copy.doneAll(1) : copy.done(1, 0)) + ' · ' + copy.kept(6));
    assert.deepEqual(waiting(), ['free']);
    assert.deepEqual(shown(), tasks.filter(t => !t.completed_at && t.id !== 'free').map(t => t.id));
    assert.ok(toast.triggerActiveToastAction());
    await tick();
    assert.deepEqual(sent(), []);
  }
  online = true;
  t.mock.timers.tick(5);
  await tick();
  assert.deepEqual(sent(), ['PATCH /tasks/repeat', 'PATCH /tasks/above']);
});

test('release only drops gone, completed, hidden, changed-action and newly unsafe trees, on both buttons', async () => {
  for (const all of [true, false]) {
    const ids = load(row('gone'), row('done'), row('hidden'), row('tree'), row('one'), daily('series'),
      row('edit'), row('saving'), row('waiting'), row('lost-child'), row('repeat-child'));
    server.set('lost', row('lost', { parent_task_id: 'lost-child' }));
    server.set('child', row('child', { parent_task_id: 'repeat-child', completed_at: day(-3) }));
    refresh();
    const finish = saving(writes.updateTask, { id: 'waiting' });
    const run = prepare(ids, all ? undefined : new Set(ids));
    finish();
    server.delete('gone');
    server.delete('lost');
    server.get('done')!.completed_at = day(0);
    data.hideTasks(['hidden']);
    server.set('one', daily('one'));
    server.set('series', row('series'));
    server.set('new', row('new', { parent_task_id: 'tree', completed_at: day(-1) }));
    server.get('child')!.recurrence_rule = 'FREQ=DAILY';
    server.get('edit')!.notes = 'changed';
    server.get('edit')!.due_at = day(1);
    server.set('arrived', row('arrived'));
    const stop = saving(writes.updateTask, { id: 'saving' });
    refresh();
    run();
    assert.deepEqual([waiting(), calls], [['edit', 'saving', 'lost-child'], []]);
    assert.equal(said(), (all ? copy.doneAll(3) : copy.done(3, 0)) + ' · ' + copy.kept(8));
    assert.ok(toast.triggerActiveToastAction());
    stop();
    data.unhideTasks(['hidden']);
  }
});

test('changes known only to the server are outside the release check and ordinary queued delete', async t => {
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
  clearPicked(['a'], new Set(['a']));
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
function controls(liveToast = false) {
  const buttons = new Map<string, Control>();
  const closing = { current: false };
  let handler: KeyHandler;
  let close: () => void;
  let slot = 0;
  const state = new Map<number, unknown>();
  const views: Record<string, (props: object) => void> = {};
  const feedback: import('../../lib/toast.ts').ShowToastOptions[] = [];
  const jsx = (view: (props: Control) => void, props: Control) => {
    if (['PlanDaySheetInner', 'OverdueDeleteActions'].includes(view?.name)) view(props);
    if (view?.name === 'DeleteOverdueList') view(props);
    if (view === mocks.Sheet) close = (props as unknown as { onClose: () => void }).onClose;
    const key = props.label ?? props.accessibilityLabel;
    if (key && typeof props.onPress === 'function') buttons.set(key, {
      ...props, onPress: (event = { nativeEvent: { detail: 0 } }) => props.onPress(event),
    });
  };
  const noop = () => {};
  const mocks = {
    ...data, ...toast, ...removal, ...restarted, ...reminders, queryClient: client, keys, taskLinks: links, batchSkip: skip, deletePlan,
    overduePlan, overdueDeleteCopy: copy, completionPlan, toggleSelected, Sheet: noop, matchesCombo,
    showToast: liveToast ? toast.showToast : (_: string, opts: typeof feedback[number]) => feedback.push(opts),
    useKeyHandler: (fn: KeyHandler) => { handler = fn; },
    jsx, jsxs: jsx, useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), useEffect: noop,
    useState: (init: unknown) => {
      const i = slot++;
      if (!state.has(i)) state.set(i, typeof init === 'function' ? init() : init);
      return [state.get(i), (v: unknown) => state.set(i, typeof v === 'function' ? v(state.get(i)) : v)];
    },
    useRef: (current: unknown) => mocks.useState({ current })[0], useTheme: () => ({ colors: {} }), useTaskFlow: () => flow,
    useTaskKinds: () => ({ focusable: new Set() }), useDailyFocus: () => ({ isMit: noop, isEvening: noop }),
    haptic: { warning: noop, tap: noop, success: noop }, Platform: { select: noop }, StyleSheet: { create: (x: object) => x },
    memo: (fn: unknown) => fn, useSortableRow: () => ({ pressBlocked: noop }), useSharedValue: () => ({ set: noop }),
    useLayout: () => ({ column: { width: 380 } }), PixelRatio: { getFontScale: () => 1 },
    usePersonalPrefs: () => ({ dayStartHour: 0, density: 'default' }), Temporal, useMinute: () => now.epochMilliseconds / 60_000,
    logicalToday: () => now.toZonedDateTimeISO('UTC').toPlainDate(), formatDue: () => 'due',
    useMutationState: ({ filters, select }: { filters: object; select: (m: unknown) => unknown }) =>
      client.getMutationCache().findAll(filters).map(select),
    batchGroupTargets: () => ({ roots: [], existingParents: [] }), orderProjects: () => [], useTaskMoreActions: () => [],
    suggestForToday: () => [], planBalancedReschedule: () => [], planAutoTimeSlots: () => [],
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
    key: (key: string, ctrl = false) => handler({ key, ctrl, shift: false, alt: false, meta: false, repeat: false, modal: true, editing: false }),
    close: () => close(),
    checkbox: (id: string) => [...buttons.values()].find(b => b.accessibilityLabel?.startsWith(id + ', ')),
    render(name: string, tasks: Task[], checks?: Set<string>) {
      if (!views[name]) {
        if (name === 'TaskRow') loadView('../../components/TaskRow');
        else if (name === 'BatchBar') loadView(name);
        else for (const file of ['OverdueBar', 'DeleteOverdueSheet', 'PlanDaySheet']) loadView(file);
      }
      slot = 0;
      buttons.clear();
      const open = data.useTasks().data!;
      const props = { visible: true, overdue: tasks, open, allOpen: open, openRoots: [], closing, onClose: noop };
      close = () => { closing.current = true; };
      if (name === 'OverdueBar') {
        const hook = views.useOverdueDelete(data.useTaskActions(), tasks, open, checks) as unknown as {
          count: number; deleteAll: () => void; pick: () => void; picking: boolean;
        };
        if (!hook.picking) views.OverdueBar({ count: hook.count, onDeleteAll: hook.deleteAll, onPickDelete: hook.pick });
      } else if (name === 'BatchBar') views.BatchBar({ selected: tasks, totalCount: tasks.length, onCancel: noop });
      else if (name === 'TaskRow') views.TaskRow({ task: tasks[0], onComplete: flow.complete });
      else views[name](props);
      return buttons;
    },
  };
}

test('a disabled row stays unchecked after its save finishes, until explicitly selected', () => {
  const ui = controls();
  const tasks = Array.from({ length: 10 }, (_, i) => row(String(i)));
  load(...tasks);
  const finish = saving(writes.updateTask, { id: '9' });
  const render = () => ui.render('DeleteOverdueList', tasks);
  assert.ok(render().has(copy.confirm(9)));
  assert.equal(ui.checkbox('9')?.accessibilityState?.checked, false);
  finish();
  render();
  assert.equal(ui.checkbox('9')?.accessibilityState?.checked, false);
  ui.checkbox('9')!.onPress();
  assert.ok(render().has(copy.confirm(10)));
  ui.checkbox('9')!.onPress();
  render().get(copy.confirm(9))!.onPress();
  assert.deepEqual(shown(), ['9']);
});

test('dragging off confirm then pressing Ctrl+A and Ctrl+Enter cannot submit a disabled button', () => {
  const ui = controls();
  const tasks = [row('a'), row('b')];
  load(...tasks);
  const button = ui.render('DeleteOverdueList', tasks).get(copy.confirm(2))!;
  button.onTouchStart();
  button.onPressIn?.();
  button.onPressOut({ nativeEvent: { touches: [{}] } });
  button.onTouchEnd?.();
  ui.key('a', true);
  assert.ok(ui.render('DeleteOverdueList', tasks).get(copy.confirm(0))!.disabled);
  ui.key('enter', true);
  assert.deepEqual([shown(), waiting(), said()], [['a', 'b'], [], undefined]);
});

test('select all cannot select a disabled parent by making its child eligible in the same render', () => {
  const ui = controls();
  const tasks = [row('root'), row('child', { parent_task_id: 'root' })];
  load(...tasks);
  const draw = () => ui.render('DeleteOverdueList', tasks);
  draw();
  ui.checkbox('root')!.onPress();
  draw();
  ui.checkbox('child')!.onPress();
  draw();
  assert.ok(ui.checkbox('root')!.disabled);
  ui.key('a', true);
  draw();
  assert.equal(ui.checkbox('root')!.accessibilityState?.checked, false);
  assert.equal(ui.checkbox('child')!.accessibilityState?.checked, true);
});

test('cancellation and drag-off do not leak a selection into release, accessibility, or another press', () => {
  const ui = controls();
  load(row('a'), row('b'));
  const render = () => ui.render('DeleteOverdueList', data.useTasks().data!);
  const touch = { nativeEvent: { touches: [] } };
  const click = { nativeEvent: { detail: 1 } };
  const first = render().get(copy.confirm(2))!;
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
  ui.checkbox('b')!.onPress();
  const latest = render().get(copy.confirm(1))!;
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
  const button = ui.render('DeleteOverdueList', data.useTasks().data!).get(copy.confirm(1))!;
  button.onTouchStart();
  ui.close();
  button.onPress({ nativeEvent: { touches: [] } });
  ui.key('enter', true);
  assert.deepEqual([shown(), waiting(), said()], [['a'], [], undefined]);
});

test('the web keyup handler uses the current button, including when disabled', () => {
  const ui = controls();
  const tasks = [row('a'), row('b')];
  load(...tasks);
  const draw = (count: number) => ui.render('DeleteOverdueList', tasks).get(copy.confirm(count))!;
  const keyup = { type: 'keyup', key: 'Enter', detail: 0 };
  draw(2).onPointerDown();
  ui.key('a', true);
  draw(0).onPressOut(keyup);
  draw(0).onPress(keyup);
  assert.deepEqual(waiting(), []);
  ui.checkbox('a')!.onPress();
  draw(1).onPress(keyup);
  assert.deepEqual(waiting(), ['a']);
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

test('a skip drawn by the picker never becomes a delete between a cache refresh and redraw', async () => {
  load(daily('r'), row('one'));
  const button = controls().render('DeleteOverdueList', data.useTasks().data!).get(copy.confirm(2))!;
  server.set('r', row('r'));
  refresh();
  button.onTouchStart();
  button.onPress({ nativeEvent: { touches: [] } });
  toast.dismissToast();
  await tick();
  assert.deepEqual([sent(), [...server.keys()]], [['DELETE /tasks/one'], ['r']]);
});

test('Escape or Android Back while holding 모두 삭제 cancels the planner press through the exit animation', () => {
  for (const escape of [true, false]) {
    const ui = controls();
    load(row('a'));
    const buttons = ui.render('PlanDaySheet', data.useTasks().data!);
    const button = buttons.get(copy.allLabel(1))!;
    button.onTouchStart();
    if (escape) ui.key('escape');
    else ui.close();
    if (!escape) buttons.get(copy.pick)!.onPress();
    button.onPress({ nativeEvent: { touches: [] } });
    assert.deepEqual([shown(), waiting(), said()], [['a'], [], undefined]);
  }
});

test('undo after a mixed 409 leaves the failed skip alone and restores the successful changes', async () => {
  const ids = load(row('a'), daily('conflict'), daily('ok'));
  server.get('conflict')!.due_at = day(5);
  clearAll(ids);
  await tick();
  assert.equal(said(), '실패');
  refresh();
  toast.dismissToast();
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual([shown(), server.get('conflict')?.due_at, server.get('ok')?.due_at], [ids, day(5), day(-2)]);
  assert.deepEqual(sent(), ['PATCH /tasks/conflict', 'PATCH /tasks/ok', 'PATCH /tasks/ok']);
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
  controls().render('DeleteOverdueList', data.useTasks().data!).get(copy.confirm(2))!.onPress();
  assert.deepEqual([said(), shown()], [copy.done(2, 0), []]);
  toast.dismissToast();
  await tick();
  assert.equal(server.size, 0);
});

test('the Today picker offers only the rows in its bar even when a blocked task has a check-only subtask', () => {
  const ui = controls();
  const tasks = [row('parent'), daily('appointment', { parent_task_id: 'parent' }), row('other')];
  load(...tasks);
  const draw = () => ui.render('OverdueBar', tasks, new Set(['appointment']));
  assert.ok(draw().has(copy.allLabel(2)));
  draw().get(copy.pick)!.onPress();
  const sheet = draw();
  assert.equal(ui.checkbox('appointment'), undefined);
  assert.ok(sheet.has(copy.confirm(1)));
});

test('the bar and picker count a grandchild once and unticking the ancestor exposes it through undated and finished tasks', () => {
  const ui = controls();
  const tasks = [row('deep', { parent_task_id: 'done' }), row('bridge', { parent_task_id: 'root', due_at: null }), row('root')];
  load(...tasks, row('done', { parent_task_id: 'bridge', completed_at: day(-1) }));
  const { allOverdue: overdue } = splitToday(tasks, data.bySchedule, now.epochMilliseconds);
  const bar = controls().render('OverdueBar', overdue);
  const render = () => ui.render('DeleteOverdueList', overdue);
  assert.ok(render().has(copy.confirm(1)));
  assert.ok(bar.has(copy.allLabel(1)));
  assert.equal(ui.checkbox('deep'), undefined);
  ui.checkbox('root')!.onPress();
  render();
  assert.equal(ui.checkbox('deep')?.accessibilityState?.checked, true);
  assert.ok(render().has(copy.confirm(1)));
  render().get(copy.confirm(1))!.onPress();
  assert.deepEqual([waiting(), shown()], [['deep'], ['bridge', 'root']]);
});

test('after travel the screen, bar, picker and delete use the same overdue rows', () => {
  const tasks = [row('past'), row('utc-today', { due_at: day(0) }), row('seoul-past', { due_at: day(0), timezone: 'Asia/Seoul' })];
  load(...tasks);
  const zone = 'Asia/Seoul';
  const reference = logicalDayStart(logicalToday(zone, 0, now), zone).add({ hours: 12 });
  const { allOverdue: overdue } = splitToday(tasks, data.bySchedule, now.epochMilliseconds);
  assert.deepEqual(overdue.map(t => t.id), ['past', 'seoul-past']);
  assert.deepEqual(tasks.filter(t => dueBucket(t, 0, now) === 'overdue'), overdue);
  // Even across a date boundary all controls honour the exact list they were handed.
  const later = splitToday(tasks, data.bySchedule, reference.epochMilliseconds).overdue;
  assert.ok(controls().render('DeleteOverdueList', later).has(copy.confirm(3)));
  const button = controls().render('OverdueBar', overdue).get(copy.allLabel(overdue.length))!;
  const sheet = controls().render('DeleteOverdueList', overdue);
  assert.ok(sheet.has(copy.confirm(overdue.length)));
  button.onPress();
  assert.equal(said(), copy.doneAll(overdue.length));
  assert.deepEqual(waiting(), overdue.map(task => task.id));
});

for (const screen of ['OverdueBar', 'DeleteOverdueList', 'PlanDaySheet']) {
  test(screen + ' holds the original selection, children and repeat rules across a refresh', async t => {
    const ui = controls();
    const render = () => {
      const tasks = data.useTasks().data!.filter(task => !task.parent_task_id);
      const button = ui.render(screen, tasks).get(screen === 'DeleteOverdueList' ? copy.confirm(3) : copy.allLabel(tasks.length));
      assert.ok(button);
      return button;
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
    assert.equal(said(), (screen === 'DeleteOverdueList' ? copy.done(1, 0) : copy.doneAll(1)) + ' · ' + copy.kept(2));
    toast.dismissToast();
    await tick();
    assert.deepEqual(calls, ['DELETE /tasks/safe']);
  });
}

test('random selections match the batch bar’s own delete and skip handlers, including undo', async t => {
  const bar = controls();
  let seed = 137;
  const pick = (n: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
  const events = ['unchanged', 'unchanged', 'unchanged', 'saving', 'hidden', 'series', 'unticked'];
  for (let round = 0; round < 240; round++) {
    const all = !!pick(2), undo = !!pick(2), ticked = new Set<string>();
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
      if (i < 2 || all || pick(2)) ticked.add(id);
      let event = i < 2 ? 'unchanged' : events[pick(events.length)];
      if (all && event === 'unticked') event = 'series';
      if (event === 'series') family.push(daily(id + '-r', {
        parent_task_id: family.at(-1)!.id, due_at: day(2), completed_at: pick(2) ? null : day(-1),
      }));
      if (event === 'unticked') family.push(row(id + '-out', { parent_task_id: family.at(-1)!.id }));
      return { root, parent, family, target: [parent, ...family][pick(size + 1)], event };
    });
    const listed = trees.flatMap(({ root, event }) => event === 'unticked' ? [root.id, root.id + '-out'] : [root.id]);
    const hidden = trees.filter(tree => tree.event === 'hidden').flatMap(tree => tree.family.map(item => item.id));
    data.hideTasks(hidden);
    const run = async (reference: boolean) => {
      client.clear();
      calls = [];
      patches = [];
      elapsed += 1000;
      load(...structuredClone(trees.flatMap(tree => [tree.parent, ...tree.family])));
      for (const { event, target } of trees) if (event === 'saving') saving(writes.updateTask, { id: target.id }, { isPaused: true });
      if (reference) {
        const selected = trees.filter(({ root, event }) =>
          ticked.has(root.id) && !['saving', 'hidden', 'series', 'unticked'].includes(event));
        const skips = selected.filter(t => t.root.recurrence_rule).map(t => t.root);
        const deletes = selected.filter(t => !t.root.recurrence_rule).map(t => t.root);
        bar.render('BatchBar', skips).get('이번 반복 건너뛰기')!.onPress();
        if (deletes.length) bar.render('BatchBar', deletes).get('삭제')!.onPress();
      } else if (all) clearAll(listed);
      else clearPicked(listed, ticked);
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
