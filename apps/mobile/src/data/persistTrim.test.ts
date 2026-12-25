import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultShouldDehydrateQuery, dehydrate, hydrate, QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';

import type { HabitLog } from '../lib/shared.ts';

import { availableHistory, markHistory, provenHistoryQuery, trackHabitHistory } from './habitHistory.ts';
import { restoreHistory, serializePersistedClient, utf8Bytes } from './persistTrim.ts';

const query = (queryKey: unknown[], data: unknown, dataUpdatedAt = 0) => ({
  queryKey, queryHash: JSON.stringify(queryKey), state: { data, dataUpdatedAt, status: 'success' },
}) as unknown as PersistedClient['clientState']['queries'][number];

const client = (queries: PersistedClient['clientState']['queries'], mutations: unknown[] = []): PersistedClient => ({
  timestamp: 1, buster: 'v1', clientState: { queries, mutations: mutations as PersistedClient['clientState']['mutations'] },
});

const read = (text: string) => JSON.parse(text) as PersistedClient;

test('restored history can only support manual checks within a proven range, never auto-freeze', () => {
  const data: never[] = [];
  markHistory(data);
  const cached = client([query(['habit-logs', 'h'], data), query(['habit-logs','unknown'], [])]);
  const restored = restoreHistory(read(serializePersistedClient(cached, '2026-12-17')));
  const [verified, unknown] = restored.clientState.queries;
  const state = { data: verified.state.data as never[], status: 'success', fetchStatus: 'idle', fetchFailureCount: 0, isInvalidated: false };
  assert.equal(verified.state.isInvalidated, true);
  assert.equal(availableHistory(state, '2026-12-17', true), undefined);
  assert.deepEqual(availableHistory(state, '2026-12-17'), []);
  assert.equal(availableHistory(state, '2026-01-01'), undefined);
  assert.equal(availableHistory({ ...state, data: unknown.state.data as never[] }, '2026-12-17'), undefined);
});

test('a failed refresh preserves proven manual totals through dehydrate, disk and hydrate, never automatic authority', async () => {
  const day = '2026-12-17';
  const key = ['habit-logs', 'water'];
  const data: HabitLog[] = [{ habit_id: 'water', user_id: 'preview', log_date: day, status: 'completed', count: 5, created_at: day }];
  const create = () => {
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    cache.getQueryCache().subscribe(trackHabitHistory);
    return cache;
  };
  const first = create();
  const read = (cache: QueryClient, auto = false, date = day) =>
    availableHistory(cache.getQueryState<HabitLog[]>(key), date, auto);
  const fail = (cache: QueryClient) => assert.rejects(cache.fetchQuery({
    queryKey: key, queryFn: async () => { throw new Error('network unavailable'); },
  }));
  const recover = (cache: QueryClient) => cache.fetchQuery({ queryKey: key, queryFn: async () => data });
  const restart = (cache: QueryClient) => {
    const clientState = dehydrate(cache, {
      shouldDehydrateQuery: q => defaultShouldDehydrateQuery(q) || provenHistoryQuery(q.queryKey, q.state.data),
    });
    const snapshot = serializePersistedClient({ timestamp: 1, buster: 'v1', clientState }, day);
    assert.ok(!snapshot.includes('network unavailable'));
    const next = create();
    hydrate(next, restoreHistory(JSON.parse(snapshot)).clientState);
    return next;
  };
  await fail(first);
  assert.equal(first.getQueryState(key)?.status, 'error'); // no prior read: retry line
  assert.equal(read(first), undefined);
  assert.equal(read(first, true), undefined);
  assert.equal(read(restart(first)), undefined);
  await recover(first);
  assert.equal(read(first, true)?.[0].count, 5);
  await fail(first);
  assert.equal(first.getQueryState(key)?.status, 'error');
  assert.ok(first.getQueryState(key)?.fetchFailureCount);
  assert.equal(read(first)?.[0].count, 5);
  assert.equal(read(first, true), undefined);
  const second = restart(first);
  assert.equal(read(second)?.[0].count, 5);
  assert.equal(read(second, false, '2026-01-01'), undefined);
  assert.equal(read(second, true), undefined);
  await fail(second);
  assert.equal(read(restart(second))?.[0].count, 5);
  await recover(second); // even structural sharing of identical data restores live authority
  assert.equal(read(second, true)?.[0].count, 5);
});

test('a failed refresh of a bounded history cannot widen or erase its known starting date', async () => {
  const key = ['habit-logs', 'water'];
  const first = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  first.getQueryCache().subscribe(trackHabitHistory);
  const logs = first.setQueryData<HabitLog[]>(key, [])!;
  markHistory(logs, '2026-12-10');
  const failing = first.fetchQuery({
    queryKey: key, retry: false, queryFn: async () => { throw new Error('offline'); },
  });
  const check = (cache: QueryClient) => {
    const state = cache.getQueryState<HabitLog[]>(key);
    assert.deepEqual(availableHistory(state, '2026-12-10'), []);
    assert.equal(availableHistory(state, '2026-12-09'), undefined);
    assert.equal(availableHistory(state, '2026-12-17', true), undefined);
  };
  check(first);
  await assert.rejects(failing, /offline/);
  check(first);
  const clientState = dehydrate(first, { shouldDehydrateQuery: q => provenHistoryQuery(q.queryKey, q.state.data) });
  const disk = serializePersistedClient({ clientState, buster: 'v1', timestamp: 1 }, '2026-12-17');
  const second = new QueryClient();
  hydrate(second, restoreHistory(read(disk)).clientState);
  check(second);
});

test('utf8 length counts Korean as three bytes', () => {
  assert.equal(utf8Bytes('abc'), 3);
  assert.equal(utf8Bytes('할 일'), 7);
  assert.equal(utf8Bytes('😀'), 4);
});

test('habit logs older than 120 days stay off disk; other data is untouched', () => {
  const logs = [{ log_date: '2026-11-27' }, { log_date: '2026-08-01' }, { log_date: '2025-01-01' }];
  const tasks = [{ id: 't' }];
  const out = read(serializePersistedClient(client([query(['habit-logs', 'h'], logs), query(['tasks', 'open'], tasks)]), '2026-11-28'));
  assert.deepEqual(out.clientState.queries[0].state.data, [{ log_date: '2026-11-27' }, { log_date: '2026-08-01' }]);
  assert.deepEqual(out.clientState.queries[1].state.data, tasks);
});

test('an oversized cache drops habit logs, then the oldest queries, but never queued writes', () => {
  const big = 'x'.repeat(400);
  const mutation = { mutationKey: ['write', 'task', 'create'], state: { status: 'pending', variables: { title: big } } };
  const queries = [
    query(['tasks', 'open'], big, 30),
    query(['habit-logs', 'h'], [{ log_date: '2026-11-27', note: big }], 50),
    query(['projects'], big, 10),
    query(['tags'], big, 20),
    // Only this device has these.
    query(['copied-notes'], 'x', 1),
    query(['rejected-quick-adds'], 'x', 2),
  ];
  const out = read(serializePersistedClient(client(queries, [mutation]), '2026-11-28', 1950));
  assert.deepEqual(out.clientState.queries.map((item) => item.queryKey[0]), ['tasks', 'tags', 'copied-notes', 'rejected-quick-adds']);
  assert.equal(out.clientState.mutations.length, 1);
});

test('focus sessions older than 90 days are trimmed while running sessions are always kept', () => {
  const sessions = [
    { id: 'recent', status: 'completed', started_at: '2026-11-20T09:00:00Z' },
    { id: 'boundary', status: 'completed', started_at: '2026-08-30T00:00:00Z' },
    { id: 'old-done', status: 'completed', started_at: '2026-08-29T23:59:59Z' },
    { id: 'old-cancelled', status: 'cancelled', started_at: '2025-01-01T00:00:00Z' },
    { id: 'old-running', status: 'running', started_at: '2025-01-01T00:00:00Z' },
  ];
  const out = read(serializePersistedClient(client([query(['focus-sessions'], sessions)]), '2026-11-28'));
  const kept = (out.clientState.queries[0].state.data as { id: string }[]).map((s) => s.id);
  assert.deepEqual(kept, ['recent', 'boundary', 'old-running']);
});

test('stale dated habit-stats queries keep only the newest through date per habit id', () => {
  const queries = [
    query(['habit-stats', 'h1', '2026-11-20'], { streak: 1 }),
    query(['habit-stats', 'h1', '2026-11-28'], { streak: 9 }),
    query(['habit-stats', 'h1', '2026-11-25'], { streak: 6 }),
    query(['habit-stats', 'h2', '2026-11-26'], { streak: 3 }),
    query(['habit-stats', 'h2', '2026-11-27'], { streak: 4 }),
    query(['habit-stats', 'h3'], { streak: 2 }),
    query(['tasks', 'open'], [{ id: 't1' }]),
  ];
  const out = read(serializePersistedClient(client(queries), '2026-11-28'));
  assert.deepEqual(
    out.clientState.queries.map((item) => item.queryKey),
    [
      ['habit-stats', 'h1', '2026-11-28'],
      ['habit-stats', 'h2', '2026-11-27'],
      ['habit-stats', 'h3'],
      ['tasks', 'open'],
    ],
  );
});

test('upgrade discards only legacy completed-parent reads and retains the outbox', () => {
  const old = query(['tasks', 'completed', 'parent', 'p'], [{ id: 'c' }]);
  const joined = query(['tasks', 'completed', 'parent', 'other'], [{ id: 'x', kind: 'check' }]);
  const current = query(['tasks', 'completed'], [{ id: 'c', kind: 'focus' }]);
  const writes = [{ mutationKey: ['write', 'task', 'create'], state: { variables: { id: 'new' } } }];
  const restored = restoreHistory(read(serializePersistedClient(client([old, joined, current], writes), '2026-12-20')));
  assert.deepEqual(restored.clientState.queries, [joined, current]);
  assert.deepEqual(restored.clientState.mutations, writes);
});
