import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { type Entry, routinesKey, workoutBackupKey } from '../../../../../packages/shared/workout.ts';
import { parityBackend } from '../../../../../tests/parityBackend.ts';

// The real record storage and requests over an in-memory disk, against the stand-in for the server. Invented routines only.
const src = new URL('../../', import.meta.url).href;
const mocks = new Map([
  ['@react-native-async-storage/async-storage', `const d = new Map(); export default { getAllKeys: async () => [...d.keys()],
    multiGet: async keys => keys.map(k => [k, d.get(k) ?? null]), multiSet: async rows => { for (const [k, v] of rows) d.set(k, v); },
    multiRemove: async keys => { for (const k of keys) d.delete(k); }, getItem: async k => d.get(k) ?? null,
    setItem: async (k, v) => { d.set(k, v); }, removeItem: async k => { d.delete(k); } };`],
  ['@/data/client', 'export const account = { id: "" }; export const claimedAccountId = () => account.id;'],
  ['@/lib/auth', `import { account } from '@/data/client'; const s = async () => ({ data: { session: { access_token: 'session', user: { id: account.id } } } });
    export const auth = { getSession: s, refreshSession: s };`],
  ['@/lib/env', 'export const env = { supabaseUrl: "https://project.supabase.invalid", supabaseKey: "k" };'],
]);
const hooks = registerHooks({ resolve(specifier, context, next) {
  const mock = mocks.get(specifier);
  if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
  if (specifier.startsWith('@/')) return next(src + specifier.slice(2) + '.ts', context);
  if (/^\.\.?\//.test(specifier) && !specifier.endsWith('.ts') && context.parentURL?.startsWith('file:')) {
    const file = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(fileURLToPath(file))) return next(file.href, context);
  }
  return next(specifier, context);
} });
const { restoreRoutines } = await import('./recordRuntime.ts');
const { previousRoutines } = await import('./routineEditing.ts');
const { refreshAccount } = await import('../sync/assistantSave.ts');
const storage = await import('../sync/storage.ts');
const { account } = await import('@/data/client' as string);
const realFetch = globalThis.fetch;
after(() => { hooks.deregister(); globalThis.fetch = realFetch; });

const plan = (id: string, name: string): Entry => ({ id, name, start: 0, end: 0, blocks: [[['별 접기', [['10', '8', 60, false]]]]] });
const old = [plan('a', '밀기'), plan('b', '당기기')], replaced = [plan('a', '비서가 바꾼 이름')];
const rpc = '/rest/v1/rpc/dayframe_save_workout_routines';
let server: Awaited<ReturnType<typeof parityBackend>>;
const names = () => server.records.get(routinesKey)!.payload.rows.filter((row: { deleted?: boolean }) => !row.deleted).map((row: Entry) => row.name);
const saves = () => server.calls.filter(call => call.path === rpc).length;
const elsewhere = () => {
  const row = server.records.get(routinesKey)!;
  server.records.set(routinesKey, { revision: row.revision + 1, payload: { ...row.payload, rows: [...row.payload.rows, plan('z', '다른 기기')] } });
};
const offered = () => previousRoutines(storage.workoutSnapshot(server.owner)?.get(routinesKey), storage.recoveryRow(server.owner, workoutBackupKey));

beforeEach(async () => {
  server = await parityBackend();
  globalThis.fetch = server.fetch;
  server.records.set(routinesKey, { revision: 1, payload: { version: 1, rows: old } });
  account.id = server.owner;
  // What a connected assistant's save leaves behind: the new page and one previous copy.
  await server.fetch('https://project.supabase.invalid' + rpc, { method: 'POST', headers: { Authorization: 'Bearer session' },
    body: JSON.stringify({ expected: 1, page: { version: 1, rows: [...replaced, { id: 'b', deleted: true }] } }) });
  server.calls.length = 0;
  await storage.bindRecords(server.owner, null);
  await storage.accessWorkouts(server.owner);
  await refreshAccount(server.owner);
});

test('the previous routines come back, and the replaced ones become the previous version', async () => {
  const previous = offered()!;
  assert.equal(await restoreRoutines(server.owner, previous), 'saved');
  assert.deepEqual(names(), ['밀기', '당기기']);
  assert.deepEqual(server.records.get(workoutBackupKey)!.payload.previous.rows[0], replaced[0]);
  assert.ok(offered());
  // The same card again is out of date, and sends nothing.
  assert.equal(await restoreRoutines(server.owner, previous), 'stale');
  assert.equal(saves(), 1);
});

test('a lost reply is settled by the stored page', async () => {
  const previous = offered()!;
  server.hooks.lose = call => call.path === rpc;
  assert.equal(await restoreRoutines(server.owner, previous), 'saved');
  assert.deepEqual(names(), ['밀기', '당기기']);
});

test('a restore that was saved and then changed elsewhere is never called unsaved', async () => {
  const previous = offered()!;
  server.hooks.lose = call => { if (call.path !== rpc) return false; elsewhere(); return true; };
  assert.equal(await restoreRoutines(server.owner, previous), 'unknown');
  assert.deepEqual(names(), ['밀기', '당기기', '다른 기기']);
});

test('without an answer nothing is claimed, because the save may still arrive', async () => {
  const previous = offered()!, reached = server.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith(rpc)) throw new TypeError('timeout');
    return reached(input, init);
  };
  assert.equal(await restoreRoutines(server.owner, previous), 'unknown');
  assert.deepEqual(names(), ['비서가 바꾼 이름']);
});

test('a newer version from another device is kept, and the answer says so', async () => {
  const previous = offered()!;
  elsewhere();
  assert.equal(await restoreRoutines(server.owner, previous), 'stale');
  assert.deepEqual(names(), ['비서가 바꾼 이름', '다른 기기']);
  assert.equal(server.records.get(workoutBackupKey)!.revision, 1);
});
