import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

async function withRuntime(run: (runtime: typeof import('./askRuntime.ts')) => Promise<void>) {
  const stubs = new Map([
    ['expo-router', 'export const router = {};'],
    ['@/data/client', 'export const claimedAccountId = () => globalThis.askOwner ?? "me";'],
    ['@/lib/localStore', 'export function registerAccountStoreReset() {} export function createLocalStore({ initial }) { let now = initial; return { get: () => now, set: next => { now = typeof next === "function" ? next(now) : next; } }; }'],
    ['@/features/sync/records', 'export const askChatKey = "chat";'],
    ['@/lib/ids', 'let id = 0; export const uuid = () => "id-" + ++id;'],
    ['@/lib/toast', 'export function showToast() { throw new Error("unexpected toast"); }'],
    ['./errors', 'export const AI_ERROR_TEXT = {}; export class AiError extends Error {}'],
    ['./routes', 'export const AI_ROUTES = {};'],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const stub = stubs.get(specifier);
    return stub ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) } : next(/^\.\/ask\w+$/.test(specifier) ? specifier + '.ts' : specifier, context);
  } });
  try {
    const runtime = await import('./askRuntime.ts');
    runtime.resetAllAskRuntimes();
    await run(runtime);
  } finally { hooks.deregister(); }
}

type Request = import('./askRuntime.ts').AskRequest;
const ask = (text: string, choice: Partial<Request> = {}): Request => ({ text, previewOnly: false, shareWriting: false, ...choice });

test('program turns never hit chat persistence or retry history and clear on account reset', () => withRuntime(async runtime => {
  let persisted = false;
  const roomId = 'private';
  await runtime.runAskInBackground({
    roomId, privateTurn: true, request: ask('synthetic request'),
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
      roomId, signal: scope.signal, request: ask(roomId, { previewOnly: true }),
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
    // Even the one that never got to run is still there for its room.
    assert.deepEqual(['a', 'b', 'c'].map(id => runtime.boxUnanswered(id)?.text), ['a', 'b', 'c']);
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
      roomId: 'late', request: ask('A'), onFinish: () => { handled++; },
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
  const turn = { request: ask('synthetic request'), onFinish: () => false as const };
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
  // In the box now, but 다시 시도 still has it.
  runtime.dropUnanswered('failed', runtime.boxUnanswered('failed')!);
  assert.equal(runtime.askRoomsKeepText(), true);
  runtime.clearAskRoomError('failed');
  assert.equal(runtime.askRoomsKeepText(), false);
}));

test('a request belongs to its room until it is answered, however it ends', () => withRuntime(async runtime => {
  const stay = runtime.registerAskScreenMount();
  const never = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('late')), { once: true }));
  const start = (request: ReturnType<typeof ask>, execute: (signal: AbortSignal) => Promise<never>, privateTurn = false) => {
    runtime.dropUnanswered('room', request);
    return runtime.runAskInBackground({ roomId: 'room', request, privateTurn, execute, onFinish: () => false });
  };
  const answer = async () => ({ data: { reply: 'synthetic reply', actions: [] } } as never);
  const offline = async () => { throw new Error('offline'); };
  try {
    for (const choice of [{}, { shareWriting: true }, { attachment: '운동 프로그램' }] as Parameters<typeof ask>[1][]) {
      const privateTurn = !!choice?.attachment;
      const A = ask('A', choice);
      // Stopped, by hand or because another screen came in front.
      const run = start(A, never, privateTurn);
      runtime.cancelAskRoom('room');
      assert.equal(await run, null);
      assert.deepEqual(runtime.getAskRoomRuntime('room').waiting, [A]);
      // Failed twice: once in the list, and what 다시 시도 sends is the very same request.
      await start(A, offline, privateTurn);
      await start(A, offline, privateTurn);
      assert.deepEqual(runtime.getAskRoomRuntime('room').waiting, [A]);
      assert.equal(runtime.getAskRoomRuntime('room').lastSubmit, A);
      // Another one is asked and answered meanwhile. The unanswered one still waits.
      await start(ask('B'), answer);
      assert.equal(runtime.getAskRoomRuntime('room').lastSubmit, null);
      assert.equal(runtime.boxUnanswered('room'), A);
      // Answered: nothing is left to send again.
      await start(A, answer, privateTurn);
      const { waiting, boxed, lastSubmit } = runtime.getAskRoomRuntime('room');
      assert.deepEqual([waiting, boxed, lastSubmit], [[], null, null]);
    }
    runtime.leaveUnanswered('unseen', ask('A'));
    assert.equal(runtime.askRoomsKeepText(), true);
    runtime.resetAllAskRuntimes();
    assert.deepEqual([runtime.boxUnanswered('unseen'), runtime.askRoomsKeepText()], [null, false]);
  } finally { stay(); }
}));

test('a request in the message box still belongs to its room, so leaving again and again does not lose it', () => withRuntime(async runtime => {
  const A = ask('A', { previewOnly: true }), older = ask('older');
  runtime.leaveUnanswered('box', older);
  runtime.leaveUnanswered('box', A);
  for (let time = 0; time < 3; time++) {
    assert.equal(runtime.boxUnanswered('box'), A);
    assert.equal(runtime.boxUnanswered('box'), null, 'one at a time');
    assert.deepEqual([runtime.askRoomsKeepText(), runtime.isAskRoomOccupied('box')], [true, true]);
    runtime.unboxUnanswered('box', runtime.NO_CHOICE);
  }
  // Sent again or written over: only the older one is left.
  runtime.boxUnanswered('box');
  runtime.dropUnanswered('box', A);
  assert.equal(runtime.boxUnanswered('box'), older);
  runtime.dropUnanswered('box', older);
  assert.deepEqual([runtime.askRoomsKeepText(), runtime.isAskRoomOccupied('box')], [false, false]);
}));

test('what is sent from the box takes the place of the request that stood there, and stays there until it goes', () => withRuntime(async runtime => {
  const A = ask('A', { previewOnly: true }), again = ask('A', { previewOnly: true });
  runtime.leaveUnanswered('box', A);
  runtime.boxUnanswered('box');
  runtime.sendBoxed('box', again);
  const { waiting, boxed } = runtime.getAskRoomRuntime('box');
  assert.deepEqual([waiting.length, waiting[0] === again, boxed === again], [1, true, true]);
  // The screen goes while the attachment is still being read.
  runtime.unboxUnanswered('box', runtime.NO_CHOICE);
  assert.equal(runtime.boxUnanswered('box'), again);
}));

test('what is changed beside a request in the box stays with it, and is forgotten like the rest', () => withRuntime(async runtime => {
  const request = runtime.askRequest('A', false, { shareWriting: true });
  runtime.leaveUnanswered('box', request);
  runtime.boxUnanswered('box');
  runtime.unboxUnanswered('box', runtime.NO_CHOICE);
  assert.equal(runtime.boxUnanswered('box')?.shareWriting, false, 'turned off stays off');
  runtime.unboxUnanswered('box', { attachment: '주간 메모', shareWriting: false });
  assert.equal(runtime.boxUnanswered('box')?.attachment, '주간 메모');
  runtime.forgetChoices();
  assert.equal(request.attachment, undefined);
}));

test('what was chosen for a request goes with the screen it was chosen on, wherever the request is by then', () => withRuntime(async runtime => {
  const make = (text: string) => runtime.askRequest(text, true, { attachment: '주간 메모', shareWriting: true });
  const never = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('late')), { once: true }));
  const stay = runtime.registerAskScreenMount();
  const [waiting, boxed, failed, running, preparing] = ['waiting', 'boxed', 'failed', 'running', 'preparing'].map(make);
  const run = (request: Request, execute: (signal: AbortSignal) => Promise<never>) =>
    runtime.runAskInBackground({ roomId: request.text, request, execute, onFinish: () => false });
  try {
    runtime.leaveUnanswered('waiting', waiting);
    runtime.leaveUnanswered('boxed', boxed);
    assert.equal(runtime.boxUnanswered('boxed')?.attachment, '주간 메모', 'kept on the same screen');
    await run(failed, async () => { throw new Error('offline'); });
    const last = run(running, never);
    runtime.forgetChoices();
    // The screen's other cleanup stops the request later than that, and one still being prepared ends later still.
    runtime.cancelAskRoom('running');
    assert.equal(await last, null);
    runtime.leaveUnanswered('preparing', preparing);
    for (const request of [waiting, boxed, failed, running, preparing]) {
      const { waiting: [left], lastSubmit } = runtime.getAskRoomRuntime(request.text);
      assert.deepEqual({ ...left }, { text: request.text, previewOnly: true, attachment: undefined, shareWriting: false });
      if (request === failed) assert.equal(lastSubmit, left, 'nor does 다시 시도 have it');
    }
  } finally {
    stay();
    runtime.resetAllAskRuntimes();
  }
}));

test('새 대화 and the automatic one leave a room with an unanswered request alone, and it can be cleared', () => withRuntime(async runtime => {
  const chat = await import('./askChat.ts');
  const first = chat.getActiveRoom().id;
  runtime.leaveUnanswered(first, ask('A'));
  const second = chat.createChatRoom().id;
  assert.notEqual(second, first);
  assert.equal(chat.createChatRoom().id, second, 'an empty room without one is used again');
  // Back in the box or not, an old conversation with one is not replaced.
  chat.setAutoResetDays(1);
  chat.switchChatRoom(first);
  chat.appendChatToRoom(first, { role: 'user', text: '예전 말' });
  const later = Date.now() + 3 * 86_400_000;
  assert.equal(chat.checkAndApplyAutoReset(later), false);
  runtime.boxUnanswered(first);
  assert.equal(chat.checkAndApplyAutoReset(later), false);
  chat.clearChatRoom(first);
  assert.deepEqual([runtime.isAskRoomOccupied(first), runtime.askRoomsKeepText()], [false, false]);
  chat.appendChatToRoom(first, { role: 'user', text: '예전 말' });
  assert.equal(chat.checkAndApplyAutoReset(later), true);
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
