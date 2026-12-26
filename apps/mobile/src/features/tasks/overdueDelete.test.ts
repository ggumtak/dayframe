import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, before, beforeEach, test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';
import { dehydrate, hydrate, MutationCache, QueryClient } from '@tanstack/react-query';

import { OPERATIONS } from '../../../../../packages/shared/operations.ts';
import { keys, writes } from '../../data/keys.ts';
import { movedOccurrenceSlot, type Task } from '../../lib/shared.ts';
import { parsePending } from './pendingDeletesModel.ts';
import { overduePlan, stillListed } from './overdueDelete.ts';
import { deletePlan } from './batchUndo.ts';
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
let pomos: typeof import('./taskPomo.ts').taskPomos;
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
    ({ taskPomos: pomos } = await import('./taskPomo.ts'));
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
  overduePlan(listed, new Set(ticked), { open, completed, now: now.epochMilliseconds, dayStartHour: 0 });
const summary = ({ rows }: ReturnType<typeof plan>) => rows.map(row => [row.task.id, row.effect, row.family.size - 1]);

test('only listed open tasks before the logical day qualify, and a nested selection counts once', () => {
  const open = [row('a'), row('child', { parent_task_id: 'a' }), row('unlisted'), row('today', { due_at: day(0) }),
    row('late', { due_at: day(-1) }), row('future', { due_at: day(3) }), row('none', { due_at: null })];
  const listed = ['child', 'a', 'a', 'today', 'late', 'future', 'none', 'gone', 'done'];
  const result = overduePlan(listed, new Set(listed), {
    open, completed: [row('done', { completed_at: day(-1) })], now: Date.parse(day(0, 2)), dayStartHour: 4,
  });
  assert.deepEqual(summary(result), [['a', 'delete', 1]]);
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

test('a ticked task moved elsewhere leaves the sheet for good, so midnight does not delete it unseen', () => {
  const tomorrow = now.add({ hours: 24 });
  const listed = ['a', 'moved', 'out'], ticked = new Set(['a', 'moved']);
  const open = [row('a'), row('moved', { due_at: day(0) }), row('out', { due_at: day(0) })];
  const left = stillListed(listed, ticked, plan(open, listed).rows);
  assert.deepEqual(left, ['a', 'out']);
  assert.equal(stillListed(left, ticked, plan(open, [...left]).rows), left);
  assert.deepEqual(overduePlan(left, ticked, { open, completed: [], now: tomorrow.epochMilliseconds, dayStartHour: 0 }).chosen.map(row => row.task.id), ['a']);
});

test('a press acts on what the finger came down on, a screen reader’s on the latest', t => {
  const held = removal.heldPress(), ran: string[] = [];
  const show = (name: string) => held(() => () => { ran.push(name); });
  // The first of the two is sent before or after the other.
  for (const order of [['onTouchStart', 'onPressIn'], ['onPressIn', 'onTouchStart']] as const) {
    for (const event of order) show('old')[event]();
    // Slid off, long enough for something new to come, and back; a second finger beside it.
    show('old').onPressOut();
    t.mock.timers.tick(520);
    show('new').onPressIn();
    show('new').onTouchStart();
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
  show('old').onTouchStart();
  show('old').onPressIn();
  show('old').onPressOut();
  show('old').onTouchEnd();
  t.mock.timers.tick(520);
  show('new').onPress();
  assert.deepEqual(ran, ['new']);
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

const prepare = (listed: string[], ticked?: Set<string>) =>
  removal.prepareOverdueDelete(data.useTaskActions(), listed, ticked && { ticked, going: ticked });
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
  clearAll(ids);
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
  clearPicked(['a', 'x'], new Set(['a', 'x']));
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

test('at dismissal a changed, missing or busy tree stays, with all its links and reminders', async () => {
  const ids = ['chain', 'date', 'time', 'repeat', 'done', 'parent', 'new', 'missing', 'lost', 'busy', 'ok'];
  load(...ids.map(id => id === 'chain' ? row(id, { parent_task_id: 'ancestor' }) : row(id)),
    ...ids.map(id => row(id + '1', { parent_task_id: id })), row('ancestor'), row('above'), row('safe'));
  links.set(Object.fromEntries(ids.map(id => [id, { kind: 'habit', id: 'h' }])));
  reminders.setTaskReminder('busy1', 10);
  clearPicked([...ids, 'safe'], new Set([...ids, 'safe']));
  server.get('ancestor')!.parent_task_id = 'above';
  saving(writes.updateTask, { id: 'above' });
  Object.assign(server.get('date')!, { due_at: day(-4) });
  Object.assign(server.get('time1')!, { all_day: false });
  Object.assign(server.get('repeat1')!, { recurrence_rule: 'FREQ=DAILY' });
  Object.assign(server.get('done1')!, { completed_at: day(0) });
  Object.assign(server.get('parent')!, { parent_task_id: 'ok' });
  server.set('new1a', row('new1a', { parent_task_id: 'new1', completed_at: day(-1) }));
  server.delete('missing1');
  server.delete('lost');
  // The newly attached child also protects its new parent.
  refresh();
  saving(writes.reorderTasks, [{ id: 'busy1', position: 1 }]);
  toast.dismissToast();
  await tick();
  assert.deepEqual(sent(), ['DELETE /tasks/safe']);
  assert.deepEqual(shown(), [...server.values()].filter(t => !t.completed_at).map(t => t.id));
  assert.deepEqual(Object.keys(links.get()), ids);
  assert.equal((await reminders.loadReminderOverrides()).tasks.busy1, 10);
  assert.deepEqual(waiting(), []);
});

test('hidden tasks and their relatives stay hidden without losing the original undo', async () => {
  const ids = load(row('one'), row('sub', { parent_task_id: 'one' }), row('two'), row('other'));
  data.hideTasks(['sub', 'two']);
  clearAll(ids);
  assert.equal(said(), copy.doneAll(1) + ' · ' + copy.kept(3));
  assert.deepEqual(waiting(), ['other']);
  toast.triggerActiveToastAction();
  assert.deepEqual(shown(), ['one', 'other']);
  data.unhideTasks(['sub', 'two']);
});

test('changes under a held finger can only narrow the selection on both buttons', async () => {
  for (const all of [true, false]) {
    const ids = load(row('a'), row('root'), daily('r'), row('edit'), row('tag'), row('bad'), row('waiting'));
    const finish = saving(writes.updateTask, { id: 'waiting' });
    const run = prepare(ids, all ? undefined : new Set(ids));
    assert.deepEqual([calls, waiting(), shown()], [[], [], ids]);
    finish();
    server.set('r', row('r'));
    server.set('arrived', row('arrived'));
    server.set('new', row('new', { parent_task_id: 'root', due_at: null }));
    server.get('edit')!.notes = 'changed';
    client.setQueryData(keys.taskTags, [{ task_id: 'tag', tag_id: 'blue' }]);
    const stop = saving(writes.updateTask, { id: 'bad' });
    refresh();
    run();
    await tick();
    assert.deepEqual([waiting(), calls], [['a'], []]);
    assert.equal(said(), (all ? copy.doneAll(1) : copy.done(1, 0)) + ' · ' + copy.kept(6));
    assert.ok(toast.triggerActiveToastAction());
    stop();
    client.setQueryData(keys.taskTags, []);
  }
});

test('tag additions, removals and renames on a parent or descendant matter, tag order does not', async () => {
  const link = (task_id: string, tag_id: string) => ({ task_id, tag_id });
  const ids = load(row('add'), row('remove'), row('rename'), row('same'),
    row('done', { parent_task_id: 'rename', completed_at: day(-1) }));
  const stable = [link('same', 'a'), link('same', 'b')];
  client.setQueryData(keys.tags, [{ id: 'x', name: 'before' }]);
  client.setQueryData(keys.taskTags, [link('remove', 'a'), link('done', 'x'), ...stable]);
  clearAll(ids.slice(0, 4));
  client.setQueryData(keys.tags, [{ id: 'x', name: 'after' }]);
  client.setQueryData(keys.taskTags, [link('add', 'b'), link('done', 'x'), ...stable.reverse()]);
  toast.dismissToast();
  await tick();
  assert.deepEqual(calls, ['DELETE /tasks/same']);
  assert.deepEqual(shown(), ['add', 'remove', 'rename']);
});

test('a changed reminder, start-after link, app or Pomodoro plan also restores the affected tree', async () => {
  const ids = load(row('app'), row('pomo'), row('alert'), row('link'), row('same'), row('sub', { parent_task_id: 'alert' }));
  await reminders.loadReminderOverrides();
  clearAll(ids);
  apps.set({ app: { app: 'example.test' } });
  pomos.set({ pomo: { focus: 20, rest: 5, rounds: 3 } });
  reminders.setTaskReminder('sub', 15);
  links.set({ link: { kind: 'habit', id: 'habit' } });
  toast.dismissToast();
  await tick();
  assert.deepEqual(calls, ['DELETE /tasks/same']);
  assert.deepEqual(shown(), ['app', 'pomo', 'alert', 'link', 'sub']);
  assert.equal(reminders.getOverridesSnapshot().tasks.sub, 15);
  assert.equal(links.get().link?.id, 'habit');
});

test('a title, notes, classification, schedule, order or list change needs no updated timestamp to veto deletion', async () => {
  const changes = { title: 'new', notes: 'note', priority: 2, duration_minutes: 45, kind: 'check',
    project_id: 'list', section_id: 'section', position: 200, timezone: 'Asia/Seoul', all_day: false,
    recurrence_rule: 'FREQ=DAILY', recurrence_mode: 'completion', recurrence_anchor_at: day(-1),
    recurrence_local_time: '12:00', occurrence_at: day(-4), updated_at: day(-1) };
  const ids = load(...Object.keys(changes).map(id => row(id)));
  clearAll(ids);
  for (const [id, value] of Object.entries(changes)) Object.assign(server.get(id)!, { [id]: value });
  refresh();
  toast.dismissToast();
  await tick();
  assert.deepEqual([shown(), waiting(), calls], [ids, [], []]);
});

test('changes known only to the server are outside the single cache check and ordinary queued delete', async t => {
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
  assert.deepEqual([apps.get().a, links.get().other, reminders.getOverridesSnapshot().tasks.a], [undefined, undefined, undefined]);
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
type Control = { onPress: () => void; onPressIn: () => void; label?: string; accessibilityLabel?: string };
function controls() {
  const buttons = new Map<string, Control>();
  let slot = 0;
  const state = new Map<number, unknown>();
  const views: Record<string, (props: object) => void> = {};
  const feedback: import('../../lib/toast.ts').ShowToastOptions[] = [];
  const jsx = (view: (props: Control) => void, props: Control) => {
    if (['PlanDaySheetInner', 'OverdueDeleteActions'].includes(view?.name)) view(props);
    const key = props.label ?? props.accessibilityLabel;
    if (key && typeof props.onPress === 'function') buttons.set(key, props);
  };
  const noop = () => {};
  const mocks = {
    ...data, ...toast, ...removal, ...restarted, ...reminders, queryClient: client, keys, taskLinks: links, batchSkip: skip, deletePlan,
    overduePlan, stillListed, overdueDeleteCopy: copy, showToast: (_: string, opts: typeof feedback[number]) => feedback.push(opts),
    jsx, jsxs: jsx, useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), useEffect: noop,
    useState: (init: unknown) => {
      const i = slot++;
      if (!state.has(i)) state.set(i, typeof init === 'function' ? init() : init);
      return [state.get(i), (v: unknown) => state.set(i, typeof v === 'function' ? v(state.get(i)) : v)];
    },
    useRef: (current: unknown) => ({ current }), useTheme: () => ({ colors: {} }), useTaskFlow: () => flow,
    useTaskKinds: () => ({ focusable: new Set() }), useDailyFocus: () => ({ isMit: noop, isEvening: noop }),
    haptic: { warning: noop, tap: noop, success: noop }, Platform: { select: noop }, StyleSheet: { create: (x: object) => x },
    memo: (fn: unknown) => fn, useSortableRow: () => ({ pressBlocked: noop }), useSharedValue: () => ({ set: noop }),
    useLayout: () => ({ column: { width: 380 } }), PixelRatio: { getFontScale: () => 1 },
    usePersonalPrefs: () => ({ dayStartHour: 0, density: 'default' }), Temporal, useMinute: () => now.epochMilliseconds / 60_000,
    logicalToday: () => now.toZonedDateTimeISO('UTC').toPlainDate(), useMutationState: () => [],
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
    render(name: string, tasks: Task[]) {
      if (!views[name]) {
        if (name === 'TaskRow') loadView('../../components/TaskRow');
        else if (name === 'BatchBar') loadView(name);
        else for (const file of ['OverdueBar', 'DeleteOverdueSheet', 'PlanDaySheet']) loadView(file);
      }
      slot = 0;
      buttons.clear();
      const props = { visible: true, overdue: tasks, openRoots: [], closing: { current: false }, onClose: noop };
      if (name === 'OverdueBar') {
        const hook = views.useOverdueDelete(data.useTaskActions()) as unknown as { deleteAll: (tasks: Task[]) => () => void };
        views.OverdueBar({ count: tasks.length, onDeleteAll: () => hook.deleteAll(tasks), onPickDelete: noop });
      } else if (name === 'BatchBar') views.BatchBar({ selected: tasks, totalCount: tasks.length, onCancel: noop });
      else if (name === 'TaskRow') views.TaskRow({ task: tasks[0], onComplete: flow.complete });
      else views[name](props);
      return buttons;
    },
  };
}

for (const screen of ['OverdueBar', 'DeleteOverdueList', 'PlanDaySheet']) {
  test(screen + ' holds the original selection, children and repeat rules across a refresh', async () => {
    const ui = controls();
    const render = () => {
      const tasks = data.useTasks().data!.filter(task => !task.parent_task_id);
      const button = ui.render(screen, tasks).get(screen === 'DeleteOverdueList' ? copy.confirm(3) : copy.allLabel(tasks.length));
      assert.ok(button);
      return button;
    };
    load(row('safe'), row('tree'), daily('skip'));
    render().onPressIn();
    load(row('safe'), row('tree'), row('skip'), row('new'), row('child', { parent_task_id: 'tree' }));
    render().onPress();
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
  const events = ['unchanged', 'unchanged', 'unchanged', 'saving', 'hidden', 'series', 'unticked',
    'late save', 'date', 'child', 'title', 'tag'];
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
    const hidden = trees.filter(tree => tree.event === 'hidden').map(tree => tree.target.id);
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
        const deletes = selected.filter(t => !t.root.recurrence_rule && (undo || t.event === 'unchanged')).map(t => t.root);
        bar.render('BatchBar', skips).get('이번 반복 건너뛰기')!.onPress();
        if (deletes.length) bar.render('BatchBar', deletes).get('삭제')!.onPress();
      } else if (all) clearAll(listed);
      else clearPicked(listed, ticked);
      await tick();
      const immediate = structuredClone(patches);
      const tags = [];
      for (const { event, root, family, target } of trees) {
        if (root.recurrence_rule) continue;
        const item = server.get(family.at(-1)!.id)!;
        if (event === 'late save') saving(writes.completeTask, { id: target.id }, { failureCount: 2 });
        if (event === 'date') item.due_at = day(3);
        if (event === 'child') server.set('new' + root.id, row('new' + root.id, { parent_task_id: item.id }));
        if (event === 'title') item.title = 'another title';
        if (event === 'tag') tags.push({ task_id: item.id, tag_id: 'new' });
      }
      client.setQueryData(keys.taskTags, tags);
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
