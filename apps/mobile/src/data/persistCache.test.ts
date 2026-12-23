import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PersistedClient } from '@tanstack/react-query-persist-client';

import type { HabitLog } from '../lib/shared.ts';
import { availableHistory, markHistory } from './habitHistory.ts';
import { createCacheStorage } from './persistCache.ts';

type Query = PersistedClient['clientState']['queries'][number];
const query = (key: string[], data: unknown) => ({
  queryKey: key, queryHash: JSON.stringify(key), state: { data, dataUpdatedAt: 1, status: 'success' },
}) as Query;
const snapshot = (queries: Query[], count: number): PersistedClient => ({
  timestamp: 123, buster: 'v1', clientState: {
    queries,
    mutations: Array.from({ length: count }, (_, id) => ({ mutationKey: ['write'], state: { variables: { id } } })) as PersistedClient['clientState']['mutations'],
  },
});
const day = '2026-12-17';
const key = 'cache';
const aux = 'cache/reads';
const tasks = (data: unknown[]) => query(['tasks', 'open'], data);
const row = (id: number) => ({ id, title: '예시 '.repeat(100) });
const all = Array.from({ length: 1200 }, (_, i) => row(i));
const rejected = query(['rejected-quick-adds'], [{ id: 'rejected', text: '다시 쓸 줄' }]);

function setup() {
  const mem = new Map<string, string>();
  const fail = new Set<string>();
  const writes: string[] = [];
  const disk = {
    async setItem(name: string, raw: string) {
      if (fail.has(name)) throw new Error('storage');
      writes.push(name);
      mem.set(name, raw);
    },
    async getItem(name: string) { return mem.get(name) ?? null; },
    async removeItem(name: string) { mem.delete(name); },
  };
  let stamp = 0;
  const create = () => createCacheStorage(disk, key, () => String(++stamp));
  const restore = async () => (await create().restoreClient())!.clientState;
  return { mem, fail, writes, cache: create(), restore };
}

test('large queue saves reuse unchanged data and preserve moves, additions, removals, check-ins and rejected lines', async () => {
  const { cache, restore, mem, writes } = setup();
  const known: HabitLog[] = [{ habit_id: 'h', user_id: 'u', log_date: day, count: 5, status: 'completed', created_at: day }];
  markHistory(known);
  const habit = query(['habit-logs', 'h'], known);
  const extra = query(['other'], [1]);
  await cache.write(snapshot([tasks(all), habit, extra, rejected], 1), day);
  const size = mem.get(key)!.length;
  const changed = [{ ...all[0], title: '바뀐 제목' }, ...all.slice(2).reverse(), row(1234)];
  await cache.write(snapshot([tasks(changed), habit, extra, rejected], 2), day);
  const edited = [changed[2], ...changed.slice(4)];
  await cache.write(snapshot([tasks(edited), habit, rejected], 3), day);
  assert.deepEqual(writes, [key, aux, key, key]);
  assert.ok(mem.get(key)!.length < size / 10);
  assert.equal(JSON.parse(mem.get(aux)!).clientState.mutations.length, 0);
  assert.ok(!mem.get(aux)!.includes('다시 쓸 줄'));
  const state = await restore();
  assert.deepEqual(state.mutations, snapshot([], 3).clientState.mutations);
  assert.deepEqual(state.queries.find(q => q.queryKey[0] === 'tasks')?.state.data, edited);
  assert.deepEqual(state.queries.find(q => q.queryKey[0] === 'rejected-quick-adds'), rejected);
  assert.equal(state.queries.some(q => q.queryKey[0] === 'other'), false);
  const logs = state.queries.find(q => q.queryKey[0] === 'habit-logs')!.state;
  const restored = { ...logs, data: logs.data as HabitLog[] };
  assert.deepEqual(availableHistory(restored, day), known);
  assert.equal(availableHistory(restored, day, true), undefined);
  await cache.write(snapshot([tasks(edited), rejected], 0), day);
  assert.ok(mem.has(aux));
  assert.equal((await restore()).mutations.length, 0);
  assert.ok(mem.get(key)!.length < size / 10);
  await cache.write({ ...snapshot([tasks(edited), rejected], 0), timestamp: 5000 }, day);
  assert.ok(!mem.has(aux));
  assert.deepEqual((await restore()).queries, [tasks(edited), rejected]);
});

test('interrupted writes and missing, corrupt or foreign read caches cannot discard or replay another queue', async () => {
  const { cache, restore, fail, mem } = setup();
  await cache.write(snapshot([tasks(all)], 1), day);
  fail.add(key);
  const changed = [row(3000), ...all.slice(1)];
  await assert.rejects(cache.write(snapshot([tasks(changed), rejected], 2), day));
  assert.equal((await restore()).mutations.length, 1);
  fail.clear();
  await cache.write(snapshot([tasks(changed), rejected], 2), day);
  fail.add(key);
  await assert.rejects(cache.write(snapshot([tasks(changed)], 0), day));
  assert.deepEqual((await restore()).queries.find(q => q.queryKey[0] === 'tasks')?.state.data, changed);
  const invalid = JSON.parse(mem.get(aux)!);
  invalid.clientState.queries[0].state.data = [];
  for (const value of [undefined, '{', JSON.stringify(snapshot([tasks(all)], 100)), JSON.stringify(invalid)]) {
    if (value === undefined) mem.delete(aux);
    else mem.set(aux, value);
    assert.deepEqual(await restore(), snapshot([rejected], 2).clientState);
  }
  await cache.removeClient();
  assert.equal(mem.size, 0);
});

test('a queue too large to read back cannot replace an already acknowledged queue', async () => {
  const { cache, restore } = setup();
  await cache.write(snapshot([], 1), day);
  const tooLarge = snapshot([], 2);
  tooLarge.clientState.mutations[1].state.variables = '줄'.repeat(500_000);
  await assert.rejects(cache.write(tooLarge, day), /row budget/);
  assert.deepEqual(await restore(), snapshot([], 1).clientState);
});

test('storage pressure falls back to a self-contained row and small clients never split', async () => {
  const { cache, restore, fail, mem, writes } = setup();
  fail.add(aux);
  for (const rows of [all.slice(0, 2), all.slice(0, 1), all, all]) {
    await cache.write(snapshot([tasks(rows)], 3), day);
    assert.deepEqual(await restore(), snapshot([tasks(rows)], 3).clientState);
  }
  assert.deepEqual(writes, [key, key, key, key]);
  assert.equal(mem.size, 1);
});

test('a restore never throws: a failed read is retried, an unreadable row is copied aside and nothing is removed', async () => {
  const { cache, mem } = setup();
  await cache.write(snapshot([], 2), day);
  const saved = mem.get(key)!;
  let failures = 1;
  const flaky = {
    async setItem(name: string, raw: string) { mem.set(name, raw); },
    async getItem(name: string) {
      if (failures-- > 0) throw new Error('read');
      return mem.get(name) ?? null;
    },
    async removeItem(name: string) { mem.delete(name); },
  };
  const reopen = () => createCacheStorage(flaky, key, () => 'x');
  // One rejected read, then the queued writes come back.
  assert.deepEqual((await reopen().restoreClient())?.clientState, snapshot([], 2).clientState);
  // A read that keeps failing starts empty and leaves the row where it was.
  failures = 2;
  assert.equal(await reopen().restoreClient(), undefined);
  assert.equal(mem.get(key), saved);
  // A truncated or malformed row is copied before anything can overwrite it.
  for (const broken of [saved.slice(0, -5), JSON.stringify({ timestamp: 1, buster: 'v1' })]) {
    mem.set(key, broken);
    mem.delete(key + '/corrupt');
    assert.equal(await reopen().restoreClient(), undefined);
    assert.equal(mem.get(key + '/corrupt'), broken);
    assert.equal(mem.get(key), broken);
  }
});
