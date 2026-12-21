// The 책 찾기 request: Sonnet 5.5 with Anthropic's web search tool, limited to three Korean bookstores. No
// React Native imports and the client is a parameter, so node:test drives it through the real SDK with a
// mocked fetch.
//
// - No `output_config.format`: structured outputs and citations do not go together. The model answers in
//   plain "key: value" lines and every line it took from a search result carries a citation, which is what
//   reading/bookSearch.ts checks a page count against.
// - No `fallbacks` / server-side-fallback beta: the combination with web search was never tried live. A
//   refusal is reported as one; the caller falls back to Open Library.
// - No `tool_choice` (forcing a tool is a 400 on this model), no `thinking` or sampling parameters.
// - `allowed_callers: ['direct']`: the model reads the result blocks itself (not through code execution),
//   so its text gets `web_search_result_location` citations.
// - `pause_turn` is continued at most twice by sending the assistant content back unchanged.
import type { BetaContentBlock, BetaContentBlockParam, BetaMessageParam, BetaWebSearchTool20260318 } from '@anthropic-ai/sdk/resources/beta/messages/messages';

import { AiError } from './errors.ts';
import type { AiModelId, AiUsage } from './models.ts';
import { type AnthropicClient, toAiError, usageOf } from './sdk.ts';

export const BOOK_SEARCH_MODEL: AiModelId = 'claude-sonnet-5-5';
/** Bare domains: subdomains (www., m., product., …) are included by the API. */
export const BOOK_DOMAINS = ['kyobobook.co.kr', 'aladin.co.kr', 'yes24.com'] as const;
export const SEARCH_MAX_TOKENS = 6_000;
export const SEARCH_TIMEOUT_MS = 60_000;
export const MAX_CONTINUATIONS = 2;

export const WEB_SEARCH_TOOL: BetaWebSearchTool20260318 = {
  type: 'web_search_20260318',
  name: 'web_search',
  max_uses: 3,
  allowed_domains: [...BOOK_DOMAINS],
  allowed_callers: ['direct'],
  // A constant, never read from the device.
  user_location: { type: 'approximate', country: 'KR', timezone: 'Asia/Seoul' },
};

export interface SearchReply {
  /** Content blocks of every turn, in order (a `pause_turn` continuation adds its own). */
  blocks: unknown[];
  model: AiModelId;
  servedBy: string;
  usage: AiUsage;
}

export function searchBody(system: string, messages: BetaMessageParam[]) {
  return {
    model: BOOK_SEARCH_MODEL,
    max_tokens: SEARCH_MAX_TOKENS,
    system,
    messages,
    tools: [WEB_SEARCH_TOOL],
    output_config: { effort: 'low' as const },
  };
}

const addUsage = (a: AiUsage, b: AiUsage): AiUsage => {
  const sum = (x?: number, y?: number) => (x ?? 0) + (y ?? 0);
  const out: AiUsage = { input: a.input + b.input, output: a.output + b.output };
  if (sum(a.cacheReadTokens, b.cacheReadTokens) > 0) out.cacheReadTokens = sum(a.cacheReadTokens, b.cacheReadTokens);
  if (sum(a.cacheCreationTokens, b.cacheCreationTokens) > 0) out.cacheCreationTokens = sum(a.cacheCreationTokens, b.cacheCreationTokens);
  if (sum(a.webSearches, b.webSearches) > 0) out.webSearches = sum(a.webSearches, b.webSearches);
  return out;
};

/** A 400 saying web search is off for the organization gets its own flag, so the screen can say where to turn it on. */
export const WEB_SEARCH_DISABLED = 'web_search_disabled';

async function searchError(error: unknown, signal?: AbortSignal): Promise<AiError> {
  const failure = await toAiError(error, signal);
  if (failure.kind === 'bad_request' && failure.detail && /web search/i.test(failure.detail)) {
    return new AiError('bad_request', `${WEB_SEARCH_DISABLED} · ${failure.detail}`);
  }
  return failure;
}

/**
 * Sends `user` (the only owner text that leaves the phone) and returns every content block. Throws AiError.
 * Each request has its own 60 s timeout and no SDK retries: every paid search is one explicit tap.
 */
export async function runSearchRequest(client: AnthropicClient, { system, user, signal }: {
  system: string; user: string; signal?: AbortSignal;
}): Promise<SearchReply> {
  const blocks: BetaContentBlock[] = [];
  // As documented: every paused response stays in `messages`, in order, one assistant message each, unchanged.
  const messages: BetaMessageParam[] = [{ role: 'user', content: user }];
  let usage: AiUsage = { input: 0, output: 0 };
  try {
    for (let turn = 0; ; turn++) {
      if (signal?.aborted) throw new AiError('cancelled');
      const response = await client.beta.messages.create(searchBody(system, [...messages]),
        { signal, timeout: SEARCH_TIMEOUT_MS, maxRetries: 0 });
      const content = Array.isArray(response.content) ? response.content : [];
      blocks.push(...content);
      messages.push({ role: 'assistant', content: content as unknown as BetaContentBlockParam[] });
      if (response.usage) usage = addUsage(usage, usageOf(response.usage));
      if (response.stop_reason === 'pause_turn' && turn < MAX_CONTINUATIONS && content.length) continue;
      if (response.stop_reason === 'refusal') {
        throw new AiError('refusal', `stop_reason refusal · ${response.stop_details?.category ?? 'category 없음'} · ${response.model}`);
      }
      if (response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded') {
        throw new AiError('max_tokens', `stop_reason ${response.stop_reason} · 출력 ${response.usage?.output_tokens ?? 0} 토큰`);
      }
      // end_turn, or still pause_turn after the last continuation: whatever lines arrived are parsed.
      return { blocks, model: BOOK_SEARCH_MODEL, servedBy: response.model, usage };
    }
  } catch (error) {
    throw await searchError(error, signal);
  }
}
