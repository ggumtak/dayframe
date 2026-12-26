import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';
import { dehydrate, hydrate, MutationCache, QueryClient } from '@tanstack/react-query';

import { OPERATIONS } from '../../../../../packages/shared/operations.ts';
import { keys, writes } from '../../data/keys.ts';
import { movedOccurrenceSlot, type Task } from '../../lib/shared.ts';
import { parsePending } from './pendingDeletesModel.ts';
import { heldPress, missedTarget, type OverdueRow, overduePlan, overdueRows, stillListed } from './overdueDelete.ts';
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
let reminders: typeof import('../reminders/overrides.ts');
let restarted: typeof import('./pendingDeletes.ts');
let flow: ReturnType<typeof import('./useTaskFlow.ts').useTaskFlow>;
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
    removal = await import('./taskRemoval.ts');
    toast = await import('../../lib/toast.ts');
    ({ taskLinks: links } = await import('./taskLinks.ts'));
    reminders = await import('../reminders/overrides.ts');
    restarted = await import('./pendingDeletes.ts');
    flow = (await import('./useTaskFlow.ts')).useTaskFlow();
  } finally { hooks.deregister(); }
}

const now = Temporal.Instant.from('2026-03-10T15:00:00Z');
const midnight = now.toZonedDateTimeISO('UTC').startOfDay().toInstant();
const day = (days: number, hours = 9) => midnight.add({ hours: 24 * days + hours }).toString();
const row = (id: string, extra: Partial<Task> = {}) => ({
  id, user_id: 'A', updated_at: day(-3), title: id, kind: 'focus', project_id: null, parent_task_id: null, completed_at: null, due_at: day(-2), all_day: true,
  timezone: 'UTC', recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null, ...extra,
}) as Task;
const daily = (id: string, extra: Partial<Task> = {}) =>
  row(id, { recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: day(-2), ...extra });
const TODAY = day(0, 0);
const ended = (id: string) => daily(id, { recurrence_rule: 'FREQ=DAILY;UNTIL=20200101T000000Z' });

const rowsOf = (tasks: Task[], ids = tasks.map(task => task.id), completed: Task[] = []) =>
  overdueRows(ids, { open: tasks, completed, now, dayStartHour: 0 });
const summary = (rows: OverdueRow[]) => rows.map(item => [item.task.id, item.effect, item.family.size - 1]);
const plan = (tasks: Task[], listed: string[], ticked = listed, completed?: Task[]) => {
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
    ['b', 'keep', 1], ['c1', 'delete', 0],
  ]);
});

test('an overdue task shown by itself, beneath one that stays, is listed and cleared too', () => {
  // On 할 일 the undated task between them hides neither; the same beneath a one-off one goes with it.
  const under = (id: string) => [row(id + '1', { parent_task_id: id, due_at: null }), row(id + '2', { parent_task_id: id + '1' })];
  const tasks = [daily('r'), ...under('r'), ended('e'), ...under('e'), row('a'), ...under('a')], ids = ['r', 'r2', 'e', 'e2', 'a', 'a2'];
  assert.deepEqual(summary(rowsOf(tasks, ids)), [['r', 'skip', 2], ['r2', 'delete', 0], ['e', 'keep', 2], ['e2', 'delete', 0], ['a', 'delete', 2]]);
  assert.deepEqual(plan(tasks, ids), { remove: ['r2', 'e2', 'a'], skip: ['r'], left: 1 });
});

test('overdue deletion is excluded from both command surfaces and documented as screen only', () => {
  assert.deepEqual(OPERATIONS.filter(op => /overdue.*delete|delete.*overdue/.test(op.id)), []);
  const doc = readFileSync(new URL('../../../../../docs/action-parity.md', import.meta.url), 'utf8');
  assert.match(doc, /^\|T\d+ overdue delete\|.*\|none\|none\|.*\|excluded: .*screen.*\|\r?$/m);
});

test('skip keeps today’s occurrence, even after its time and when counting from completion', () => {
  const at = (due: string, extra: Partial<Task> = {}) => daily('r', { due_at: due, recurrence_anchor_at: due, all_day: false, ...extra });
  const weekly = { recurrence_rule: 'FREQ=WEEKLY' };
  for (const recurrence_mode of ['schedule', 'completion'] as const) {
    assert.equal(missedTarget(at(day(-1), { recurrence_mode }), now, 0), day(0));
    assert.equal(missedTarget(at(day(-1, 0), { recurrence_mode, all_day: true }), now, 0), TODAY);
    assert.equal(missedTarget(at(day(-7), { recurrence_mode, ...weekly }), now, 0), day(0));
    assert.equal(missedTarget(at(day(-7, 0), { recurrence_mode, ...weekly, all_day: true }), now, 0), TODAY);
  }
  // No occurrence today, so the interval still starts at completion.
  assert.equal(missedTarget(at(day(-1), { recurrence_mode: 'completion', ...weekly }), now, 0), day(7));
  assert.equal(missedTarget(at(day(-1), { occurrence_at: day(0) }), now, 0), day(1));
  const before = Temporal.Instant.from(day(0, 2)), after = Temporal.Instant.from(day(0, 4));
  assert.equal(missedTarget(at(day(-2)), before, 4), day(-1));
  assert.equal(missedTarget(at(day(-2, 0), { all_day: true }), before, 4), day(-1, 0));
  assert.equal(missedTarget(at(day(-2)), after, 4), day(0));
  const seoul = at(day(-1, 0), { timezone: 'Asia/Seoul' });
  for (const clock of [day(-1, 16), day(0, 14)]) assert.equal(missedTarget(seoul, Temporal.Instant.from(clock), 0), TODAY);
});

test('an unticked or repeating descendant stays protected across an unknown or finished parent', () => {
  const series = [row('a'), row('b'), daily('s', { parent_task_id: 'done', due_at: day(3) })];
  const deeper = [row('a'), row('mid', { parent_task_id: 'done', due_at: null }), daily('s', { parent_task_id: 'mid' })];
  const out = [row('a'), row('b'), row('out', { parent_task_id: 'done' }), daily('r')];
  const done = row('done', { parent_task_id: 'a', completed_at: day(-1) });
  for (const completed of [undefined, [], [row('old', { completed_at: day(-3) })], [done]]) {
    const remove = completed?.includes(done) ? ['b'] : [], left = 2 - remove.length;
    assert.deepEqual(plan(series, ['a', 'b'], undefined, completed), { remove, skip: [], left });
    assert.deepEqual(plan(deeper, ['a'], undefined, completed), { remove: [], skip: [], left: 1 });
    assert.deepEqual(plan(out, ['a', 'b', 'out', 'r'], ['a', 'b', 'r'], completed), { remove, skip: ['r'], left });
  }
  assert.deepEqual(plan([row('a'), row('a1', { parent_task_id: 'a' }), daily('r')], ['a', 'r']), { remove: ['a'], skip: ['r'], left: 0 });
});

test('a ticked task moved elsewhere leaves the sheet for good, so midnight does not delete it unseen', () => {
  const tomorrow = now.add({ hours: 24 });
  const listed = ['a', 'moved', 'out'], ticked = new Set(['a', 'moved']);
  const open = [row('a'), row('moved', { due_at: day(0) }), row('out', { due_at: day(0) })];
  const left = stillListed(listed, ticked, rowsOf(open, listed));
  assert.deepEqual(left, ['a', 'out']);
  assert.equal(stillListed(left, ticked, rowsOf(open, [...left])), left);
  assert.deepEqual(overduePlan(left, ticked, { open, completed: [], now: tomorrow, dayStartHour: 0 }).remove.map(task => task.id), ['a']);
});

test('a press acts on what the finger came down on, a screen reader’s on the latest', t => {
  const held = heldPress(), ran: string[] = [], touches = (count: number) => ({ nativeEvent: { touches: Array(count).fill(0) } });
  const show = (name: string) => held(() => { ran.push(name); });
  // The first of the two is sent before or after the other.
  for (const order of [['onTouchStart', 'onPressIn'], ['onPressIn', 'onTouchStart']] as const) {
    for (const event of order) show('old')[event](touches(1));
    // Slid off, long enough for something new to come, and back; a second finger beside it.
    show('old').onPressOut();
    t.mock.timers.tick(520);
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
  t.mock.timers.tick(520);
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

let calls: string[], online: boolean, unhost: () => void;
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
  client.clear();
  online = true;
  calls = [];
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
    if (id === 'reschedule-overdue') return Response.json({ count: 0 });
    const task = server.get(id);
    if (!task) return new Response(null, { status: 404 });
    if (init?.method === 'DELETE') {
      const drop = (root: string) => {
        server.delete(root);
        for (const item of server.values()) if (item.parent_task_id === root) drop(item.id);
      };
      drop(id);
      return new Response(null, { status: 204 });
    }
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body));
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

test('모두 삭제 is one tap: hidden at once, sent only when the 10-second toast closes, with links and reminders', async t => {
  const ids = load(row('a'), row('a1', { parent_task_id: 'a' }), row('b'), row('other', { due_at: day(1) }));
  links.set({ other: { kind: 'task', id: 'a1' }, b: { kind: 'habit', id: 'h' } });
  await reminders.loadReminderOverrides();
  reminders.setTaskReminder('a1', 10);
  removal.deleteAllOverdue(ids.slice(0, 3));
  assert.equal(said(), '지난 할 일 2개를 삭제했어요');
  assert.equal(toast.getToastSnapshot().toast?.duration, 10_000);
  assert.deepEqual(shown(), ['other']);
  await tick();
  restarted.useFinishPendingDeletes(); // The signed-in tree can remount while this toast is live.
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

test('one offline undo restores the whole selection, including today’s repeat and its original slot', async () => {
  online = false;
  const before = daily('r', { due_at: day(-1), recurrence_mode: 'completion', occurrence_at: day(-3) });
  const ids = load(row('a'), row('a1', { parent_task_id: 'a' }), before, ended('e'), row('unlisted'));
  removal.deleteAllOverdue(ids.slice(0, 4));
  const first = toast.getToastSnapshot().toast;
  removal.deleteAllOverdue(ids);
  await tick();
  assert.equal(toast.getToastSnapshot().toast, first);
  assert.equal(said(), '할 일 1개는 삭제하고, 반복 1개는 이번만 넘겼어요 · ' + copy.kept(1));
  assert.deepEqual([shown(), waiting(), cached('r')!.due_at], [['r', 'e', 'unlisted'], ['r', 'a'], TODAY]);
  // A stale screen cannot take the same repeat away from its original undo.
  removal.deleteOverdue(['r'], new Set(['r']));
  assert.equal(said(), copy.kept(1));
  assert.ok(toast.triggerActiveToastAction());
  await tick();
  assert.deepEqual([shown(), cached('r'), waiting(), sent()], [ids, before, [], []]);
});

test('what cannot go is left alone and said so: no next date, or a repeating subtask', async () => {
  const ids = load(ended('e'), daily('bad', { recurrence_rule: 'nonsense' }), row('one'), daily('sub', { parent_task_id: 'one', due_at: day(3) }));
  removal.deleteAllOverdue(ids);
  await tick();
  assert.equal(said(), copy.kept(3));
  assert.deepEqual([shown(), calls, toast.getToastSnapshot().toast?.actionLabel], [ids, [], undefined]);
});

test('undo of a moved, off-rule day preserves the exact slot and leaves another device’s identical target alone', async () => {
  const slot = day(-8), before = daily('off', { recurrence_rule: 'FREQ=WEEKLY', recurrence_anchor_at: slot, occurrence_at: slot });
  const ids = load(before, daily('other'));
  removal.deleteAllOverdue(ids);
  await tick();
  // Another device has independently advanced the second series to our target.
  const there = daily('other', { due_at: TODAY, updated_at: now.toString() });
  server.set('other', there);
  refresh();
  toast.triggerActiveToastAction();
  await tick();
  assert.deepEqual(sent(), []);
  assert.deepEqual([cached('off'), cached('other')], [before, there]);
  assert.deepEqual([...server.values()], [before, there]);
});

test('moving overdue items keeps the usual undo for hidden tasks and does not end the toast early', async () => {
  const [a, b] = load(row('a'), row('b'));
  removal.deleteOverdue([a], new Set([a]));
  const undo = flow.moveOverdueToday([cached(b)!]);
  await tick();
  assert.deepEqual(sent(), ['POST /tasks/reschedule-overdue']);
  toast.triggerActiveToastAction();
  undo();
  await tick();
  assert.deepEqual(sent().slice(1).sort(), ['PATCH /tasks/a', 'PATCH /tasks/b']);
  assert.deepEqual(shown(), [a, b]);
});

test('the sheet deletes the ticked ones, says when only repeating ones or nothing was left', async () => {
  let ids = load(row('a'), row('b'), daily('r'));
  removal.deleteOverdue(ids, new Set(['a']));
  assert.deepEqual([said(), shown()], ['할 일 1개를 삭제했어요', ['b', 'r']]);
  removal.deleteOverdue(ids, new Set(['r']));
  assert.equal(said(), '반복 할 일 1개는 이번만 넘겼어요');
  await tick();
  calls = [];
  // Finished or moved on the other phone while the sheet was open.
  ids = load(row('a', { due_at: day(0) }));
  removal.deleteOverdue(['a', 'x'], new Set(['a', 'x']));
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
    if (all) removal.deleteAllOverdue(ids);
    else removal.deleteOverdue(ids, new Set(ids));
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
  removal.deleteOverdue([...ids, 'safe'], new Set([...ids, 'safe']));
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

test('the same toast can skip a parent and act on its selected children in either list order', async () => {
  const ids = load(daily('child', { parent_task_id: 'parent' }), row('leaf', { parent_task_id: 'parent' }), daily('parent'));
  removal.deleteAllOverdue(ids);
  toast.dismissToast();
  await tick();
  assert.deepEqual(sent().sort(), ['DELETE /tasks/leaf', 'PATCH /tasks/child', 'PATCH /tasks/parent']);
  assert.deepEqual([...server.values()].map(task => task.due_at), [TODAY, TODAY]);
});

test('a retry rechecks local edits and a restored queue rechecks the server', async t => {
  online = false;
  removal.deleteAllOverdue(load(row('changed')));
  toast.dismissToast();
  await tick();
  client.setQueryData(keys.tasks, [row('changed', { due_at: day(-6) })]);
  online = true;
  t.mock.timers.tick(5);
  await tick();
  assert.deepEqual([sent(), shown()], [[], ['changed']]);

  online = false;
  removal.deleteOverdue(load(row('a'), row('b'), daily('r')), new Set(['a', 'b', 'r']));
  toast.dismissToast();
  await tick();
  server.set('child', row('child', { parent_task_id: 'a' }));
  server.get('r')!.due_at = day(-7);
  t.mock.timers.reset();
  online = true;
  await restart();
  assert.deepEqual(sent(), ['DELETE /tasks/b']);
  assert.deepEqual([...server.keys()], ['a', 'r', 'child']);
});

test('adding and undoing 60 pending deletions each leaves exactly one possible restart state', async () => {
  const ids = load(...Array.from({ length: 60 }, (_, i) => row(String(i))));
  removal.deleteAllOverdue(ids);
  assert.ok(toast.triggerActiveToastAction());
  assert.deepEqual(state.saved.map((s: string) => parsePending(s).length), [60, 0]);
  assert.deepEqual(shown(), ids);
  await restart();
  assert.deepEqual(sent(), []);
  assert.deepEqual([...server.keys()], ids);
});

test('the latest action wins Ctrl+Z even if the label is different, and a covered older undo never returns', () => {
  const ran: string[] = [];
  toast.showToast('first', { actionLabel: '실행 취소', onAction: () => ran.push('old') });
  toast.showToast('blocked', { why: 'blocked' });
  removal.deleteAllOverdue(load(row('a')));
  toast.showToast('held', { why: 'blocked' });
  assert.ok(toast.triggerActiveToastAction());
  assert.deepEqual([shown(), ran], [['a'], []]);
  removal.deleteOverdue(['a'], new Set(['a']));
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
  for (const m of client.getMutationCache().getAll()) if (m.meta?.overdue) void m.continue().catch(() => {});
  unhost = toast.registerToastHost(toast.newToastHostId());
  restarted.useFinishPendingDeletes();
  await tick();
  restarted.useFinishPendingDeletes();
  await tick();
}

test('a kill during the toast finishes only unchanged choices, even with a stale list', async () => {
  const ids = load(row('a'), row('root'), row('kept'), daily('r'), ended('e'));
  removal.deleteOverdue(ids, new Set(['a', 'root', 'r', 'e']));
  server.set('new', row('new', { parent_task_id: 'root' }));
  await restart();
  assert.deepEqual(sent().sort(), ['DELETE /tasks/a', 'PATCH /tasks/r']);
  assert.deepEqual([shown(), waiting()], [['root', 'kept', 'r', 'e'], []]);
  assert.deepEqual([...server.keys()], ['root', 'kept', 'r', 'e', 'new']);
  assert.equal(server.get('r')!.due_at, TODAY);
});

// The oracle knows the trees it built. It never uses the app's tree walker, save checks or delete plan.
test('random trees, pending edits, refreshes, kills and undo preserve every unselected or changed row', async t => {
  let seed = 137;
  const pick = (n: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
  for (let round = 0; round < 240; round++) {
    client.clear();
    calls = [];
    elapsed += 1000;
    const all = !!pick(2), ticked = new Set<string>();
    const trees = Array.from({ length: 8 }, (_, i) => {
      const id = round + '-' + i, parent = row('p' + id, { due_at: null });
      const root = (pick(3) ? row : daily)(id, { parent_task_id: parent.id });
      const family = [root], size = 1 + pick(6);
      while (family.length < size) family.push(row(id + '-' + family.length, {
        parent_task_id: family[pick(family.length)].id, completed_at: pick(4) ? null : day(-1),
      }));
      if (all || pick(2)) ticked.add(id);
      const target = [parent, ...family][pick(size + 1)];
      return { root, parent, family, target, event: pick(9) };
    });
    load(...trees.flatMap(tree => [tree.parent, ...tree.family]));
    const listed = trees.map(tree => tree.root.id);
    for (const { event, target } of trees) if (!event) saving(writes.updateTask, { id: target.id }, { isPaused: true });
    if (all) removal.deleteAllOverdue(listed);
    else removal.deleteOverdue(listed, ticked);
    const ms = pick(10_000);
    t.mock.timers.tick(ms);
    for (const { event, root, family, target } of trees) {
      const item = family[pick(family.length)];
      if (event === 1) saving(writes.completeTask, { id: target.id }, { failureCount: 2 });
      if (event === 2) item.due_at = day(3);
      if (event === 3) server.set('new' + root.id, row('new' + root.id, { parent_task_id: item.id }));
      if (event === 4) item.completed_at = day(0);
      if (!pick(4)) refresh();
    }
    const expected = structuredClone(server), undo = !!pick(2), kill = pick(4);
    if (undo) toast.triggerActiveToastAction();
    else if (kill !== 0) {
      // Kill before timeout, after the offline queue was written, or just after undo.
      online = kill !== 1;
      t.mock.timers.tick(10_000 - ms);
      await tick();
    }
    if (kill < 2) {
      online = true;
      t.mock.timers.reset();
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: now.epochMilliseconds });
      await restart();
    }
    await tick();
    const writesExpected: string[] = [];
    if (!undo) for (const { root, family, event } of trees) {
      if (!ticked.has(root.id) || event < 5 || (kill < 2 && family.some(t => t.completed_at))) continue;
      writesExpected.push((root.recurrence_rule ? 'PATCH' : 'DELETE') + ' /tasks/' + root.id);
      if (root.recurrence_rule) Object.assign(expected.get(root.id)!, { due_at: TODAY, updated_at: now.toString() });
      else for (const task of family) expected.delete(task.id);
    }
    assert.deepEqual(sent().sort(), writesExpected.sort(), 'round ' + round + ' at ' + ms + 'ms');
    assert.deepEqual(server, expected, 'round ' + round);
    refresh();
    assert.deepEqual(data.useTasks().data, [...expected.values()].filter(task => !task.completed_at));
    assert.deepEqual(waiting(), []);
  }
});
