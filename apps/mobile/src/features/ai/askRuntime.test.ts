import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

async function withRuntime(run: (runtime: typeof import('./askRuntime.ts')) => Promise<void>) {
  const stubs = new Map([
    ['expo-router', 'export const router = {};'],
    ['@/data/client', 'export const claimedAccountId = () => globalThis.askOwner ?? "me";'],
    ['@/lib/localStore', 'export function registerAccountStoreReset() {}'],
    ['@/lib/toast', 'export function showToast() { throw new Error("unexpected toast"); }'],
    ['./errors', 'export const AI_ERROR_TEXT = {}; export class AiError extends Error {}'],
    ['./routes', 'export const AI_ROUTES = {};'],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const stub = stubs.get(specifier);
    return stub ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) } : next(specifier, context);
  } });
  try {
    await run(await import('./askRuntime.ts'));
  } finally { hooks.deregister(); }
}

test('program turns never hit chat persistence or retry history and clear on account reset', () => withRuntime(async runtime => {
  let persisted = false;
  const roomId = 'private';
  await runtime.runAskInBackground({
    roomId, privateTurn: true, text: 'synthetic request', previewOnly: false,
    execute: async () => ({ data: { reply: 'synthetic reply', actions: [{ kind: 'set_workout_program' }] } } as never),
    onFinish: () => { persisted = true; },
  });
  const state = runtime.getAskRoomRuntime(roomId);
  assert.equal(persisted, false);
  assert.equal(state.privateTurn?.reply, 'synthetic reply');
  assert.equal(state.lastSubmit, null);
  assert.equal(state.drafts?.length, 1);
  runtime.resetAllAskRuntimes();
  assert.equal(runtime.getAskRoomRuntime(roomId).privateTurn, undefined);
  assert.equal(runtime.getAskRoomRuntime(roomId).drafts, null);
}));

test('leaving the assistant aborts each running room and ignores a late result', () => withRuntime(async runtime => {
    const scope = new AbortController();
    let stopped = 0;
    let applied = 0;
    const start = (roomId: string) => runtime.runAskInBackground({
      roomId, signal: scope.signal, text: 'A', previewOnly: true,
      execute: signal => new Promise(resolve => signal.addEventListener('abort', () => {
        stopped++;
        resolve({} as never);
      }, { once: true })),
      onFinish: () => { applied++; },
    });
    const runs = [start('a'), start('b')];
    assert.equal(runtime.getAskGlobalSummary().activeCount, 2);
    scope.abort();
    assert.deepEqual(await Promise.all(runs), [null, null]);
    assert.equal(stopped, 2);
    assert.equal(await start('c'), null);
    assert.equal(applied, 0);
    assert.equal(runtime.getAskGlobalSummary().activeCount, 0);
}));

test('an answer or a failure that lands while signing out is dropped before the rooms are reset', () => withRuntime(async runtime => {
  const account = globalThis as { askOwner?: string };
  for (const [name, end] of [
    ['answer', () => ({ data: { reply: 'synthetic reply', actions: [] } } as never)],
    ['failure', () => { throw new Error('offline'); }],
  ] as const) {
    let handled = 0;
    let land!: () => void;
    const run = runtime.runAskInBackground({
      roomId: 'late', text: 'A', previewOnly: false, onFinish: () => { handled++; }, onError: () => { handled++; },
      execute: () => new Promise<void>(resolve => { land = resolve; }).then(end),
    });
    account.askOwner = 'nobody';
    land();
    // Without the check this would also show a toast, which throws here.
    assert.equal(await run, null, name);
    delete account.askOwner;
    assert.equal(handled, 0, name);
    assert.deepEqual([runtime.getAskRoomRuntime('late').status, runtime.askRoomsKeepText()], ['idle', false], name);
  }
}));

test('a private answer and a failed request are known to be only in memory', () => withRuntime(async runtime => {
  runtime.resetAllAskRuntimes();
  assert.equal(runtime.askRoomsKeepText(), false);
  const turn = { text: 'synthetic request', previewOnly: false, onFinish: () => false as const };
  const answer = async () => ({ data: { reply: 'synthetic reply', actions: [] } } as never);
  await runtime.runAskInBackground({ ...turn, roomId: 'stored', execute: answer });
  assert.equal(runtime.askRoomsKeepText(), false);
  await runtime.runAskInBackground({ ...turn, roomId: 'private', privateTurn: true, execute: answer });
  assert.equal(runtime.askRoomsKeepText(), true);
  runtime.clearAskRoomRuntime('private');
  assert.equal(runtime.askRoomsKeepText(), false);
  const stay = runtime.registerAskScreenMount();
  await runtime.runAskInBackground({ ...turn, roomId: 'failed', execute: async () => { throw new Error('offline'); } });
  stay();
  assert.equal(runtime.askRoomsKeepText(), true);
  runtime.clearAskRoomError('failed');
  assert.equal(runtime.askRoomsKeepText(), false);
}));

test('a request in another assistant screen waits until its result is dealt with, a weekly review only while it is made', async () => {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const stub = specifier === '@/lib/localStore' ? 'export function registerAccountStoreReset() {}'
      : specifier === './errors' ? 'export class AiError extends Error {}' : undefined;
    return stub ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) } : next(specifier, context);
  } });
  try {
    const { channelWaits, REVIEW_CHANNEL } = await import('./useAiRequest.ts');
    const statuses = ['idle', 'loading', 'done', 'error'] as const;
    assert.deepEqual(statuses.map((status) => channelWaits('organize', status)), [false, true, true, true]);
    assert.deepEqual(statuses.map((status) => channelWaits(REVIEW_CHANNEL, status)), [false, true, false, false]);
  } finally { hooks.deregister(); }
});
