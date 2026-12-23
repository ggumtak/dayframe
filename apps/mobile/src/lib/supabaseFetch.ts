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

/** Supabase Auth owns its response, including JSON decoding. */
export const authFetch: typeof fetch = (input, init) => exchange(input, init, fetch, response => response);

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
