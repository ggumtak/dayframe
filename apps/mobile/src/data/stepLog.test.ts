import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, test } from 'node:test';
import { dehydrate, hydrate, onlineManager, QueryClient } from '@tanstack/react-query';

import { writes } from './keys.ts';
import { restoreHistory, serializePersistedClient } from './persistTrim.ts';

const date = '2026-12-18';
const receipt = { created_at: '2026-12-18T00:00:00.123456Z', version: '123' };
const path = '/habits/habit/step-logs/' + date;
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {}, claimedAccountId = () => state.owner;
  export let queryClient;
  export const reset = client => {
    queryClient = client;
    Object.assign(state, { owner: 'owner', undo: null, notices: [], refreshes: 0 });
  };
  export const apiBase = 'https://example.invalid', env = { supabaseKey: 'anon' };
  export const accessToken = async owner => owner === state.owner ? 'token' : null;
  export const refreshedToken = async () => { state.refreshes++; return 'new'; };
  export const showToast = text => state.notices.push(text);
  export const showHabitUndoToast = (_, undo) => { state.undo = undo; };
`);
const { state, reset } = await import(mock);
let checkIn: typeof import('./stepLog.ts').checkInFromStep;
const insert = () => checkIn('owner', 'habit', date, 'done');
const calls: string[] = [];
const originalFetch = globalThis.fetch;
let client: QueryClient;

before(async () => {
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (ctx.parentURL?.endsWith('/data/stepLog.ts')) {
      if (s === '@/lib/api') return next('../lib/api.ts', ctx);
      if (s === '@/features/habitSteps/copy') return next('../features/habitSteps/copy.ts', ctx);
      if (s === './keys') return next('./keys.ts', ctx);
      if (s !== '@tanstack/react-query') return { shortCircuit: true, url: mock };
    }
    if (ctx.parentURL?.endsWith('/lib/api.ts')) {
      if (s === './auth' || s === './env') return { shortCircuit: true, url: mock };
      return next(s + '.ts', ctx);
    }
    return next(s, ctx);
  } });
  try { checkIn = (await import('./stepLog.ts')).checkInFromStep; }
  finally { hooks.deregister(); }
});

beforeEach(() => {
  client = new QueryClient();
  reset(client);
  calls.length = 0;
  state.reply = () => Response.json({ inserted: true, receipt });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(init?.method + ' ' + url.pathname + url.search);
    return state.reply();
  };
});
afterEach(() => {
  onlineManager.setOnline(true);
  globalThis.fetch = originalFetch;
  client.clear();
});

function snapshot() {
  const clientState = dehydrate(client, { shouldDehydrateMutation: m => m.state.status === 'pending' });
  const data = serializePersistedClient({ clientState, buster: 'v1', timestamp: Date.now() }, date);
  return restoreHistory(JSON.parse(data)).clientState;
}

test('offline tap and Undo persist nothing, a previous bundle resumes only the queued manual writes', async () => {
  assert.ok(!('stepLog' in writes));
  await insert();
  onlineManager.setOnline(false);
  const scope = { id: 'dayframe-writes' };
  const queue = (status: string) => {
    const write = client.getMutationCache().build(client, { mutationKey: writes.setHabitLog, scope });
    void write.execute({ habitId: 'another', date, status, count: 0 });
  };
  queue('frozen');
  await state.undo();
  await insert();
  queue('skipped');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['PUT ' + path]);
  assert.equal(state.notices.length, 1);
  const saved = snapshot();
  const manual = ['write', 'habit', 'log'];
  assert.deepEqual(saved.mutations.map(m => m.mutationKey), [manual, manual]);
  const older = new QueryClient();
  const sent: string[] = [];
  older.setMutationDefaults(manual, { scope, mutationFn: async v => { sent.push(v.status); } });
  hydrate(older, saved);
  onlineManager.setOnline(true);
  await older.resumePausedMutations();
  assert.deepEqual(sent, ['frozen', 'skipped']);
  assert.deepEqual(calls, ['PUT ' + path]);
  older.clear();
});

test('neither in-flight request enters the persisted cache and lost replies never retry', async () => {
  const persisted: unknown[] = [];
  const lost = () => {
    persisted.push(snapshot().mutations);
    throw Error('response lost');
  };
  state.reply = lost;
  await insert();
  assert.equal(state.undo, null);
  state.reply = () => Response.json({ inserted: true, receipt });
  await insert();
  state.reply = lost;
  await state.undo();
  await state.undo();
  assert.equal(state.notices.length, 1);
  assert.deepEqual(calls, ['PUT ' + path, 'PUT ' + path, 'DELETE ' + path + '?' + new URLSearchParams(receipt)]);
  assert.deepEqual(persisted, [[], []]);
  assert.deepEqual(client.getMutationCache().getAll(), []);
});

test('reject old server, duplicate and invalid receipts, never retry 401 or delete a changed row', async () => {
  const replies = [() => new Response('', { status: 401 }), () => new Response('', { status: 404 }),
    () => Response.json({ status: 'completed', count: 1 }), () => Response.json({ inserted: false, receipt }),
    () => Response.json({ inserted: true, receipt: { ...receipt, version: 'bad' } }),
    () => Response.json({ inserted: true, receipt: { ...receipt, created_at: '1' } })];
  for (const reply of replies) {
    state.reply = reply;
    await insert();
    assert.equal(state.undo, null);
  }
  state.reply = () => Response.json({ inserted: true, receipt });
  await insert();
  state.reply = () => Response.json({ deleted: false });
  await state.undo();
  assert.equal(state.notices.length, 1);
  state.reply = () => Response.json({ inserted: true, receipt });
  await insert();
  state.reply = replies[0];
  await state.undo();
  assert.equal(state.notices.length, 2);
  assert.equal(state.refreshes, 0);
  const guarded = 'DELETE ' + path + '?' + new URLSearchParams(receipt);
  assert.deepEqual(calls, [...Array(replies.length + 1).fill('PUT ' + path), guarded, 'PUT ' + path, guarded]);
});

test('says whether the server confirmed the day, so a refused last step can offer the check', async () => {
  assert.equal(await insert(), true);
  for (const reply of [() => Response.json({ inserted: false, receipt: null }), () => new Response('', { status: 400 }), () => { throw Error('response lost'); }, () => Response.json({ status: 'completed' })]) {
    state.reply = reply;
    assert.equal(await insert(), false);
  }
  onlineManager.setOnline(false);
  assert.equal(await insert(), false);
});

test('switching owner before Undo sends nothing', async () => {
  await insert();
  state.owner = 'someone else';
  await state.undo();
  assert.deepEqual(calls, ['PUT ' + path]);
  assert.deepEqual(state.notices, []);
});
