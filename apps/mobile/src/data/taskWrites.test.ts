import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, test } from 'node:test';
import { dehydrate, hydrate, QueryClient } from '@tanstack/react-query';

import { cachedData, emptyData } from '../features/backup/offlineData.ts';
import { planRestore } from '../features/backup/format.ts';
import { CHECK_ONLY_TAG, completedRows, type TaskKind } from '../features/tasks/taskKind.ts';
import { ApiFailure, MutationAbortedError, shouldRetryWrite } from '../lib/apiErrors.ts';
import type { Task } from '../lib/shared.ts';
import { keys, writes } from './keys.ts';
import type { RejectedLine } from './quickBatch.ts';

// The registered write handlers and the real request code, with the account, the device and the network replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export let queryClient;
  export const reset = client => { queryClient = client; Object.assign(state, { claimed: 'A', session: 'A', saves: 0, toast: null }); };
  const token = user => 'h.' + btoa(JSON.stringify({ sub: user })) + '.s';
  const session = async owner => state.session && (owner === undefined || owner === state.session) ? token(state.session) : null;
  export const accessToken = session, refreshedToken = session;
  export const claimedAccountId = () => state.claimed;
  export const checkpointWrites = async () => { state.saves++; }, flushPersistedClient = async () => true;
  export const hold = async () => {}, settle = () => {};
  export const apiBase = 'https://example.invalid', env = { supabaseKey: 'anon', supabaseUrl: 'https://example.invalid' };
  export const showToast = (text, options) => { state.toast = options; };
  export const getPersonalPrefs = () => ({ dayStartHour: 0 }), usePersonalPrefs = getPersonalPrefs;
  export const completionDismissKey = () => '', repeatedOccurrence = () => false, useDismissedCompletions = () => new Set();
  export const deviceTimeZone = () => 'Asia/Seoul', logicalDayStart = () => {}, parsedDue = () => {}, sameInstant = () => true;
  export const logicalToday = () => '2026-12-23', Temporal = { Instant: { from: at => at }, Now: { instant: () => 0 } };
  let ids = 0; export const uuid = () => 'id' + ids++;
  export const resolvedListChecks = async () => true, listChecks = () => true;
  export const projectMetaReady = async () => state.looksReadable ?? true, patchProjectMeta = (id, look) => { state.looks = { ...state.looks, [id]: look }; };
  export const nextOccurrence = () => {}, occurrenceFloor = () => {}, movedOccurrenceSlot = () => null;
  export const runCopy = { loading: '' };
  export const EMPTY_SESSION_MOD = { id: '', pausedAt: null, pausedMs: 0, extraSeconds: 0 }, STOPWATCH_MAX_SECONDS = 28800;
  export const focusSessionModReady = async () => state.mod ?? EMPTY_SESSION_MOD;
  export const endRefused = async vars => state.end ?? null, closeRefused = async (vars, end, another) => { state.closed = vars.id + (another ? ' but its alerts' : ''); state.savedCut = state.saves; state.atClose = state.look?.(); }, tellRefused = vars => { state.told = vars.id; };
`);
const mocked = new Set(['@/lib/dates', '@/lib/ids', '@/lib/toast', '@/lib/shared', '@/features/settings/prefsStore',
  '@/features/focus/refused', '@/features/focus/prefs', '@/features/tasks/projectMeta', '@/features/tasks/dismissedCompletions', '@/data/client', './client', './auth', './env', '../taskRun/copy']);
const { state, reset } = await import(mock);
let api: typeof import('../lib/api.ts').api;
let refreshKinds: () => void;
let liveKinds: typeof import('../features/tasks/useTaskKinds.ts').liveKinds;
let setTaskKind: typeof import('./tasks.ts').setTaskKind;
let whenCopied: typeof import('./tasks.ts').whenCopied;
before(async () => {
  const src = new URL('../', import.meta.url).href;
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  try {
    // The handlers register on the client that exists at import time.
    reset(new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, networkMode: 'always' } } }));
    client = (await import(mock)).queryClient;
    ({ setTaskKind, whenCopied } = await import('./tasks.ts'));
    ({ api } = await import('../lib/api.ts'));
    await import('./focus.ts');
    ({ liveKinds, refreshKinds } = await import('../features/tasks/useTaskKinds.ts'));
  } finally { hooks.deregister(); }
});

let client: QueryClient;
let calls: { who: string; request: string; body: Record<string, unknown> }[];
let reply: (request: string, body: Record<string, unknown>, query: URLSearchParams) => Response | Promise<Response>;
const originalFetch = globalThis.fetch;
beforeEach(() => {
  client.clear();
  reset(client);
  calls = [];
  globalThis.fetch = async (input, init) => {
    const who = JSON.parse(atob(new Headers(init?.headers).get('Authorization')!.split('.')[1])).sub;
    const { pathname, searchParams } = new URL(String(input));
    const request = init?.method + ' ' + pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ who, request, body });
    return reply(request, body, searchParams);
  };
});
afterEach(() => { globalThis.fetch = originalFetch; client.clear(); });

const kindChange = (kind: TaskKind) => ({ taskId: 't', attach: [], detach: [], kind });
const run = (key: readonly string[], vars: unknown, more: { retry?: boolean; retryDelay?: number } = {}) =>
  client.getMutationCache().build<unknown, Error, unknown, unknown>(client, { mutationKey: key, ...more }).execute(vars);
const row = (id: string, extra: Partial<Task> = {}) => ({
  id, user_id: 'A', title: id, kind: 'focus', project_id: null, completed_at: null, due_at: null, recurrence_rule: null, ...extra,
}) as Task;
const open = () => client.getQueryData<Task[]>(keys.tasks)!;
const failure = (status: number, code: string) => Response.json({ error: { code, message: '' } }, { status });
/** Holds the first answer to `request` until the test lets it go. */
function delayed(request: string, answer: Response) {
  let release = () => {};
  let sent = () => {};
  const waiting = new Promise<void>(resolve => { sent = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const next = reply;
  let held = false;
  reply = async (path, body, query) => {
    if (path !== request || held) return next(path, body, query);
    held = true;
    sent();
    await gate;
    return answer;
  };
  return { waiting, release };
}

test('a late 401 after sign-out and another sign-in never sends the text with the new account', async () => {
  reply = () => Response.json({ id: 'x' });
  client.setQueryData(keys.tasks, []);
  for (const [request, send] of [
    ['POST /tasks', () => run(writes.createTask, { id: 't', input: { title: 'private' } })],
    ['POST /projects', () => run(writes.createProject, 'private')],
    ['POST /tags', () => run(writes.createTag, 'private')],
    // Writes that are not bound to an owner stop at the retry too.
    ['POST /habits', () => api.createHabit({ name: 'private' } as never)],
  ] as const) {
    Object.assign(state, { claimed: 'A', session: 'A' });
    calls = [];
    const late = delayed(request, failure(401, 'UNAUTHORIZED'));
    const write = send();
    await late.waiting;
    Object.assign(state, { claimed: 'B', session: 'B' });
    late.release();
    await assert.rejects(write);
    assert.deepEqual(calls.map(call => call.who), ['A'], request);
  }
});

test('a list keeps the colour and icon chosen with it, although the screen is gone when it is sent', async () => {
  state.looks = {};
  const look = { color: '#123456', icon: 'book' };
  reply = () => Response.json({ id: 'p', name: '여행' });
  await run(writes.createProject, { name: '여행', look });
  assert.deepEqual([calls[0].body, state.looks], [{ name: '여행' }, { p: look }]);
  assert.deepEqual(client.getQueryData(keys.projects), [{ id: 'p', name: '여행' }]);
  // Sent once already, with the answer lost: the list is there under its name.
  reply = request => (request === 'POST /projects' ? failure(409, 'CONFLICT') : Response.json({ items: [{ id: 'q', name: '여행' }], nextOffset: null }));
  await run(writes.createProject, { name: '여행', look });
  assert.deepEqual(state.looks.q, look);
  // A name alone, as an earlier version queued it.
  state.looks = {};
  reply = () => Response.json({ id: 'r', name: '옛 목록' });
  await run(writes.createProject, '옛 목록');
  assert.deepEqual([calls.at(-1)!.body, state.looks], [{ name: '옛 목록' }, {}]);
  // Looks that cannot be read are never replaced by this one alone.
  state.looksReadable = false;
  await run(writes.createProject, { name: '옛 목록', look });
  assert.deepEqual(state.looks, {});
  delete state.looksReadable;
});

test('an account change between two requests of one write stops it, and a mere sign-out keeps it queued', async () => {
  const vars = () => ({ id: 't', input: { title: 'milk' }, projectName: 'shop', tagNames: ['home'] });
  const server = (request: string) => {
    if (request === 'POST /projects') return Response.json({ id: 'p', name: 'shop' });
    if (request === 'POST /tags') return Response.json({ id: 'tag', name: 'home' });
    return request === 'POST /tasks' ? Response.json(row('t', { kind: 'check' })) : new Response(null, { status: 204 });
  };
  reply = server;
  client.setQueryData(keys.projects, []);
  let late = delayed('POST /projects', Response.json({ id: 'p', name: 'shop' }));
  let write = run(writes.createTask, vars());
  await late.waiting;
  Object.assign(state, { claimed: 'B', session: 'B' });
  late.release();
  await assert.rejects(write, MutationAbortedError);
  assert.deepEqual(calls.map(call => call.request), ['POST /projects']);
  assert.deepEqual(client.getQueryData(keys.projects), []);

  // A revoked session while the task was being created: retried like a 401 instead of being dropped.
  Object.assign(state, { claimed: 'A', session: 'A' });
  reply = server;
  late = delayed('POST /tasks', Response.json(row('t', { kind: 'check' })));
  const queued = vars();
  write = run(writes.createTask, queued);
  await late.waiting;
  Object.assign(state, { claimed: null, session: null });
  late.release();
  await assert.rejects(write, error => error instanceof ApiFailure && error.status === 401 && shouldRetryWrite(error));
  await assert.rejects(run(writes.setTaskTags, kindChange('check')), shouldRetryWrite);
  Object.assign(state, { claimed: 'A', session: 'A' });
  calls = [];
  await run(writes.createTask, queued);
  assert.deepEqual(calls.map(call => call.request), ['POST /tasks', 'POST /tags', 'PUT /tasks/t/tags/tag']);
});

test('a kind change answered after the task was completed reaches every copy, both ways', async () => {
  const tag = { id: 'marker', user_id: 'A', name: CHECK_ONLY_TAG, created_at: '' };
  for (const [from, to] of [['focus', 'check'], ['check', 'focus']] as [TaskKind, TaskKind][]) {
    client.clear();
    const link = { user_id: 'A', task_id: 't', tag_id: tag.id };
    client.setQueryData(keys.tags, [tag]);
    client.setQueryData(keys.taskTags, from === 'check' ? [link] : []);
    client.setQueryData(keys.tasks, [row('t', { kind: from })]);
    client.setQueryData(keys.completedTasks, [row('other', { completed_at: 'x', kind: 'check' })], { updatedAt: 20 });
    client.setQueryData(keys.completedSubtasks('parent'), [row('t', { completed_at: 'x', kind: from }), row('other', { completed_at: 'x' })], { updatedAt: 10 });
    client.setQueryData(keys.doneOn('2026-12-23', 0), []);
    reply = request => (request === 'GET /tags' ? Response.json({ items: [tag], nextOffset: null }) : new Response(null, { status: 204 }));
    const late = delayed((to === 'check' ? 'PUT' : 'DELETE') + ' /tasks/t/tags/marker', new Response(null, { status: 204 }));
    const change = run(writes.setTaskTags, kindChange(to));
    await late.waiting;
    // The completion stalls offline behind the change, in the shared order of writes.
    const completion = client.getMutationCache().build(client, { mutationKey: writes.completeTask, retry: false });
    reply = () => { throw new Error('offline'); };
    const stalled = completion.execute({ id: 't', request_id: 'r', expected_updated_at: '', occurrence_due_at: null, completed_at: 'now' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(open(), []);
    late.release();
    await change;
    for (const key of [keys.completedTasks, keys.completedSubtasks('parent')]) {
      assert.equal(client.getQueryData<Task[]>(key)!.find(task => task.id === 't')?.kind, to);
    }
    assert.equal(client.getQueryData<{ task: Task }[]>(keys.doneOn('2026-12-23', 0))![0].task.kind, to);
    // An older parent list did not become the newest answer for its other rows.
    assert.equal(client.getQueryState(keys.completedSubtasks('parent'))!.dataUpdatedAt, 10);
    assert.equal(completedRows(client).filter(task => task.id === 'other').at(-1)?.kind, 'check');
    const backup = cachedData(client, 'A');
    assert.deepEqual(backup.task_tags.filter(item => item.task_id === 't'), to === 'check' ? [link] : []);
    await assert.rejects(stalled);
    reply = () => failure(500, 'SERVER');
    await assert.rejects(run(writes.reopenTask, row('t', { kind: from, completed_at: 'now' })));
    assert.equal(open().find(task => task.id === 't')?.kind, to);
  }
});

test('a kind change saved offline is an empty tag edit to a build that does not know it, and still lands here', async () => {
  const tag = { id: 'marker', user_id: 'A', name: CHECK_ONLY_TAG, created_at: '' };
  client.setQueryData(keys.tasks, [row('t')]);
  client.setQueryData(keys.tags, [tag]);
  client.setQueryData(keys.taskTags, []);
  reply = () => new Promise(() => {}); // no answer yet
  setTaskKind('t', 'check');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...liveKinds().checks], ['t']);
  const disk = JSON.parse(JSON.stringify(dehydrate(client, { shouldDehydrateMutation: () => true }))).mutations;
  assert.equal(disk.length, 1);
  // App 3.6.0 has a handler for exactly this key and does nothing for empty lists, so nothing waits behind it.
  assert.deepEqual(disk[0].mutationKey, ['write', 'task', 'tags']);
  assert.deepEqual(disk[0].state.variables, { taskId: 't', attach: [], detach: [], kind: 'check' });

  client.getMutationCache().clear();
  reply = () => new Response(null, { status: 204 });
  hydrate(client, { queries: [], mutations: [{ ...disk[0], state: { ...disk[0].state, isPaused: true } }] });
  assert.deepEqual([...liveKinds().checks], ['t']);
  calls = [];
  await client.getMutationCache().getAll()[0].continue();
  assert.deepEqual(calls.map(call => call.request), ['PUT /tasks/t/tags/marker']);
  assert.equal(open()[0].kind, 'check');
});

test('a backup between finding the list and creating the task keeps the list', async () => {
  reply = () => failure(500, 'SERVER');
  for (const edit of ['none', 'moved', 'joined'] as const) {
    client.setQueryData<Task[]>(keys.tasks, []);
    client.setQueryData(keys.projects, []);
    const list = delayed('POST /projects', Response.json({ id: 'p', user_id: 'A', name: 'shop' }));
    const late = delayed('POST /tasks', failure(500, 'SERVER'));
    const write = run(writes.createTask, { id: 't', input: { title: 'errand' }, projectName: 'shop' });
    await list.waiting;
    assert.equal(open()[0].project_id, null);
    client.setQueryData<Task[]>(keys.tasks, rows => rows!.map(task => (edit === 'joined' ? { ...task, user_id: 'A', project_id: null } : task)));
    if (edit === 'moved') {
      client.getMutationCache().build(client, { mutationKey: writes.updateTask }, {
        status: 'pending', variables: { id: 't', patch: { project_id: null } }, submittedAt: 1, isPaused: true,
        data: undefined, context: undefined, error: null, failureCount: 0, failureReason: null,
      });
    }
    list.release();
    await late.waiting;
    assert.equal(calls.at(-1)?.body.project_id, 'p');
    assert.equal(open()[0].project_id, edit === 'none' ? 'p' : null);
    if (edit === 'none') {
      const plan = planRestore(cachedData(client, 'A'), emptyData());
      assert.equal(plan.tasks[0].project_id, 'p');
      assert.equal(plan.tasks[0].kind, 'check');
    }
    client.getMutationCache().clear(); // the queued move is not part of this
    late.release();
    await assert.rejects(write);
  }
});

test('a note written on two devices keeps both texts, one save after another', async () => {
  let notes: string | null = '약속 강남';
  reply = (request, body) => {
    if (request !== 'PATCH /rest/v1/tasks') return Response.json({ id: 't', title: 't', kind: 'check', notes });
    notes = body.notes as string | null;
    return Response.json([{ id: 't', title: 't', notes }]);
  };
  const save = (from: string, to: string | null) => run(writes.updateTask, { id: 't', patch: { notes: to }, notesFrom: from });
  await save('약속', '약속 3');
  await save('약속 3', '약속 3시');
  assert.equal(notes, '약속 3시\n약속 강남');
  // Nothing else was written: the text goes out as it is, also when it is cleared.
  notes = '약속';
  await save('약속', null);
  assert.equal(notes, null);
  // Other edits, and those queued by an earlier version, are sent without a look.
  calls = [];
  await run(writes.updateTask, { id: 't', patch: { title: 'x' }, notesFrom: '' });
  await run(writes.updateTask, { id: 't', patch: { notes: 'y' } });
  assert.deepEqual(calls.map(call => call.request), ['PATCH /tasks/t', 'PATCH /tasks/t']);
  // Another account signed in after the look.
  notes = '남의 글';
  const before = calls.length, answer = reply;
  reply = (request, body, query) => { state.claimed = state.session = 'B'; return answer(request, body, query); };
  await assert.rejects(save('', '내 글'), MutationAbortedError);
  assert.deepEqual([notes, calls.length], ['남의 글', before + 1]);
  state.claimed = state.session = 'A';
});

/** The stored to-do `t`: the app's endpoint writes it whatever happened, the table only where the row still fits. */
function storedNote(notes: string | null) {
  const server = { notes, title: 't', at: 1, gone: false, refuse: 0, before: (_request: string) => {} };
  const row = () => ({ id: 't', title: server.title, notes: server.notes, updated_at: '2026-12-25T00:00:00.' + String(server.at).padStart(6, '0') + '+00:00' });
  const write = (change: Partial<Task>) => { Object.assign(server, change); server.at++; };
  reply = (request, body, query) => {
    server.before(request);
    if (request === 'PATCH /rest/v1/tasks') {
      if (server.refuse) return Response.json({ code: '42501', message: '' }, { status: server.refuse });
      if (server.gone || query.get('id') !== 'eq.t' || query.get('updated_at') !== 'eq.' + row().updated_at) return Response.json([]);
      write(body);
      return Response.json([row()]);
    }
    if (server.gone) return failure(404, 'NOT_FOUND');
    if (request === 'PATCH /tasks/t') write(body);
    return Response.json(row());
  };
  return { server, write };
}
const saveNotes = (notesFrom: string, notes: string, more: object = {}) =>
  run(writes.updateTask, { id: 't', patch: { ...more, notes }, notesFrom });
const rejected = () => client.getQueryData<RejectedLine[]>(keys.rejectedQuickAdds);

test('a note another device writes between the look and the save is kept too', async () => {
  const { server, write } = storedNote('약속');
  const others = ['약속\n우산', '약속\n우산\n지갑'];
  server.before = request => { if (request.startsWith('PATCH') && others.length) write({ notes: others.shift()! }); };
  client.setQueryData(keys.tasks, [row('t', { notes: '약속' })]);
  const saved = await saveNotes('약속', '약속 3시', { title: '새 이름' }) as Task;
  assert.deepEqual([server.notes, server.title], ['약속 3시\n우산\n지갑', '새 이름']);
  assert.deepEqual([saved.notes, open()[0].notes, open()[0].kind], [server.notes, server.notes, 'focus']);
  assert.equal(rejected(), undefined);
  // Its answer lost, the same save is sent again and finds itself there.
  const at = server.at;
  await saveNotes('약속', '약속 3시');
  assert.equal(server.at, at);
});

test('a server that refuses the table still gets the merged note its old way, but never after a changed row', async () => {
  for (const status of [400, 403]) {
    const { server } = storedNote('약속 강남');
    server.refuse = status;
    await saveNotes('약속', '약속 3시');
    assert.equal(server.notes, '약속 3시\n약속 강남');
  }
  const { server, write } = storedNote('약속');
  const answer = reply;
  // Some servers answer 404 where no row fits.
  reply = async (request, body, query) => {
    const response = await answer(request, body, query);
    return request.includes('/rest/') && !(await response.clone().json()).length ? Response.json([], { status: 404 }) : response;
  };
  let once = true;
  calls = [];
  server.before = request => { if (once && request.includes('/rest/')) { once = false; write({ notes: '약속\n우산' }); } };
  await saveNotes('약속', '약속 3시');
  assert.equal(server.notes, '약속 3시\n우산');
  assert.ok(!calls.some(call => call.request === 'PATCH /tasks/t'));
  // One that never finds the row though nobody writes: saved the old way at once instead of asking for ever.
  for (const status of [200, 404]) {
    const { server: deaf } = storedNote('약속 강남');
    const heard = reply;
    reply = (request, body, query) => (request.includes('/rest/') ? Response.json([], { status }) : heard(request, body, query));
    calls = [];
    await saveNotes('약속', '약속 3시');
    assert.deepEqual([deaf.notes, calls.length], ['약속 3시\n약속 강남', 4]);
  }
});

test('a note save with an expired session waits, and is merged anew once it is renewed', async () => {
  const { server, write } = storedNote('약속');
  server.refuse = 401;
  await assert.rejects(saveNotes('약속', '약속 3시'), (error: unknown) => shouldRetryWrite(error) && (error as ApiFailure).status === 401);
  assert.deepEqual([server.notes, calls.some(call => call.request === 'PATCH /tasks/t')], ['약속', false]);
  write({ notes: '약속\n우산' });
  server.refuse = 0;
  await saveNotes('약속', '약속 3시');
  assert.equal(server.notes, '약속 3시\n우산');
});

test('the rest of an edit is saved although its note is refused', async () => {
  const full = '가'.repeat(6000), mine = '나'.repeat(6000);
  const { server } = storedNote(full);
  client.setQueryData(keys.tasks, [row('t', { notes: full })]);
  // While the rest can't be sent nothing is given up: the whole edit is tried again.
  const answer = reply;
  reply = (request, body, query) => (request === 'PATCH /tasks/t' ? failure(503, 'SERVER') : answer(request, body, query));
  await assert.rejects(saveNotes('', mine, { title: '새 이름', priority: 1 }), { status: 503 });
  assert.equal(rejected(), undefined);
  reply = answer;
  calls = [];
  await assert.rejects(saveNotes('', mine, { title: '새 이름', priority: 1 }), { status: 400 });
  assert.deepEqual([server.title, server.notes, rejected()?.map(line => line.notes)], ['새 이름', full, [mine]]);
  assert.deepEqual(calls.filter(call => call.request.startsWith('PATCH')).map(call => call.body), [{ title: '새 이름', priority: 1 }]);
  // A deleted to-do has nothing left to save.
  server.gone = true;
  calls = [];
  await assert.rejects(saveNotes('', '표', { title: 'x' }), { status: 404 });
  assert.ok(!calls.some(call => call.request.startsWith('PATCH')));
});

test('a note that no save can keep waits with the lines that could not be added', async () => {
  const { server } = storedNote('가'.repeat(6000));
  client.setQueryData(keys.tasks, [row('t', { title: '여행', notes: '가'.repeat(6000), project_id: 'p' })]);
  const mine = '나'.repeat(6000);
  await assert.rejects(saveNotes('', mine), { status: 400 });
  assert.equal(server.notes, '가'.repeat(6000));
  assert.deepEqual(rejected()?.map(({ id: _id, ...line }) => line), [{ text: '여행', plainText: true, notes: mine, projectId: 'p' }]);
  // Typed on: the newest text takes the place of the one before. Taking lines out leaves nothing to keep.
  server.gone = true;
  await assert.rejects(saveNotes(mine, mine + '\n끝'), { status: 404 });
  await assert.rejects(saveNotes('a\nb', 'a'), { status: 404 });
  assert.deepEqual(rejected()?.map(line => line.notes), [mine + '\n끝']);
  // The box was filled with the server's text meanwhile, so this is other writing.
  await assert.rejects(saveNotes('가', '가\n지도'), { status: 404 });
  assert.deepEqual(rejected()?.map(line => line.notes), [mine + '\n끝', '가\n지도']);
  // Deleted between the look and the save, with no copy of the to-do here.
  client.clear();
  Object.assign(server, { gone: false, notes: null, before: (request: string) => { if (request.startsWith('PATCH')) server.gone = true; } });
  await assert.rejects(saveNotes('', '표 예매\n숙소'), { status: 404 });
  assert.deepEqual(rejected()?.map(line => [line.text, line.notes]), [['표 예매', '표 예매\n숙소']]);
  // Nothing is set aside while the save still waits in the queue.
  client.clear();
  reply = () => failure(503, 'SERVER');
  await assert.rejects(saveNotes('', 'x'), { status: 503 });
  assert.equal(rejected(), undefined);
});

test('one kind refresh asks again for the shared lists only', async () => {
  const fetched: string[] = [];
  const cache = async (key: readonly string[]) => {
    await client.fetchQuery({ queryKey: key, queryFn: () => { fetched.push(key.join('/')); return []; } });
  };
  for (const key of [keys.tasks, keys.completedTasks, keys.tags, keys.taskTags]) await cache(key);
  for (let parent = 0; parent < 12; parent += 1) await cache(keys.completedSubtasks('p' + parent));
  fetched.length = 0;
  refreshKinds();
  state.toast.onAction();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fetched.sort(), ['tags', 'task-tags', 'tasks/completed', 'tasks/open']);
});

test('a session started on a task or habit deleted elsewhere is kept without its link', async () => {
  // Deleting the task later clears the link too, so the server holds the same record either way.
  const session = { id: 's', started_at: '2026-12-23T01:00:00Z', planned_seconds: 1500 };
  let gone = 'INVALID_REFERENCE';
  reply = (request, body) => (request === 'POST /focus-sessions' && (body.task_id || body.habit_id) ? failure(400, gone)
    : Response.json({ ...session, ...body }));
  for (const link of [{ task_id: 't' }, { habit_id: 'h' }]) {
    calls = [];
    const saved = await run(writes.startFocus, { ...session, ...link }) as { id: string };
    assert.equal(saved.id, 's');
    assert.deepEqual(calls.map(call => [call.request, call.body.task_id ?? call.body.habit_id ?? null, call.body.started_at]),
      [['POST /focus-sessions', Object.values(link)[0], session.started_at], ['POST /focus-sessions', null, session.started_at]]);
  }
  // Any other refusal, or one without a link to blame, still fails.
  gone = 'INVALID_INPUT';
  await assert.rejects(run(writes.startFocus, { ...session, task_id: 't' }));
  reply = () => failure(400, 'INVALID_REFERENCE');
  calls = [];
  await assert.rejects(run(writes.startFocus, session));
  assert.equal(calls.length, 1);
});

test('a session begun offline while another device runs one is kept', async () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const mine = { id: 'mine', started_at: at(-30), planned_seconds: 1500, task_id: 't' };
  let other = { id: 'other', started_at: at(-5), planned_seconds: 1500, status: 'running', ended_at: null as string | null };
  let saved: Record<string, unknown>[] = [];
  let taskGone = false;
  let onList = () => {};
  reply = (request, body) => {
    if (request === 'GET /focus-sessions') { onList(); return Response.json({ items: [other, ...saved], nextOffset: null }); }
    if (request === 'POST /focus-sessions') return other.status === 'running' ? failure(409, 'CONFLICT') : Response.json({ ...body, status: 'running' });
    if (request === 'POST /focus-sessions/other/finish') { other = { ...other, ...body } as typeof other; return Response.json(other); }
    if (request.endsWith('/rest/v1/focus_sessions')) {
      const [item] = body as unknown as Record<string, unknown>[];
      if (taskGone && item.task_id) return Response.json({ code: '23503' }, { status: 409 });
      if (saved.some(old => old.id === item.id)) return Response.json({ code: '23505' }, { status: 409 });
      saved.push(item);
      return new Response(null, { status: 201 });
    }
    const found = saved.find(item => request === `POST /focus-sessions/${item.id}/finish`);
    return found ? Response.json(found) : failure(404, 'NOT_FOUND');
  };
  const session = (id: string) => client.getQueryData<{ id: string; status: string }[]>(keys.focus)!.find(item => item.id === id);

  // Over before the connection came back: the end waits in the queue behind the start.
  for (taskGone of [false, true]) {
    saved = [];
    client.setQueryData(keys.focus, []);
    const starting = run(writes.startFocus, { ...mine });
    const finishing = run(writes.finishFocus, { id: 'mine', status: 'completed', ended_at: at(-5) });
    await Promise.all([starting, finishing]);
    assert.deepEqual(saved.map(item => [item.id, item.user_id, item.status, item.started_at, item.task_id]), [['mine', 'A', 'completed', mine.started_at, taskGone ? null : 't']]);
    assert.equal(session('mine')!.status, 'completed');
    assert.equal(other.status, 'running');
  }
  taskGone = false;

  // Still going when it comes back: it ends there with its minutes. The list shows it over before its pauses are forgotten.
  const cut = async (during: () => void = () => {}) => {
    saved = [];
    client.setQueryData(keys.focus, []);
    Object.assign(state, { end: at(-1), closed: null, told: null, look: () => client.getQueryData<{ status: string }[]>(keys.focus)?.[0]?.status });
    onList = during;
    await run(writes.startFocus, { ...mine });
    onList = () => {};
    assert.deepEqual([saved.length, saved[0].ended_at, state.closed, state.told], [1, state.end, 'mine', 'mine']);
  };
  state.saves = 0;
  await cut();
  assert.deepEqual([session('mine')!.status, state.atClose], ['completed', 'completed']);
  assert.equal(state.savedCut, 1, 'the end is on disk before the pauses are forgotten');
  // A refresh in between leaves out what the server does not have yet.
  await cut(() => client.setQueryData(keys.focus, []));

  // The save fails on the network and the other one ends before the next try: the same end is saved, and nothing starts again.
  for (const between of [() => {}, () => client.setQueryData(keys.focus, [])]) {
    saved = [];
    client.setQueryData(keys.focus, []);
    const first = at(-1), vars = { ...mine }, answer = reply;
    Object.assign(state, { end: first, closed: null, told: null });
    reply = (request, body) => (request.endsWith('/rest/v1/focus_sessions') ? Promise.reject(new TypeError('Network request failed')) : answer(request, body));
    await assert.rejects(run(writes.startFocus, vars));
    assert.equal(state.told, null);
    between();
    reply = answer;
    Object.assign(state, { end: at(0), closed: null });
    other = { ...other, status: 'completed' };
    // The queue is read back from storage after a restart.
    await run(writes.startFocus, JSON.parse(JSON.stringify(vars)));
    assert.deepEqual([saved.map(item => [item.status, item.ended_at]), state.closed, state.told], [[['completed', first]], 'mine', 'mine']);
    other = { ...other, status: 'running' };
  }
  // The alerts of a session begun since stay.
  saved = [];
  state.closed = null;
  client.setQueryData(keys.focus, [{ ...mine, id: 'next', status: 'running' }]);
  await run(writes.startFocus, { ...mine, cut_at: at(-1) });
  assert.deepEqual([saved.length, state.closed], [1, 'mine but its alerts']);

  // Ended by the owner while the answers were on their way: that end counts.
  saved = [];
  client.setQueryData(keys.focus, []);
  Object.assign(state, { end: at(-1), closed: null });
  onList = () => client.setQueryData(keys.focus, [{ ...mine, status: 'cancelled', ended_at: at(-10) }]);
  await run(writes.startFocus, { ...mine });
  onList = () => {};
  assert.deepEqual([saved[0].status, state.closed], ['cancelled', null]);

  // Hardly begun, there is nothing to keep, and the tap is told that another one runs.
  saved = [];
  Object.assign(state, { end: null, closed: null });
  await assert.rejects(run(writes.startFocus, { ...mine, started_at: at(0) }), ApiFailure);
  assert.deepEqual([saved, state.closed], [[], null]);

  // The other one's time is up by what is known here, but its device may have paused it or added time.
  other = { ...other, started_at: at(-90) };
  await cut();
  assert.equal(other.status, 'running');
  // What is known of it may be old: paused there since, or given more time.
  for (const mod of [{ pausedAt: Date.now() - 85 * 60_000 }, { extraSeconds: 0 }, { pausedMs: 60_000 }]) {
    state.mod = { id: 'other', pausedAt: null, pausedMs: 0, extraSeconds: 0, ...mod };
    await cut();
    assert.equal(other.status, 'running');
  }
  state.mod = undefined;

  // Signed in to another account meanwhile: nothing of it is touched.
  other = { ...other, started_at: at(-300) };
  saved = [];
  calls = [];
  onList = () => { state.claimed = state.session = 'B'; };
  await assert.rejects(run(writes.startFocus, { ...mine }), MutationAbortedError);
  onList = () => {};
  state.claimed = state.session = 'A';
  assert.deepEqual([other.status, saved, calls.filter(call => call.who === 'B')], ['running', [], []]);

  // It ran out hours ago without its device: it is closed at its own end, and this one goes on.
  await run(writes.startFocus, { ...mine });
  assert.deepEqual([other.status, Date.parse(other.ended_at!) - Date.parse(other.started_at), saved], ['completed', 1_500_000, []]);
  assert.equal(session('mine')!.status, 'running');
  Object.assign(state, { end: undefined, closed: undefined, told: undefined, look: undefined });
});

test('a refused copy keeps the original it was to replace', async () => {
  // 분리 and 묶기 make a copy and delete the original. Its new parent or list may be gone by the time the copy is sent.
  for (const refused of ['copy', 'copy-child']) {
    const rows = [row('old'), row('old-child', { parent_task_id: 'old' }), row('other')];
    client.setQueryData(keys.tasks, rows);
    calls = [];
    reply = (request, body) => (request.startsWith('DELETE') ? new Response(null, { status: 204 })
      : body.id === refused ? failure(400, 'INVALID_REFERENCE') : Response.json(row(String(body.id))));
    const make = (id: string, extra = {}) => run(writes.createTask, { id, input: { title: id }, copyOf: 'old', ...extra }).catch(() => 'refused');
    const copies = [make('copy'), make('copy-child')];
    const dropped = run(writes.deleteTask, 'old');
    const other = run(writes.deleteTask, 'other');
    assert.equal((await Promise.all(copies)).filter(result => result === 'refused').length, 1);
    await other;
    assert.deepEqual(calls.filter(call => call.request.startsWith('DELETE')).map(call => call.request), ['DELETE /tasks/other'], refused);
    // Whoever waits for the queue is not left waiting for the delete that was dropped.
    await dropped;
    assert.ok(!client.getMutationCache().getAll().some(item => item.state.variables === 'old'));
    client.getMutationCache().clear();
  }
});

/** The to-dos of the account, each on its own: made, read, saved with and without the condition, and deleted. */
function storedTasks(...rows: Task[]) {
  const all = new Map(rows.map(item => [item.id, { ...item, updated_at: '0' }]));
  let time = 0;
  const put = (id: string, change: object) => {
    const next = { ...all.get(id)!, ...change, id, updated_at: String(++time) };
    all.set(id, next);
    return next;
  };
  reply = (request, body, query) => {
    const [method, path] = request.split(' '), id = path.split('/')[2];
    if (path === '/rest/v1/tasks') {
      const found = all.get(query.get('id')!.slice(3));
      return Response.json(found && query.get('updated_at') === 'eq.' + found.updated_at ? [put(found.id, body)] : []);
    }
    if (path === '/rest/v1/tasks_with_kind') {
      const parents = query.get('parent_task_id')!.slice(4, -1).split(',');
      return Response.json([...all.values()].filter(item => parents.includes(item.parent_task_id!)));
    }
    if (method === 'POST') return all.has(String(body.id)) ? failure(409, 'CONFLICT') : Response.json(put(String(body.id), body));
    if (method === 'DELETE') {
      // Parents stand before what is beneath them.
      for (const item of [...all.values()]) if (item.id === id || item.parent_task_id && !all.has(item.parent_task_id)) all.delete(item.id);
      return new Response(null, { status: 204 });
    }
    if (!all.has(id)) return failure(404, 'NOT_FOUND');
    return Response.json(method === 'PATCH' ? put(id, body) : all.get(id));
  };
  client.setQueryData(keys.tasks, rows);
  return { all, put };
}
const copy = (id: string, of: string, notes: string | null, more: object = {}) =>
  run(writes.createTask, { id, input: { title: of, notes }, copyOf: 'old', notesOf: of, ...more });
const alone = () => row('old', { notes: '우유' });
const family = () => [alone(), row('old-child', { parent_task_id: 'old', notes: '빵' })];

test('분리 and 묶기 take the note another device wrote, before the copy and until the delete', async () => {
  const { all, put } = storedTasks(...family());
  // Not on this phone's list yet, and one written here that still waits in the queue before the copy.
  put('old', { notes: '우유\n달걀' });
  put('old-child', { notes: '빵\n잼' });
  await Promise.all([saveOther('old', '우유', '우유 2개'), copy('new', 'old', '우유 2개'),
    copy('new-child', 'old-child', '빵', { input: { title: 'c', notes: '빵', parent_task_id: 'new' } })]);
  assert.deepEqual([all.get('new')!.notes, all.get('new-child')!.notes], ['우유 2개\n달걀', '빵\n잼']);
  // Written on both sides while the toast stands.
  put('old', { notes: '우유 2개\n달걀\n소금' });
  put('new', { notes: '우유 2개\n달걀\n후추' });
  put('old-child', { notes: '빵\n잼\n버터' });
  await run(writes.deleteTask, 'old');
  assert.deepEqual([...all.keys()], ['new', 'new-child']);
  assert.deepEqual(all.get('new')!.notes!.split('\n').sort(), ['우유 2개', '달걀', '소금', '후추'].sort());
  assert.equal(all.get('new-child')!.notes, '빵\n잼\n버터');
  assert.deepEqual([client.getQueryData(keys.copiedNotes), rejected()], [[], undefined]);
});
const saveOther = (id: string, notesFrom: string, notes: string) => run(writes.updateTask, { id, patch: { notes }, notesFrom });

test('a copy waits for its original\'s note, and only a deleted original leaves it the text from here', async () => {
  const { all, put } = storedTasks(alone());
  const answer = reply, vars = { id: 'new', input: { title: 'old', notes: '우유' }, copyOf: 'old', notesOf: 'old' };
  put('old', { notes: '우유\n달걀' });
  reply = () => { throw new TypeError('Network request failed'); };
  await assert.rejects(run(writes.createTask, vars), shouldRetryWrite);
  assert.deepEqual([[...all.keys()], calls.map(call => call.request)], [['old'], ['GET /tasks/old', 'GET /rest/v1/tasks_with_kind']]);
  // Made, but its answer was lost. What came later is not in the copy, so the delete still has to bring it.
  reply = async (request, body, query) => {
    const response = await answer(request, body, query);
    if (request === 'POST /tasks') throw new TypeError('Network request failed');
    return response;
  };
  await assert.rejects(run(writes.createTask, vars), shouldRetryWrite);
  put('old', { notes: '우유\n달걀\n소금' });
  reply = answer;
  await run(writes.createTask, JSON.parse(JSON.stringify(vars)));
  assert.equal(all.get('new')!.notes, '우유\n달걀');
  await run(writes.deleteTask, 'old');
  assert.equal(all.get('new')!.notes, '우유\n달걀\n소금');
  // Deleted on the other device before the copy went out.
  await copy('late', 'old', '우유');
  assert.equal(all.get('late')!.notes, '우유');
  // As the version before queued it: made with its own text, without a look, and its original is deleted at once.
  put('old', { notes: 'x' });
  calls = [];
  await run(writes.createTask, { id: 'queued', input: { title: 'old', notes: '우유' }, copyOf: 'old' });
  await run(writes.deleteTask, 'old');
  assert.deepEqual(calls.map(call => call.request), ['POST /tasks', 'DELETE /tasks/old']);
});

test('an original goes only after its new writing is safe, and a copy taken back leaves nothing behind', async () => {
  const { all, put } = storedTasks(alone());
  await copy('new', 'old', '우유');
  put('old', { notes: '우유\n달걀' });
  const answer = reply;
  reply = (request, body, query) => (request.startsWith('PATCH') ? failure(503, 'SERVER') : answer(request, body, query));
  await assert.rejects(run(writes.deleteTask, 'old'), { status: 503 });
  assert.ok(all.has('old'));
  assert.ok(!calls.some(call => call.request.startsWith('DELETE')));
  // The copy was deleted elsewhere: the writing is set aside, and the delete goes on.
  reply = answer;
  storedTasks(alone());
  client.removeQueries({ queryKey: keys.copiedNotes });
  await copy('new', 'old', '우유');
  const gone = reply;
  reply = (request, body, query) => (request === 'GET /tasks/old' ? Response.json(row('old', { notes: '우유\n달걀' }))
    : request === 'GET /tasks/new' ? failure(404, 'NOT_FOUND') : gone(request, body, query));
  await run(writes.deleteTask, 'old');
  assert.deepEqual([calls.at(-1)!.request, rejected()?.map(line => line.notes)], ['DELETE /tasks/old', ['우유\n달걀']]);

  // 실행 취소 deletes the copy, or the parent made for it. The original, edited and deleted much later, is an ordinary one.
  for (const taken of ['new', 'group']) {
    client.clear();
    const { put: edit } = storedTasks(alone(), row('group'));
    await copy('new', 'old', '우유', { input: { title: 'old', notes: '우유', parent_task_id: 'group' } });
    assert.equal(client.getQueryData<unknown[]>(keys.copiedNotes)?.length, 1);
    await run(writes.deleteTask, taken);
    edit('old', { notes: '다른 글' });
    calls = [];
    await run(writes.deleteTask, 'old');
    assert.deepEqual([calls.map(call => call.request), rejected()], [['DELETE /tasks/old'], undefined], taken);
  }
});

test('text set aside for a copy that is gone is on the disk before the original is deleted', async () => {
  const { all, put } = storedTasks(alone());
  await copy('new', 'old', '우유');
  put('old', { notes: '우유\n달걀' });
  all.delete('new');
  const answer = reply, saves = state.saves;
  let savedAtDelete: unknown;
  reply = (request, body, query) => {
    if (request.startsWith('DELETE')) savedAtDelete = [state.saves - saves, rejected()?.map(line => line.notes)];
    return answer(request, body, query);
  };
  await run(writes.deleteTask, 'old');
  assert.deepEqual(savedAtDelete, [1, ['우유\n달걀']]);
});

test('a copy made after another of the same 분리 was refused has nothing more to do with the kept original', async () => {
  const { all, put } = storedTasks(...family());
  const answer = reply;
  reply = (request, body, query) => (body.id === 'new' ? failure(400, 'INVALID_REFERENCE') : answer(request, body, query));
  const first = copy('new', 'old', '우유').catch(() => 'refused'), second = copy('new-child', 'old-child', '빵\n잼');
  put('old-child', { notes: '빵\n잼' });
  assert.equal(await first, 'refused');
  await second;
  assert.equal(all.get('new-child')!.notes, '빵\n잼');
  // A line taken out of the original, which is deleted much later.
  put('old-child', { notes: '빵' });
  await run(writes.deleteTask, 'old');
  assert.deepEqual([[...all.keys()], all.get('new-child')!.notes], [['new-child'], '빵\n잼']);
});

test('a copy made in a run that could not save its look still gets what was written before the next one', async () => {
  const { all, put } = storedTasks(alone());
  const vars = { id: 'new', input: { title: 'old', notes: '우유' }, copyOf: 'old', notesOf: 'old' };
  await run(writes.createTask, structuredClone(vars));
  // Killed with nothing on the disk but the queued copy. Meanwhile the other device wrote in the original.
  client.clear();
  put('old', { notes: '우유\n달걀' });
  client.setQueryData(keys.tasks, [row('old', { notes: '우유' })]);
  await run(writes.createTask, structuredClone(vars));
  assert.equal(all.get('new')!.notes, '우유');
  await run(writes.deleteTask, 'old');
  assert.deepEqual([all.has('old'), all.get('new')!.notes], [false, '우유\n달걀']);
});

test('an original changed on another device after 분리 stays, with all beneath it', async () => {
  const done = { completed_at: '2026-12-20T00:00:00Z' };
  const changes: [string, (all: Map<string, Task>, put: (id: string, change: object) => void) => void, boolean][] = [
    ['title', (_, put) => put('old', { title: '새 이름' }), true],
    ['due', (_, put) => put('old-child', { due_at: '2026-12-26T00:00:00Z' }), true],
    ['finished', (_, put) => put('old-child', done), true],
    ['reopened', (_, put) => put('old-done', { completed_at: null }), true],
    ['subtask', all => all.set('added', row('added', { parent_task_id: 'old-child' })), true],
    ['finished subtask', all => all.set('added', row('added', { parent_task_id: 'old-done', ...done })), true],
    ['only the place and the note', (_, put) => put('old', { position: 9, notes: '우유\n달걀' }), false],
    ['nothing', () => {}, false],
  ];
  // Before the copy went out, and until the original is deleted.
  for (const early of [true, false]) {
    for (const [name, change, stays] of changes) {
      // What was finished before the copy is known to stay out of it.
      if (early && name === 'finished subtask') continue;
      client.clear();
      const { all, put } = storedTasks(...family(), row('old-done', { parent_task_id: 'old', ...done }));
      client.setQueryData(keys.tasks, family());
      if (early) change(all, put);
      await copy('new', 'old', '우유');
      await copy('new-child', 'old-child', '빵', { input: { title: 'c', notes: '빵', parent_task_id: 'new' } });
      if (!early) change(all, put);
      const before = new Set(all.keys());
      calls = [];
      await run(writes.deleteTask, 'old');
      assert.deepEqual([all.has('old'), all.has('old-child'), all.has('new')], [stays, stays, true], name);
      if (stays) assert.deepEqual(new Set(all.keys()), before, name);
      assert.equal(client.getQueryData<unknown[]>(keys.copiedNotes)?.length, 0);
      // Deleting it after that is meant.
      await run(writes.deleteTask, 'old');
      assert.ok(!all.has('old'), name);
    }
  }
});

test('실행 취소 brings what was written on the copies back to their originals first', async () => {
  for (const taken of ['new', 'group']) {
    client.clear();
    const { all, put } = storedTasks(...family(), row('group'));
    await copy('new', 'old', '우유', { input: { title: 'old', notes: '우유', parent_task_id: 'group' } });
    await copy('new-child', 'old-child', '빵', { input: { title: 'c', notes: '빵', parent_task_id: 'new' } });
    put('old', { notes: '우유\n달걀' });
    await saveOther('new', '우유', '우유\n소금');
    await saveOther('new-child', '빵', '빵\n잼');
    // The server fails once in between: nothing is deleted before it is all safe.
    const answer = reply;
    let failing = 1;
    reply = (request, body, query) => {
      if (request.startsWith('DELETE')) assert.ok(failing <= 0 && all.get('old')!.notes!.includes('소금') && all.get('old-child')!.notes!.includes('잼'));
      return request.startsWith('PATCH') && failing-- > 0 ? failure(503, 'SERVER') : answer(request, body, query);
    };
    await run(writes.deleteTask, taken, { retry: true, retryDelay: 0 });
    assert.deepEqual([...all.keys()].filter(id => id.startsWith('new')), [], taken);
    assert.deepEqual(all.get('old')!.notes!.split('\n').sort(), ['우유', '달걀', '소금'].sort());
    assert.equal(all.get('old-child')!.notes, '빵\n잼');
  }
});

test('실행 취소 leaves no copy behind that would keep the original when it is deleted later', async () => {
  const { all } = storedTasks(...family());
  await copy('new', 'old', '우유');
  // This list was asked for before the second copy was sent.
  client.setQueryData(keys.tasks, [...family(), row('new')]);
  await copy('new-child', 'old-child', '빵', { input: { title: 'c', notes: '빵', parent_task_id: 'new' } });
  client.setQueryData(keys.tasks, [...family(), row('new')]);
  await run(writes.deleteTask, 'new');
  assert.deepEqual(client.getQueryData(keys.copiedNotes), []);
  await run(writes.deleteTask, 'old');
  assert.deepEqual([...all.keys()], []);
});

test('an original gives up its alerts and links only once it is deleted, and says so when it stays', async t => {
  const told: unknown[] = [];
  t.after(() => whenCopied({ refused() {}, kept() {}, replaced() {} }));
  whenCopied({
    refused: (id, copies, refusedCopy) => told.push(['refused', id, [...copies], refusedCopy]),
    kept: copies => told.push(['kept', [...copies]]),
    replaced: (gone, copies) => told.push(['replaced', [...gone], [...copies]]),
  });
  const pairs = [['old', 'new'], ['old-child', 'new-child']];
  const both = async () => { await copy('new', 'old', '우유'); await copy('new-child', 'old-child', '빵'); };
  storedTasks(...family());
  await both();
  assert.deepEqual(told, []);
  await run(writes.deleteTask, 'old');
  assert.deepEqual([told.splice(0), state.toast], [[['replaced', ['old', 'old-child'], pairs]], null]);
  // After a restart its delete is all there is: the list here no longer has the original.
  client.clear();
  storedTasks(...family());
  await both();
  client.setQueryData(keys.tasks, []);
  await run(writes.deleteTask, 'old');
  assert.deepEqual(told.splice(0), [['replaced', ['old', 'old-child'], pairs]]);

  client.clear();
  const { put } = storedTasks(...family());
  await both();
  put('old', { title: '새 이름' });
  await run(writes.deleteTask, 'old');
  assert.deepEqual([told.splice(0), state.toast?.why], [[['kept', pairs]], 'background']);

  // Refused with one copy made and one still in the queue.
  client.clear();
  storedTasks(...family(), row('late', { parent_task_id: 'old' }));
  await copy('new', 'old', '우유');
  const answer = reply;
  reply = (request, body, query) => (body.id === 'new-child' ? failure(400, 'INVALID_REFERENCE') : answer(request, body, query));
  await Promise.allSettled([copy('new-child', 'old-child', '빵'), copy('new-late', 'late', null)]);
  assert.deepEqual(told, [['refused', 'old', [...pairs, ['late', 'new-late']], 'new-child']]);
  // An ordinary task has no copies to tell about.
  await run(writes.deleteTask, 'late');
  assert.equal(told.length, 1);
});

test('모두 오늘로 sent a day late leaves what was due on the day of the tap', async () => {
  const day = 86_400_000;
  const tapped = Date.now() - day;
  const due = (at: number) => ({ due_at: new Date(at).toISOString(), timezone: 'Asia/Seoul', all_day: true });
  const rows = [row('late', due(tapped - 2 * day)), row('that-day', due(tapped))];
  reply = (request) => (request === 'GET /rest/v1/tasks_with_kind' ? Response.json(rows) : Response.json(rows[0]));
  await run(writes.rescheduleOverdue, { at: tapped });
  assert.deepEqual(calls.map(call => call.request), ['GET /rest/v1/tasks_with_kind', 'PATCH /tasks/late']);
});

test('taking back 다시 열기 keeps the time a task was done', async () => {
  const { completionVars } = await import('./tasks.ts');
  const doneAt = '2026-12-01T03:00:00Z';
  assert.equal(completionVars(row('t', { completed_at: doneAt })).completed_at, doneAt);
  assert.equal(completionVars(row('t'), doneAt).completed_at, doneAt);
  assert.ok(Date.now() - Date.parse(completionVars(row('t')).completed_at!) < 5000);
});
