// The 책 찾기 request through the real SDK with a mocked fetch: what goes over the wire, pause_turn, errors.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import Anthropic from '@anthropic-ai/sdk';

import { AiError } from './errors.ts';
import { MAX_CONTINUATIONS, runSearchRequest, WEB_SEARCH_DISABLED, WEB_SEARCH_TOOL } from './searchRequest.ts';

type Call = { url: string; headers: Headers; body: Record<string, unknown> };
type Reply = { status: number; json: unknown };

function client(replies: Reply[]) {
  const calls: Call[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const reply = replies.shift();
    if (!reply) throw Error('unexpected request');
    return new Response(JSON.stringify(reply.json), { status: reply.status, headers: { 'content-type': 'application/json', 'request-id': 'req_test1' } });
  };
  return { calls, client: new Anthropic({ apiKey: 'sk-ant-test-key', fetch, maxRetries: 0 }) };
}

const message = (content: unknown[], stop_reason: string, searches = 1) => ({
  status: 200,
  json: {
    id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content, stop_reason, stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 50, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } },
  },
});
const apiError = (status: number, type: string, text: string) => ({ status, json: { type: 'error', error: { type, message: text }, request_id: 'req_test2' } });
const use = { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: '소년이 온다' } };
const result = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://www.yes24.com/p/1', title: 't', page_age: null, encrypted_content: 'x' }] };
const answer = { type: 'text', text: 'BOOK\ntitle: 소년이 온다', citations: null };

async function failure(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof AiError);
    return error;
  }
  throw Error('expected a failure');
}

test('POST body is the web search call, and pause_turn is continued with the assistant content echoed', async () => {
  const { calls, client: api } = client([message([use], 'pause_turn'), message([result, answer], 'end_turn')]);
  const reply = await runSearchRequest(api, { system: 'SYS', user: '제목: 소년이 온다\n지은이: 한강' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(calls[0].headers.get('anthropic-beta'), null);
  const body = calls[0].body;
  assert.equal(body.model, 'claude-sonnet-5-6');
  assert.equal(body.max_tokens, 6000);
  assert.equal(body.system, 'SYS');
  assert.deepEqual(body.tools, [WEB_SEARCH_TOOL]);
  assert.deepEqual(body.output_config, { effort: 'low' });
  for (const key of ['fallbacks', 'betas', 'tool_choice', 'thinking', 'temperature', 'stream']) assert.ok(!(key in body), key);
  assert.deepEqual(body.messages, [{ role: 'user', content: '제목: 소년이 온다\n지은이: 한강' }]);
  assert.deepEqual(calls[1].body.messages, [
    { role: 'user', content: '제목: 소년이 온다\n지은이: 한강' },
    { role: 'assistant', content: [use] },
  ]);
  assert.deepEqual(calls[1].body.tools, [WEB_SEARCH_TOOL]);
  assert.deepEqual(reply.blocks, [use, result, answer]);
  assert.deepEqual(reply.usage, { input: 2000, output: 100, webSearches: 2 });
  assert.equal(reply.servedBy, 'claude-sonnet-5-6');
});

test('pause_turn is continued at most twice, then whatever arrived is returned', async () => {
  const { calls, client: api } = client([message([use], 'pause_turn'), message([result], 'pause_turn'), message([answer], 'pause_turn')]);
  const reply = await runSearchRequest(api, { system: 'S', user: 'U' });
  assert.equal(calls.length, MAX_CONTINUATIONS + 1);
  assert.deepEqual(calls[1].body.messages, [{ role: 'user', content: 'U' }, { role: 'assistant', content: [use] }]);
  // Each paused response is echoed once, in order, as its own assistant message (never merged).
  assert.deepEqual(calls[2].body.messages, [
    { role: 'user', content: 'U' }, { role: 'assistant', content: [use] }, { role: 'assistant', content: [result] },
  ]);
  assert.deepEqual(reply.blocks, [use, result, answer]);
});

test('HTTP and stop-reason failures map to the app error kinds', async () => {
  assert.equal((await failure(runSearchRequest(client([apiError(529, 'overloaded_error', 'Overloaded')]).client, { system: 'S', user: 'U' }))).kind, 'overloaded');
  assert.equal((await failure(runSearchRequest(client([apiError(401, 'authentication_error', 'invalid x-api-key')]).client, { system: 'S', user: 'U' }))).kind, 'bad_key');
  assert.equal((await failure(runSearchRequest(client([apiError(429, 'rate_limit_error', 'slow down')]).client, { system: 'S', user: 'U' }))).kind, 'rate_limit');
  const off = await failure(runSearchRequest(client([apiError(400, 'invalid_request_error', 'Web search is not enabled for this organization.')]).client,
    { system: 'S', user: 'U' }));
  assert.equal(off.kind, 'bad_request');
  assert.ok(off.detail?.startsWith(WEB_SEARCH_DISABLED), off.detail ?? '');
  assert.match(off.detail ?? '', /req_test2|req_test1/);
  const other = await failure(runSearchRequest(client([apiError(400, 'invalid_request_error', 'tools.0.web_search_20260318.allowed_callers: bad value')]).client,
    { system: 'S', user: 'U' }));
  assert.equal(other.kind, 'bad_request');
  assert.ok(!other.detail?.startsWith(WEB_SEARCH_DISABLED));
  assert.ok(!(other.detail ?? '').includes('sk-ant-test-key'));
  assert.equal((await failure(runSearchRequest(client([message([], 'refusal', 0)]).client, { system: 'S', user: 'U' }))).kind, 'refusal');
  assert.equal((await failure(runSearchRequest(client([message([answer], 'max_tokens', 0)]).client, { system: 'S', user: 'U' }))).kind, 'max_tokens');
});

test('an aborted signal sends nothing and is reported as cancelled', async () => {
  const { calls, client: api } = client([message([answer], 'end_turn')]);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await failure(runSearchRequest(api, { system: 'S', user: 'U', signal: controller.signal }))).kind, 'cancelled');
  assert.equal(calls.length, 0);
});
