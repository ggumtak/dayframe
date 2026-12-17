import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { createPersistQueue } from './persistQueue.ts';

const data = (timestamp: number, writes = 1): PersistedClient => ({
  timestamp, buster: 'v1', clientState: { queries: [], mutations: Array(writes).fill({}) },
});

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('a pending write bypasses the read throttle, coalescing a burst and flushing the final removal', async () => {
  const disk: number[] = [];
  const writer = createPersistQueue(async c => { disk.push(c.timestamp); }, async () => {}, assert.fail);
  writer.persistClient(data(0, 0));
  await tick();
  assert.deepEqual(disk, []);
  for (let i = 1; i <= 300; i++) writer.persistClient(data(i, i));
  await tick();
  assert.deepEqual(disk, [300]);
  writer.persistClient(data(301, 0));
  await tick();
  assert.deepEqual(disk, [300, 301]);
});

test('an unchanged pending write does not make read traffic urgent, replacement and final removal do', async () => {
  const disk: number[] = [];
  const writer = createPersistQueue(async c => { disk.push(c.timestamp); }, async () => {}, assert.fail);
  const snapshot = data(1);
  const row = snapshot.clientState.mutations[0];
  Object.assign(row, { mutationKey: ['write'], state: { submittedAt: 1, variables: { id: 1 } } });
  writer.persistClient(snapshot);
  await Promise.resolve(); // optimistic patch in onMutate
  writer.persistClient({ ...snapshot, timestamp: 2 });
  await tick();
  assert.deepEqual(disk, [2]);
  const paused = { ...row, state: { ...row.state, isPaused: true } };
  for (let i = 0; i < 100; i++) {
    writer.persistClient({ ...data(i), clientState: { queries: [], mutations: [paused] } });
  }
  await tick();
  assert.deepEqual(disk, [2]);
  paused.state = { ...paused.state, variables: { id: 2 } };
  writer.persistClient({ ...data(3), clientState: { queries: [], mutations: [{ ...paused, state: { ...paused.state, variables: { id: 3 } } }] } });
  await tick();
  writer.persistClient(data(4, 0));
  await tick();
  assert.deepEqual(disk, [2, 3, 4]);
});

test('settling the last restored write before the first notification persists the empty queue immediately', async () => {
  const disk: number[] = [];
  const writer = createPersistQueue(async c => { disk.push(c.timestamp); }, async () => {}, assert.fail);
  writer.restored(data(1));
  writer.persistClient(data(2, 0));
  await tick();
  assert.deepEqual(disk, [2]);
});

test('a stalled save cannot clobber a newer optimistic snapshot', async () => {
  const disk: number[] = [];
  let resolve!: () => void;
  const gate = new Promise<void>(r => { resolve = r; });
  const writer = createPersistQueue(async c => {
    if (c.timestamp === 1) await gate;
    disk.push(c.timestamp);
  }, async () => {}, assert.fail);
  writer.persistClient(data(1));
  await tick();
  writer.persistClient(data(2));
  writer.persistClient(data(3));
  const saved = writer.flush();
  assert.deepEqual(disk, []);
  resolve();
  assert.ok(await saved);
  assert.deepEqual(disk, [1, 3]);
});

test('sign-out drains the old account, discards pending snapshots and orders deletion before new writes', async () => {
  const disk: number[] = [];
  let resolve!: () => void;
  const gate = new Promise<void>(r => { resolve = r; });
  const writer = createPersistQueue(async c => {
    if (c.timestamp === 1) await gate;
    disk.push(c.timestamp);
  }, async () => { disk.push(-1); }, assert.fail);
  writer.persistClient(data(1));
  await tick();
  writer.persistClient(data(2));
  const removed = writer.removeClient();
  writer.persistClient(data(3));
  resolve();
  await removed;
  await tick();
  assert.deepEqual(disk, [1, -1, 3]);
});

test('failed saves report failure, retain the latest snapshot and retry without a four-second sleep', async () => {
  let attempts = 0, errors = 0;
  const writer = createPersistQueue(async c => {
    assert.equal(c.timestamp, 1);
    if (!attempts++) throw new Error('full disk');
  }, async () => {}, () => { errors++; });
  writer.persistClient(data(1));
  assert.equal(await writer.flush(), false);
  assert.equal(errors, 1);
  assert.ok(await writer.flush());
  assert.equal(attempts, 2);
});
