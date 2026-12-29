import { requestLog } from '../features/diagnostics/requestLog.ts';
import type { ApiFailure } from './apiErrors.ts';

type Input = Parameters<typeof fetch>[0];

function record(input: Input, response: Response, code?: string) {
  try {
    const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
    requestLog.record(url, response, code);
  } catch { /* Never replace a request error with a logging error. */ }
}

/** One observation per HTTP attempt, before any session refresh. Only the caller reads the body. */
async function exchange<T extends { status: number; failure?: ApiFailure }>(
  input: Input, init: RequestInit | undefined, fetchImpl: typeof fetch,
  read: (response: Response) => T | Promise<T>,
): Promise<T> {
  let response: Response | undefined;
  try {
    response = await fetchImpl(input, init);
    const result = await read(response);
    if (!response.ok) record(input, response, result.failure?.code);
    return result;
  } catch (error) {
    try {
      // Includes interrupted body reads and transports that reject with a response attached.
      const received = response ?? (error as { response?: Response } | null)?.response;
      if (received) record(input, received, 'NETWORK');
    } catch { /* The original rejection must reach the caller. */ }
    throw error;
  }
}

/** The request that renews the session, by the address the auth client gives it. */
export const isRenewal = (input: Input) => typeof input === 'string' && input.includes('/token?grant_type=refresh_token');
/** The server is busy or restarting, which says nothing about the session. */
const passing = (status: number) => [408, 425, 429].includes(status) || status >= 500;

/**
 * Supabase Auth owns its response, including JSON decoding. Except that it takes some passing refusals of a renewal, like
 * 429, for the end of the session, and would remove it: it gets the one it tries again after.
 */
export const authFetch: typeof fetch = async (input, init) => {
  const response = await exchange(input, init, fetch, reply => reply);
  return isRenewal(input) && passing(response.status) ? new Response(null, { status: 503 }) : response;
};

export function fetchText(
  url: string, init: RequestInit, fetchImpl: typeof fetch,
  failure?: (status: number, text: string) => ApiFailure,
) {
  return exchange(url, init, fetchImpl, async response => {
    const text = response.status === 204 ? '' : await response.text();
    return {
      status: response.status, ok: response.ok, text, date: response.headers?.get('date'),
      failure: !response.ok && failure ? failure(response.status, text) : undefined,
    };
  });
}
