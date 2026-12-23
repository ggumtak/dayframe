// Loading the SDK and turning what it returns or throws into the app's own types. No React Native imports:
// the web-search request (searchRequest.ts) uses it under node:test with a mocked fetch.
//
// The SDK is imported inside the call, so it is not loaded (or parsed) while the app starts.
import { AiError, classifyStatus, describeHttpFailure } from './errors.ts';
import type { AiUsage } from './models.ts';

export type Sdk = typeof import('@anthropic-ai/sdk');
export type AnthropicClient = InstanceType<Sdk['default']>;

let sdk: Promise<Sdk> | null = null;
export const loadSdk = () => (sdk ??= import('@anthropic-ai/sdk'));

export function errorType(error: { error?: unknown; type?: string | null }): string | undefined {
  const body = error.error as { error?: { type?: string } } | undefined;
  return body?.error?.type ?? error.type ?? undefined;
}

/** Turns anything the SDK throws into an AiError, from its typed classes. */
export async function toAiError(error: unknown, signal?: AbortSignal, note?: string): Promise<AiError> {
  const withNote = (detail: string) => (note ? `${detail} (${note})` : detail);
  if (error instanceof AiError) return error.detail && note ? new AiError(error.kind, withNote(error.detail)) : error;
  if (signal?.aborted) return new AiError('cancelled');
  const { default: Anthropic } = await loadSdk();
  if (error instanceof Anthropic.APIUserAbortError) return new AiError('cancelled');
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new AiError('timeout', withNote('시간 초과 (APIConnectionTimeoutError)'));
  if (error instanceof Anthropic.APIConnectionError) {
    return new AiError('offline', withNote(describeHttpFailure({ type: 'APIConnectionError', message: error.cause instanceof Error ? error.cause.message : null })));
  }
  if (error instanceof Anthropic.APIError) {
    const body = error.error as { error?: { message?: string; details?: { error_code?: string } }; request_id?: string } | undefined;
    const message = body?.error?.message;
    const detail = describeHttpFailure({
      status: error.status, type: errorType(error), message, requestId: error.requestID ?? body?.request_id,
    });
    return new AiError(classifyStatus(error.status, errorType(error), body?.error?.details?.error_code, message), withNote(detail));
  }
  return new AiError('server', withNote(describeHttpFailure({ type: error instanceof Error ? error.name : typeof error })));
}

export function usageOf(usage: {
  input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
}): AiUsage {
  const cacheCreationTokens = usage.cache_creation_input_tokens ?? 0;
  const cacheReadTokens = usage.cache_read_input_tokens ?? 0;
  const webSearches = usage.server_tool_use?.web_search_requests ?? 0;
  return {
    input: usage.input_tokens + cacheCreationTokens + cacheReadTokens,
    output: usage.output_tokens,
    ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
    ...(cacheCreationTokens > 0 ? { cacheCreationTokens } : {}),
    ...(webSearches > 0 ? { webSearches } : {}),
  };
}
