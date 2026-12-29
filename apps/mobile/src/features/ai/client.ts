// The one place the app talks to the Claude API. Every feature goes through runAi().
//
// - The SDK is imported inside the call, so it is not loaded (or parsed) while the app starts.
// - Requests are non-streaming (React Native's fetch cannot stream) and cancellable through `signal`.
// - Replies use structured outputs (`output_config.format`): forced tool use and assistant prefill are
//   rejected by these models. Thinking is always on; `output_config.effort` sets how much.
// - Opus 5.6 and Sonnet 5.6 send `fallbacks: "default"` (beta server-side-fallback-2026-07-01), so a request
//   their safety classifiers decline is retried on the model Anthropic recommends, inside the same call.
//   Haiku 5.5 has no server-side fallback. Neither could be tried against the live API when this was
//   written, so a 400 invalid_request_error on a request that sent them is retried once without them, and
//   the app stops sending them until it restarts (shouldRetryWithoutFallback in errors.ts).
// - The key is read from secure storage per request and handed only to the SDK, which sends it only to
//   api.anthropic.com. It is never logged. Errors carry a scrubbed one-line `detail` (status, error type,
//   the server's message, request id) for the "자세히" line, never the key or what was sent.
// - The one exception to structured outputs is runAiSearch() (책 찾기): a web-search request that answers in
//   plain text lines with citations, because `output_config.format` and citations do not go together. It
//   sends no `fallbacks` (the combination with web search was never tried live). See searchRequest.ts.
import { AiError, type AiErrorKind, describeInvalid, shouldRetryWithoutFallback } from './errors';
import { readKey } from './keyStore';
import { type AiEffort, type AiModelId, type AiUsage, hasServerFallback } from './models';
import { readAiPrefs } from './prefs';
import { CHECK_SYSTEM, CHECK_USER } from './prompts';
import type { AiSchema } from './schemas';
import { type AnthropicClient, errorType, loadSdk, toAiError, usageOf } from './sdk';
import { runSearchRequest, type SearchReply } from './searchRequest';

export type AiFeature =
  | 'ask'
  | 'organize'
  | 'plan'
  | 'breakdown'
  | 'review'
  | 'diaryPrompt'
  | 'diaryDictation'
  | 'mistakeOrganize'
  | 'mistakeMemoOrganize';

export interface AiResult<T> {
  data: T;
  /** The model that was asked (pricing is shown for it). */
  model: AiModelId;
  /** The model that answered; differs when a refusal fell back to another model. */
  servedBy: string;
  usage: AiUsage;
}

/** Room for adaptive thinking plus the JSON; a short list of steps needs less. Non-streaming stays well under the SDK timeout. */
const MAX_TOKENS: Record<AiFeature, number> = {
  ask: 16_000,
  organize: 16_000,
  plan: 16_000,
  breakdown: 8_000,
  review: 16_000,
  diaryPrompt: 4_000,
  diaryDictation: 16_000,
  mistakeOrganize: 12_000,
  mistakeMemoOrganize: 12_000,
};
const TIMEOUT_MS = 180_000;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const CACHE_MIN_CHARS = 1024;

let cachedClient: { key: string; client: AnthropicClient } | null = null;

async function clientFor(key: string): Promise<AnthropicClient> {
  if (cachedClient && cachedClient.key === key) return cachedClient.client;
  const { default: Anthropic } = await loadSdk();
  // dangerouslyAllowBrowser: React Native (and the web preview) look like a browser to the SDK. The key is
  // the device owner's own, typed on this device, and goes nowhere but Anthropic.
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: TIMEOUT_MS, logLevel: 'off' });
  cachedClient = { key, client };
  return client;
}

/** Set once the API refuses `fallbacks`; later requests in this app session go without it. */
let fallbackUnsupported = false;

async function modelAndKey(): Promise<{ key: string; model: AiModelId }> {
  const [key, prefs] = await Promise.all([readKey(), readAiPrefs()]);
  if (!key) throw new AiError('no_key');
  return { key, model: prefs.model };
}

export async function runAi<T>({ feature, system, user, userPrefix, schema, effort, signal, modelOverride }: {
  feature: AiFeature;
  system: string;
  user: string;
  /** Optional stable context block cached ephemerally across turns (e.g. workspace snapshot). */
  userPrefix?: string;
  schema: AiSchema<T>;
  effort: AiEffort;
  signal?: AbortSignal;
  /** Pin a specific Claude model regardless of the user's global default (e.g. Sonnet for mistake notes). */
  modelOverride?: AiModelId;
}): Promise<AiResult<T>> {
  const { key, model: preferredModel } = await modelAndKey();
  const model = modelOverride ?? preferredModel;
  try {
    const client = await clientFor(key);
    const systemParam = system.length >= CACHE_MIN_CHARS
      ? [{ type: 'text' as const, text: system, cache_control: { type: 'ephemeral' as const } }]
      : system;
    const userContent = userPrefix && userPrefix.length > 0
      ? [
        { type: 'text' as const, text: userPrefix, cache_control: { type: 'ephemeral' as const } },
        { type: 'text' as const, text: user },
      ]
      : user;
    const send = (withFallback: boolean) => {
      if (signal?.aborted) throw new AiError('cancelled');
      return client.beta.messages.create({
        model,
        max_tokens: MAX_TOKENS[feature],
        system: systemParam,
        messages: [{ role: 'user', content: userContent }],
        output_config: { effort, format: { type: 'json_schema', schema: schema.json } },
        ...(withFallback ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
      }, { signal });
    };
    const withFallback = hasServerFallback(model) && !fallbackUnsupported;
    let response;
    let note: string | undefined;
    try {
      response = await send(withFallback);
    } catch (error) {
      const { default: Anthropic } = await loadSdk();
      const status = error instanceof Anthropic.APIError ? error.status : undefined;
      const type = error instanceof Anthropic.APIError ? errorType(error) : undefined;
      if (!shouldRetryWithoutFallback({ sentFallback: withFallback, status, type, aborted: !!signal?.aborted })) throw error;
      // The fallback beta (or its combination with structured outputs) was refused: drop it for the rest of
      // this app session and ask once more, unchanged otherwise.
      fallbackUnsupported = true;
      note = 'fallbacks 없이 다시 보냄';
      try {
        response = await send(false);
      } catch (retryError) {
        throw await toAiError(retryError, signal, note);
      }
    }

    // stop_reason first: a refusal or a cut-off reply may not match the schema at all.
    if (response.stop_reason === 'refusal') {
      throw new AiError('refusal', `stop_reason refusal · ${response.stop_details?.category ?? 'category 없음'} · ${response.model}`);
    }
    if (response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded') {
      throw new AiError('max_tokens', `stop_reason ${response.stop_reason} · 출력 ${response.usage.output_tokens} 토큰`);
    }
    // New with 5.6 and not in the SDK's types yet: the reply does not fit the schema. Asking again usually helps.
    if ((response.stop_reason as string | null) === 'schema_enforcement_failed') {
      throw new AiError('invalid', `stop_reason schema_enforcement_failed · ${response.model}`);
    }
    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new AiError('invalid', `${describeInvalid(undefined, schema.rootKey)} · stop_reason ${response.stop_reason} · ${response.model}`);
    }
    const data = schema.parse(raw);
    if (data === null) throw new AiError('invalid', `${describeInvalid(raw, schema.rootKey)} · ${response.model}`);
    return { data, model, servedBy: response.model, usage: usageOf(response.usage) };
  } catch (error) {
    throw await toAiError(error, signal);
  }
}

/**
 * 책 찾기: one web-search request on the owner's own key, pinned to Sonnet 5.6 whatever the global model
 * preference. Only the system prompt and the user text the caller builds are sent (see bookSearch.ts).
 */
export async function runAiSearch({ system, user, signal }: {
  system: string; user: string; signal?: AbortSignal;
}): Promise<SearchReply> {
  try {
    const key = await readKey();
    if (!key) throw new AiError('no_key');
    return await runSearchRequest(await clientFor(key), { system, user, signal });
  } catch (error) {
    throw await toAiError(error, signal);
  }
}

export type CheckResult = { ok: true; model: AiModelId } | { ok: false; kind: AiErrorKind; detail: string | null };

/**
 * The "연결 확인" request: one tiny message to the chosen model, which proves the key is accepted, the
 * account has credit and the model is available. Costs a fraction of a cent.
 */
export async function checkConnection(signal?: AbortSignal): Promise<CheckResult> {
  try {
    const { key, model } = await modelAndKey();
    const client = await clientFor(key);
    await client.messages.create({
      model, max_tokens: 256, system: CHECK_SYSTEM, messages: [{ role: 'user', content: CHECK_USER }],
      output_config: { effort: 'low' },
    }, { signal });
    return { ok: true, model };
  } catch (error) {
    const failure = await toAiError(error, signal);
    return { ok: false, kind: failure.kind, detail: failure.detail };
  }
}
