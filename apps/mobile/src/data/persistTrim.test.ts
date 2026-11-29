import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { serializePersistedClient, utf8Bytes } from './persistTrim.ts';

const query = (queryKey: unknown[], data: unknown, dataUpdatedAt = 0) => ({
  queryKey, queryHash: JSON.stringify(queryKey), state: { data, dataUpdatedAt, status: 'success' },
}) as unknown as PersistedClient['clientState']['queries'][number];

const client = (queries: PersistedClient['clientState']['queries'], mutations: unknown[] = []): PersistedClient => ({
  timestamp: 1, buster: 'v1', clientState: { queries, mutations: mutations as PersistedClient['clientState']['mutations'] },
});

const read = (text: string) => JSON.parse(text) as PersistedClient;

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
  ];
  const out = read(serializePersistedClient(client(queries, [mutation]), '2026-11-28', 1700));
  assert.deepEqual(out.clientState.queries.map((item) => item.queryKey[0]), ['tasks', 'tags']);
  assert.equal(out.clientState.mutations.length, 1);
});
