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
const copied = query(['copied-notes'], [{ copy: 'n', of: 'o', root: 'o', notes: '옮긴 글' }]);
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
  await cache.write(snapshot([tasks(all), habit, extra, rejected, copied], 1), day);
  const size = mem.get(key)!.length;
  const changed = [{ ...all[0], title: '바뀐 제목' }, ...all.slice(2).reverse(), row(1234)];
  await cache.write(snapshot([tasks(changed), habit, extra, rejected, copied], 2), day);
  const edited = [changed[2], ...changed.slice(4)];
  await cache.write(snapshot([tasks(edited), habit, rejected, copied], 3), day);
  assert.deepEqual(writes, [key, aux, key, key]);
  assert.ok(mem.get(key)!.length < size / 10);
  assert.equal(JSON.parse(mem.get(aux)!).clientState.mutations.length, 0);
  assert.ok(!mem.get(aux)!.includes('다시 쓸 줄') && !mem.get(aux)!.includes('옮긴 글'));
  const state = await restore();
  assert.deepEqual(state.mutations, snapshot([], 3).clientState.mutations);
  assert.deepEqual(state.queries.find(q => q.queryKey[0] === 'tasks')?.state.data, edited);
  assert.deepEqual(state.queries.find(q => q.queryKey[0] === 'rejected-quick-adds'), rejected);
  assert.deepEqual(state.queries.find(q => q.queryKey[0] === 'copied-notes'), copied);
  assert.equal(state.queries.some(q => q.queryKey[0] === 'other'), false);
  const logs = state.queries.find(q => q.queryKey[0] === 'habit-logs')!.state;
  const restored = { ...logs, data: logs.data as HabitLog[] };
  assert.deepEqual(availableHistory(restored, day), known);
  assert.equal(availableHistory(restored, day, true), undefined);
  await cache.write(snapshot([tasks(edited), rejected, copied], 0), day);
  assert.ok(mem.has(aux));
  assert.equal((await restore()).mutations.length, 0);
  assert.ok(mem.get(key)!.length < size / 10);
  await cache.write({ ...snapshot([tasks(edited), rejected, copied], 0), timestamp: 5000 }, day);
  assert.ok(!mem.has(aux));
  assert.deepEqual((await restore()).queries, [tasks(edited), rejected, copied]);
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

test('a damaged query in the optional reads row cannot prevent restoring offline writes', async () => {
  const { cache, mem } = setup();
  const list = tasks(all);
  await cache.write(snapshot([list], 1), day);
  await cache.write(snapshot([list, rejected], 2), day);
  const primary = mem.get(key);
  const reads = mem.get(aux)!;
  for (const field of ['queryKey', 'state']) {
    const broken = JSON.parse(reads);
    delete broken.clientState.queries[0][field];
    mem.set(aux, JSON.stringify(broken));
    const restored = await cache.restoreClient();
    assert.deepEqual(restored?.clientState, snapshot([rejected], 2).clientState);
    assert.equal(mem.get(key), primary);
    assert.equal(mem.get(aux), JSON.stringify(broken));
  }
});

test('a damaged history cannot hide writes or prevent task edits from reusing rows by hash', async () => {
  const { cache, mem } = setup();
  const history: HabitLog[] = [];
  markHistory(history, day);
  const queries = [tasks(all), query(['habit-logs', 'h'], history)];
  await cache.write(snapshot(queries, 1), day);
  const edited = tasks([...all, row(1200)]);
  await cache.write(snapshot([edited, queries[1], copied], 2), day);
  const broken = JSON.parse(mem.get(aux)!);
  // The primary row has the key for these edits. Only the old task data needs to be reused.
  const [historyQuery, taskQuery] = broken.clientState.queries;
  assert.equal(taskQuery.queryHash, edited.queryHash);
  historyQuery.state = true;
  delete taskQuery.queryKey;
  mem.set(aux, JSON.stringify(broken));
  const restored = await cache.restoreClient();
  assert.ok(restored);
  assert.deepEqual(restored.clientState, snapshot([copied, edited], 2).clientState);
});

test('a damaged optional task index leaves the outbox readable', async () => {
  const { cache, mem } = setup();
  await cache.write(snapshot([tasks(all)], 1), day);
  await cache.write(snapshot([tasks(all.slice(1)), copied], 2), day);
  const broken = JSON.parse(mem.get(key)!);
  delete broken.reuse.tasks.queryKey;
  mem.set(key, JSON.stringify(broken));
  assert.deepEqual((await cache.restoreClient())?.clientState, snapshot([copied], 2).clientState);
  assert.equal(mem.get(key), JSON.stringify(broken));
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

test('a restore never throws, and a row it could not read is never saved over', async () => {
  const { cache, mem } = setup();
  await cache.write(snapshot([], 2), day);
  const saved = mem.get(key)!;
  let failing = 0;
  let full = false;
  const flaky = {
    async setItem(name: string, raw: string) {
      if (full) throw new Error('full');
      mem.set(name, raw);
    },
    async getItem(name: string) {
      if (name !== key + '/row' && failing > 0) {
        failing -= 1;
        throw new Error('read');
      }
      return mem.get(name) ?? null;
    },
    async removeItem(name: string) { mem.delete(name); },
  };
  const reopen = () => createCacheStorage(flaky, key, () => 'x');
  // One rejected read, then the queued writes come back and the same row stays in use.
  failing = 1;
  const steady = reopen();
  assert.deepEqual((await steady.restoreClient())?.clientState, snapshot([], 2).clientState);
  await steady.write(snapshot([], 2), day);
  assert.deepEqual([...mem.keys()], [key]);

  // A read that keeps failing starts empty. Nothing replaces the row, not even when the disk is full at first.
  failing = 2;
  const unread = reopen();
  assert.equal(await unread.restoreClient(), undefined);
  full = true;
  await assert.rejects(unread.write(snapshot([], 1), day));
  full = false;
  await unread.write(snapshot([], 1), day);
  assert.equal(mem.get(key), saved);
  assert.equal((await reopen().restoreClient())?.clientState.mutations.length, 1);

  // Each later unreadable row is left behind too, and what was saved since is what comes back.
  const kept = new Map([[key, saved]]);
  const noState = { ...snapshot([], 1), clientState: { queries: [], mutations: [null] } };
  for (const [i, broken] of [saved.slice(0, -5), JSON.stringify({ timestamp: 1, buster: 'v1' }),
    JSON.stringify({ ...snapshot([], 1), timestamp: undefined }), JSON.stringify(noState)].entries()) {
    const current = key + '/' + (i + 2);
    mem.set(current, broken);
    kept.set(current, broken);
    const next = reopen();
    assert.equal(await next.restoreClient(), undefined);
    await next.write(snapshot([], i + 3), day);
    await next.write(snapshot([], i + 4), day);
    for (const [name, raw] of kept) assert.equal(mem.get(name), raw);
    assert.equal((await reopen().restoreClient())?.clientState.mutations.length, i + 4);
  }

  // Signing out clears the row in use, unread or not, so the next account never opens it.
  mem.set(key + '/6', '{');
  const leaving = reopen();
  await leaving.restoreClient();
  await leaving.removeClient();
  assert.equal(await reopen().restoreClient(), undefined);
  // Nor does an older build, which only knows the first row.
  assert.deepEqual([...mem.keys()], []);
  await leaving.write(snapshot([], 1), day);
  assert.deepEqual([...mem.keys()], [key]);

  // A clear that fails halfway still points past whatever is left.
  mem.set(key + '/row', '3');
  for (const name of [key, key + '/2', key + '/3']) mem.set(name, saved);
  const stuck = createCacheStorage({ ...flaky, async removeItem(name) {
    if (name === key) throw new Error('busy');
    mem.delete(name);
  } }, key, () => 'x');
  await assert.rejects(stuck.removeClient());
  assert.equal(await reopen().restoreClient(), undefined);
});
