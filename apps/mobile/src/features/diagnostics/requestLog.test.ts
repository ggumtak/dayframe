import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import { authFetch, fetchText } from '../../lib/supabaseFetch.ts';
import { formatReport, makeEntry } from './log.ts';
import { endpoint, formatTrace, RequestLog, requestLog } from './requestLog.ts';

const base = 'https://example.test/functions/v1/api';
const response = (id: string) => new Response('private response', { status: 409, headers: { 'SB-Request-ID': id } });

test('the ring keeps the last 20 attempts, including repeats, through a lazy restore and burst save', async () => {
  let reads = 0;
  const writes: string[] = [];
  const storage = {
    async getItem() { reads++; return writes.at(-1) ?? null; },
    async setItem(_key: string, value: string) { writes.push(value); },
  };
  const log = new RequestLog(() => storage);
  assert.equal(reads, 0);
  for (let i = 0; i < 45; i++) log.record('/tasks/private-id?title=secret', response('id-' + i), 'CONFLICT');
  assert.equal(log.size, 20);
  assert.equal(log.latest()?.ids['sb-request-id'], 'id-44');
  assert.equal(log.snapshot().at(-1)?.ids['sb-request-id'], 'id-25');
  await log.load();
  assert.equal(reads, 1);
  assert.equal(writes.length, 1);
  assert.doesNotMatch(writes[0], /private|secret|title/);

  const restored = new RequestLog(() => storage);
  void restored.load();
  restored.record('/tasks', response('early'));
  await restored.load();
  assert.equal(restored.size, 20);
  assert.deepEqual(restored.snapshot().slice(0, 2).map(t => t.ids['sb-request-id']), ['early', 'id-44']);
  assert.equal(restored.snapshot().at(-1)?.ids['sb-request-id'], 'id-26');
});

test('only known routes and RPCs survive, never IDs, query parameters, dates or MCP credentials', () => {
  assert.equal(endpoint(base + '/v1/tasks/123/tags/abc?token=secret'), '/tasks/:id/tags/:id');
  assert.equal(endpoint(base + '/v1/habits/someone%40example.org/logs/2026-12-19'), '/habits/:id/logs/:date');
  assert.equal(endpoint(base + '/v1/tasks/123/complete#details'), '/tasks/:id/complete');
  assert.equal(endpoint(base + '/mcp/' + 'x'.repeat(43)), '/mcp/:token');
  assert.equal(endpoint(base + '/v1/mcp-connections/secret'), '/mcp-connections/:id');
  assert.equal(endpoint('/rest/v1/rpc/dayframe_exchange_records?key=secret'), 'dayframe_exchange_records');
  assert.equal(endpoint('/rest/v1/rpc/private'), 'rpc');
  assert.equal(endpoint('/rest/v1/habit_logs?user_id=private'), 'rest/habit_logs');
  assert.equal(endpoint('/auth/v1/token?grant_type=refresh_token'), 'auth/token');
  assert.equal(endpoint('/private-data/secret'), 'api');
});

test('the report is newest first, includes gateway IDs, and tolerates absent headers and broken storage', async () => {
  const log = new RequestLog(() => { throw new Error('unavailable'); });
  log.record('/tasks', new Response(null, { status: 503 }), 'SERVICE_UNAVAILABLE');
  log.record('/tasks/private', new Response('secret', { status: 400, headers: {
    'Sb-Request-Id': 'primary', 'X-Request-ID': 'fallback', 'CF-Ray': 'abc-ICN', Authorization: 'Bearer secret',
  } }), 'INVALID_INPUT');
  await log.load();
  const [latest, older] = log.snapshot();
  assert.match(latest.at, /Z$/);
  const report = formatReport([], ['앱 3.5.0'], new Date(0), log.snapshot());
  assert.equal(report, [
    'Dayframe 오류 기록', '앱 3.5.0', '복사한 시각 1970-01-01T00:00:00.000Z', '오류 0개', '',
    '최근 요청 실패 2개 (UTC)',
    latest.at + ' · /tasks/:id · HTTP 400 · INVALID_INPUT · 요청 ID sb-request-id=primary x-request-id=fallback cf-ray=abc-ICN',
    older.at + ' · /tasks · HTTP 503 · SERVICE_UNAVAILABLE · 요청 ID 없음',
  ].join('\n'));
  assert.doesNotMatch(formatReport([], [], new Date(0)), /요청 실패/);
});

test('a failed exchange is read once and stores neither body nor non-ID headers', async () => {
  const reply = new Response('secret response', { status: 409, headers: {
    'x-request-id': 'retry', 'set-cookie': 'secret cookie', 'sb-request-id': 'Bearer secret',
  } });
  const result = await fetchText(base + '/v1/tasks/private?secret', {
    body: 'secret request', headers: { Authorization: 'Bearer secret' },
  }, async () => reply, (status, text) => new ApiFailure(status, 'CONFLICT', text));
  assert.equal(result.failure?.message, 'secret response');
  const trace = requestLog.latest()!;
  assert.equal(formatTrace(trace), trace.at + ' · /tasks/:id · HTTP 409 · CONFLICT · 요청 ID x-request-id=retry');
  const general = makeEntry(result.failure, 'read', new Date(), '/private', 'tasks private');
  assert.doesNotMatch(JSON.stringify([trace, general]), /secret|private|cookie/i);
  assert.equal(general.message, 'ApiFailure 409 CONFLICT');
});

test('interruptions with a response retain the ID and rethrow the same error, offline and successful calls add nothing', async () => {
  const url = '/auth/v1/user';
  const before = requestLog.size;
  const error = new Error('private');
  const reply = new Response(null, { headers: { 'cf-ray': 'abc-ICN' } });
  reply.text = async () => { throw error; };
  await assert.rejects(fetchText(url, {}, async () => reply), e => e === error);
  assert.equal(requestLog.latest()?.ids['cf-ray'], 'abc-ICN');
  assert.equal(requestLog.latest()?.code, 'NETWORK');
  const attached = Object.assign(new Error(), { response: response('attached') });
  await assert.rejects(fetchText(url, {}, async () => { throw attached; }), e => e === attached);
  assert.equal(requestLog.latest()?.ids['sb-request-id'], 'attached');
  await assert.rejects(fetchText(url, {}, async () => { throw error; }), e => e === error);
  await fetchText(url, {}, async () => new Response('ok'));
  assert.equal(requestLog.size, before + 2);
});

test('Auth returns the original unread response and traces only the request ID', async t => {
  const reply = new Response('private', { status: 400, headers: { 'sb-request-id': 'auth-id' } });
  t.mock.method(globalThis, 'fetch', async () => reply);
  assert.equal(await authFetch('https://example.test/auth/v1/token?grant_type=password'), reply);
  assert.equal(reply.bodyUsed, false);
  assert.equal(requestLog.latest()?.endpoint, 'auth/token');
  assert.equal(requestLog.latest()?.ids['sb-request-id'], 'auth-id');
});

test('untrusted stored fields and arbitrary codes cannot inject text into a copied log', async () => {
  const item = { at: new Date(0).toISOString(), endpoint: '/tasks', status: 403,
    code: 'PRIVATE', ids: { 'sb-request-id': 'x'.repeat(43), cookie: 'secret' }, body: 'private' };
  const log = new RequestLog(() => ({
    async getItem() { return JSON.stringify([null, { ...item, endpoint: '/tasks/private' }, item]); },
    async setItem() {},
  }));
  await log.load();
  assert.equal(log.size, 1);
  assert.equal(formatTrace(log.latest()!), item.at + ' · /tasks · HTTP 403 · 요청 ID 없음');
  assert.doesNotMatch(JSON.stringify(log.snapshot()), /private|cookie|secret/i);
});
