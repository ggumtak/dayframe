import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { dehydrate, onlineManager, QueryClient } from '@tanstack/react-query';

import { shouldRetryWrite } from '../lib/apiErrors.ts';
import { takeBackWrite } from './takeBack.ts';

type Vars = { habitId: string; date: string; count: number };
const key = ['write', 'habitLog'];
const day = '2026-12-25';
const wait = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

let client: QueryClient, sent: Vars[], answer: (vars: Vars) => Promise<unknown>;
beforeEach(() => {
  sent = [];
  answer = async () => undefined;
  client = new QueryClient();
  client.setMutationDefaults(key, {
    scope: { id: 'writes' }, retry: (_count, error) => shouldRetryWrite(error), retryDelay: 1,
    mutationFn: (vars: Vars) => { sent.push(vars); return answer(vars); },
  });
  client.mount();
  onlineManager.setOnline(false);
});
afterEach(() => { client.unmount(); client.clear(); onlineManager.setOnline(true); });

const write = (vars: Vars) => {
  void client.getMutationCache().build<unknown, Error, Vars, unknown>(client, { mutationKey: key }).execute(vars).catch(() => {});
  return vars;
};
const undo = (vars: Vars) => takeBackWrite<Vars>(client, key, vars, (item) => item.habitId === vars.habitId && item.date === vars.date);
const online = async () => { onlineManager.setOnline(true); await wait(20); };

test('a record undone offline sends nothing, so what another phone recorded stays', async () => {
  const one = write({ habitId: 'water', date: day, count: 1 });
  await wait();
  assert.ok(undo(one));
  assert.equal(dehydrate(client, { shouldDehydrateMutation: () => true }).mutations.length, 0);
  await online();
  assert.deepEqual(sent, []);
});

test('undoing the last of two taps keeps the first, and the writes after it still go in order', async () => {
  const one = write({ habitId: 'water', date: day, count: 1 });
  const two = write({ habitId: 'water', date: day, count: 2 });
  const other = write({ habitId: 'read', date: day, count: 1 });
  await wait();
  assert.equal(undo(one), false, 'a later write of that day stands on it');
  assert.ok(undo(two));
  await online();
  assert.deepEqual(sent, [one, other]);
  assert.equal(client.isMutating(), 0);
});

test('the same record written elsewhere in the queue is not taken for it', async () => {
  write({ habitId: 'water', date: day, count: 1 });
  await wait();
  assert.equal(undo({ habitId: 'water', date: day, count: 1 }), false);
  await online();
  assert.equal(sent.length, 1);
});

test('a write that was tried, or is on its way, may have arrived: it is not taken back', async () => {
  let land = () => {};
  answer = () => new Promise<void>((resolve) => { land = resolve; });
  onlineManager.setOnline(true);
  const sending = write({ habitId: 'water', date: day, count: 1 });
  await wait();
  assert.equal(undo(sending), false);
  onlineManager.setOnline(false);
  assert.equal(undo(sending), false, 'the connection fell away after it was sent');
  land();
  await wait();

  answer = () => Promise.reject(new TypeError('Network request failed'));
  onlineManager.setOnline(true);
  const failed = write({ habitId: 'read', date: day, count: 1 });
  await wait(0);
  onlineManager.setOnline(false);
  await wait(20);
  assert.equal(undo(failed), false);
});
