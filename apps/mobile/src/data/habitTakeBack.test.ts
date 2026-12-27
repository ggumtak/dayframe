import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, test } from 'node:test';

import { dehydrate, hydrate, onlineManager, QueryClient } from '@tanstack/react-query';

import type { HabitLog } from '../lib/shared.ts';
import type { SetHabitLogVars } from './habits.ts';
import { keys, writes } from './keys.ts';

// The registered handlers and the real queue. Only the account, the settings and the server are replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export let queryClient;
  export const setClient = client => { queryClient = client; };
  export const server = { row: null, sent: [], answer: async () => {} };
  export const api = {
    setHabitLog: async (habit, date, value) => { server.sent.push('PUT ' + value.count); await server.answer(); server.row = value; },
    deleteHabitLog: async () => { server.sent.push('DELETE'); await server.answer(); server.row = null; },
  };
  export class ApiFailure extends Error {}
  export const hold = async () => {}, settle = () => {}, showToast = () => {}, uuid = () => 'id', deviceTimeZone = () => 'Asia/Seoul';
  export const logicalToday = () => '2026-12-28', useLogicalTodayKey = logicalToday;
  export const getPersonalPrefs = () => ({ dayStartHour: 0 }), usePersonalPrefs = getPersonalPrefs;
  const none = () => {};
  export { none as cleanupDeletedHabit, none as getHabitMetaMap, none as relinkArchivedHabit, none as setHabitMeta, none as habitOrder,
    none as orderByIds, none as replaceHabit };
`);
const replaced = new Set(['@/lib/api', '@/lib/clock', '@/lib/dates', '@/lib/ids', '@/lib/toast', '@/features/settings/prefsStore',
  '@/features/habits/habitMeta', '@/features/habits/habitOrder', './client', './habitReplace']);
type Server = { row: { status: string; count: number } | null; sent: string[]; answer: () => Promise<void> };
const { setClient, server } = await import(mock) as { setClient: (client: QueryClient) => void; server: Server };

const makeClient = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, retry: 1, retryDelay: 1 } } });
let client = makeClient();
before(async () => {
  const src = new URL('../', import.meta.url).href;
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (replaced.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  try {
    setClient(client);
    await import('./habits.ts');
  } finally { hooks.deregister(); }
});

const date = '2026-12-28';
const later = () => new Promise(done => setTimeout(done, 15));
const logsKey = keys.habitLogs('h');
const log = (count: number) => ({ user_id: '', habit_id: 'h', log_date: date, status: 'completed', count, created_at: '' }) as HabitLog;
const shown = () => client.getQueryData<HabitLog[]>(logsKey)?.find(item => item.log_date === date)?.count ?? null;
/** Writes the day as useHabitActions does, `null` clears it. */
const write = async (count: number | null) => {
  const vars: SetHabitLogVars = { habitId: 'h', date, status: count === null ? null : 'completed', count: count ?? 0 };
  void client.getMutationCache().build<unknown, Error, SetHabitLogVars, unknown>(client, {
    mutationKey: writes.setHabitLog, ...client.getMutationDefaults(writes.setHabitLog),
  }).execute(vars).catch(() => {});
  await later();
};
const reconnect = async () => { onlineManager.setOnline(true); await client.resumePausedMutations(); await later(); };
/** The app is closed and opened: only what was on disk comes back. */
const restart = () => {
  const disk = JSON.parse(JSON.stringify(dehydrate(client, { shouldDehydrateMutation: m => m.state.status === 'pending' })));
  client.clear();
  hydrate(client, disk);
};

beforeEach(() => {
  client.clear();
  Object.assign(server, { row: { status: 'completed', count: 5 }, sent: [], answer: async () => {} });
  onlineManager.setOnline(false);
});
afterEach(() => { onlineManager.setOnline(true); client.clear(); });

test('a check and its undo made offline leave what another phone saved meanwhile', async () => {
  client.setQueryData(logsKey, []);
  await write(1);
  assert.equal(shown(), 1);
  await write(null);
  assert.equal(shown(), null);
  await reconnect();
  assert.deepEqual([server.sent, server.row?.count], [[], 5]);
  assert.equal(client.isMutating(), 0, 'nothing is left to be sent later');
});

test('a cleared day that was put back offline is not cleared on the server', async () => {
  client.setQueryData(logsKey, [log(2)]);
  await write(null);
  await write(2);
  await reconnect();
  assert.deepEqual(server.sent, []);
  assert.equal(shown(), 2);
});

test('what was not taken back is sent, whatever was undone before or after it', async () => {
  client.setQueryData(logsKey, []);
  for (const count of [1, null, 1]) await write(count);
  await reconnect();
  assert.deepEqual(server.sent, ['PUT 1']);

  onlineManager.setOnline(false);
  server.sent.length = 0;
  client.setQueryData(logsKey, []);
  for (const count of [1, 2, 1]) await write(count);
  await reconnect();
  assert.deepEqual(server.sent, ['PUT 1']);

  onlineManager.setOnline(false);
  server.sent.length = 0;
  client.setQueryData(logsKey, []);
  for (const count of [1, 2, 3]) await write(count);
  await reconnect();
  assert.deepEqual(server.sent, ['PUT 1', 'PUT 2', 'PUT 3']);
});

test('an undo of a check already on its way is sent, also after a failed answer', async () => {
  onlineManager.setOnline(true);
  client.setQueryData(logsKey, []);
  let fail!: () => void;
  server.answer = () => new Promise((_, reject) => { fail = () => { server.answer = async () => {}; reject(new Error('lost reply')); }; });
  await write(1);
  await write(null);
  fail();
  await later();
  assert.deepEqual([server.sent, server.row], [['PUT 1', 'PUT 1', 'DELETE'], null]);
});

test('after a restart a pair is still left out, but an undo of an older check is sent with it', async () => {
  client.setQueryData(logsKey, []);
  await write(1);
  await write(null);
  restart();
  await reconnect();
  assert.deepEqual(server.sent, []);

  onlineManager.setOnline(false);
  client.setQueryData(logsKey, []);
  await write(1);
  // The app may have closed while this one was being sent.
  restart();
  await write(null);
  restart();
  await reconnect();
  assert.deepEqual([server.sent, server.row], [['PUT 1', 'DELETE'], null]);
});

test('a write without a known day before it, such as one queued by an older version, is sent as before', async () => {
  await write(1);
  await write(null);
  await reconnect();
  assert.deepEqual(server.sent, ['PUT 1', 'DELETE']);
});
