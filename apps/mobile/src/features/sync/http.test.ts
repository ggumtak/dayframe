import assert from 'node:assert/strict';
import { test } from 'node:test';

import { requestLog } from '../diagnostics/requestLog.ts';
import { syncFetchJson } from './http.ts';
import { lastServerTime } from './serverTime.ts';

const sessionFor = (id: string, token: string) => ({
  data: { session: { access_token: token, user: { id } } },
});

test('syncFetchJson refreshes token once on 401 and retries with the refreshed token', async () => {
  const seenTokens: string[] = [];
  let refreshed = 0;
  const fetchImpl: typeof fetch = async (_url, init) => {
    const authHeader = (init?.headers as Record<string, string>)?.Authorization ?? '';
    seenTokens.push(authHeader);
    if (seenTokens.length === 1) {
      return new Response('unauthorized', { status: 401, headers: { 'sb-request-id': 'before-refresh' } });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const result = await syncFetchJson<{ ok: boolean }>({
    url: 'https://example.test/sync',
    method: 'POST',
    apikey: 'key',
    body: '{}',
    accountId: 'user-1',
    signal: new AbortController().signal,
    errorLabel: 'Sync failed',
    getSession: async () => sessionFor('user-1', 'old-token'),
    refreshSession: async () => {
      refreshed += 1;
      return sessionFor('user-1', 'new-token');
    },
    fetchImpl,
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(refreshed, 1);
  assert.equal(requestLog.size, 1);
  assert.equal(requestLog.latest()?.ids['sb-request-id'], 'before-refresh');
  assert.deepEqual(seenTokens, ['Bearer old-token', 'Bearer new-token']);
});

test('syncFetchJson aborts stalled requests once timeoutMs elapses', async () => {
  const fetchImpl: typeof fetch = (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('Timed out', 'AbortError'));
    }, { once: true });
  });

  await assert.rejects(
    () => syncFetchJson({
      url: 'https://example.test/sync',
      method: 'GET',
      apikey: 'key',
      accountId: 'user-1',
      signal: new AbortController().signal,
      timeoutMs: 25,
      errorLabel: 'Sync failed',
      getSession: async () => sessionFor('user-1', 'tok'),
      refreshSession: async () => sessionFor('user-1', 'tok2'),
      fetchImpl,
    }),
    /Timed out|AbortError/,
  );
});

test('syncFetchJson rejects if session switches to another account during 401 refresh', async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response('unauthorized', { status: 401 });
  };

  await assert.rejects(
    () => syncFetchJson({
      url: 'https://example.test/sync',
      method: 'POST',
      apikey: 'key',
      body: '{}',
      accountId: 'user-1',
      signal: new AbortController().signal,
      errorLabel: 'Sync failed',
      getSession: async () => sessionFor('user-1', 'old-token'),
      refreshSession: async () => sessionFor('user-2', 'other-account-token'),
      fetchImpl,
    }),
    /Session changed/,
  );
  assert.equal(calls, 1, 'must not retry request with another account token');
});

test('only an accepted answer tells the server\'s time, and it never goes back', async () => {
  const session = { access_token: 't', user: { id: 'owner' } };
  const ask = (response: () => Response) => syncFetchJson({
    url: 'https://example.com', method: 'POST', apikey: 'k', accountId: 'owner', signal: new AbortController().signal, errorLabel: 'failed',
    getSession: async () => ({ data: { session } }), refreshSession: async () => ({ data: { session } }), fetchImpl: async () => response(),
  });
  const answer = (at: number, status = 200, body = '[]') => () => new Response(body, { status, headers: { date: new Date(at).toUTCString() } });
  assert.equal(lastServerTime(), undefined);
  await assert.rejects(ask(answer(9e12, 500)));
  await assert.rejects(ask(answer(9e12, 200, '<html>')));
  await ask(() => new Response('[]'));
  assert.equal(lastServerTime(), undefined);
  await ask(answer(1_800_000_000_000));
  await ask(answer(1_700_000_000_000));
  assert.equal(lastServerTime(), 1_800_000_000_000);
});
