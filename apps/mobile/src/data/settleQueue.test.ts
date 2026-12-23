import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MutationObserver, QueryClient } from '@tanstack/react-query';

import { SessionClaimGate, SettleQueue, untilNone } from './settleQueue.ts';

test('SettleQueue accumulates deferred invalidations across concurrent writes and flushes the union on the final write', () => {
  const queue = new SettleQueue();

  // First write finishes while a second write is still pending -> keys are queued, not dropped.
  assert.equal(queue.collect(2, ['tasks', 'open'], ['projects']), null);
  assert.equal(queue.size, 2);

  // Second write finishes while a third write is still pending -> union accumulates and deduplicates.
  assert.equal(queue.collect(3, ['tasks', 'open'], ['habits']), null);
  assert.equal(queue.size, 3);

  // Final write settles -> returns every deferred key plus its own, deduplicated, then clears.
  const flushed = queue.collect(1, ['habits'], ['task-tags']);
  assert.deepEqual(flushed, [['tasks', 'open'], ['projects'], ['habits'], ['task-tags']]);
  assert.equal(queue.size, 0);

  // Subsequent single write settles immediately without stale keys.
  assert.deepEqual(queue.collect(1, ['focus-sessions']), [['focus-sessions']]);
});

test('SettleQueue.clear drops pending keys on account clear', () => {
  const queue = new SettleQueue();
  queue.collect(2, ['tasks', 'open'], ['projects']);
  assert.equal(queue.size, 2);
  queue.clear();
  assert.equal(queue.size, 0);
  assert.deepEqual(queue.collect(1, ['habits']), [['habits']]);
});

test('SessionClaimGate delays resumeWrites until initial auth and in-flight claimLocalData settle', async () => {
  const gate = new SessionClaimGate(true);
  const events: string[] = [];

  const waiter = gate.waitReady().then((id) => {
    events.push('resumed:' + String(id));
    return id;
  });

  let finishClaim!: () => void;
  const claim = new Promise<void>((resolve) => { finishClaim = resolve; });
  gate.trackClaim(claim);

  await Promise.resolve();
  assert.deepEqual(events, [], 'waitReady must not resolve before claimLocalData finishes');

  events.push('claim-done');
  finishClaim();
  gate.setAccount('user-a');

  const resolved = await waiter;
  assert.equal(resolved, 'user-a');
  assert.deepEqual(events, ['claim-done', 'resumed:user-a']);
});

test('SessionClaimGate waits for a subsequent in-flight account switch claim before resolving', async () => {
  const gate = new SessionClaimGate(true);
  gate.setAccount('user-a');

  let finishSwitch!: () => void;
  const switchClaim = new Promise<void>((resolve) => { finishSwitch = resolve; });
  gate.trackClaim(switchClaim);

  let resolvedAccount: string | null | undefined;
  const waiting = gate.waitReady().then((id) => {
    resolvedAccount = id;
  });

  await Promise.resolve();
  assert.equal(resolvedAccount, undefined, 'waitReady must wait while switchClaim is active');

  gate.setAccount('user-b');
  finishSwitch();
  await waiting;
  assert.equal(resolvedAccount, 'user-b');
});

test('SessionClaimGate resolves immediately to null when unconfigured or signed out', async () => {
  const unconfigured = new SessionClaimGate(false);
  assert.equal(await unconfigured.waitReady(), null);

  const signedOut = new SessionClaimGate(true);
  signedOut.setAccount(null);
  assert.equal(await signedOut.waitReady(), null);
});

test('signing out waits for queued writes to land, gives up in time and reports what is still unsent', async () => {
  const client = new QueryClient();
  const cache = client.getMutationCache();
  const waiting = () => client.isMutating({ mutationKey: ['write'] });
  const wait = (ms: number) => untilNone(waiting, (notify) => cache.subscribe(notify), ms);
  const listeners = () => (cache as unknown as { listeners: Set<unknown> }).listeners.size;
  const release: (() => void)[] = [];
  const send = () => new MutationObserver(client, {
    mutationKey: ['write', 'x'], mutationFn: () => new Promise<void>((resolve) => { release.push(resolve); }),
  }).mutate();

  await wait(60_000);
  const sends = [send(), send()];
  await new Promise((resolve) => setTimeout(resolve, 0));
  const landed = wait(60_000);
  release.forEach((done) => done());
  await Promise.all([landed, ...sends]);
  assert.equal(waiting(), 0);

  void send();
  await wait(5);
  assert.equal(waiting(), 1);
  assert.equal(listeners(), 0);
  client.clear();
});
