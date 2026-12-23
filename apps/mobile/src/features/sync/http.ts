// Shared authenticated JSON fetch for record and preference sync, with per-request timeout and 401 refresh.
// Kept free of React Native so timeout and 401 retry behavior can be tested directly with node:test.

import { fetchText } from '../../lib/supabaseFetch.ts';

import { heardServerTime } from './serverTime.ts';

export const SYNC_REQUEST_TIMEOUT_MS = 20_000;

export interface SyncSession {
  access_token: string;
  user: { id: string };
}

export interface SyncFetchOptions {
  url: string;
  method: 'GET' | 'POST' | 'PUT';
  apikey: string;
  body?: string;
  accountId: string;
  signal: AbortSignal;
  timeoutMs?: number;
  errorLabel: string;
  getSession: () => Promise<{ data: { session: SyncSession | null } }>;
  refreshSession: () => Promise<{ data: { session: SyncSession | null } }>;
  fetchImpl?: typeof fetch;
}

async function sendOnce(
  fetchImpl: typeof fetch,
  url: string,
  init: Omit<RequestInit, 'signal'>,
  parentSignal: AbortSignal,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; text: string; date?: string | null }> {
  if (parentSignal.aborted) throw new Error('Sync request aborted');
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchText(url, { ...init, signal: controller.signal }, fetchImpl);
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Executes one account-bound sync HTTP request with an `AbortController` timeout and a single `401` token refresh retry.
 * Rejects immediately if the active session switches to a different account or the caller aborts.
 */
export async function syncFetchJson<T>(options: SyncFetchOptions): Promise<T> {
  const {
    url, method, apikey, body, accountId, signal,
    timeoutMs = SYNC_REQUEST_TIMEOUT_MS, errorLabel, getSession, refreshSession,
    fetchImpl = fetch,
  } = options;
  const { data } = await getSession();
  if (signal.aborted || data.session?.user.id !== accountId) throw new Error('Session changed');

  const requestWith = (token: string) => sendOnce(
    fetchImpl,
    url,
    {
      method,
      headers: {
        apikey,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body,
    },
    signal,
    timeoutMs,
  );

  let response = await requestWith(data.session.access_token);
  if (response.status === 401) {
    const { data: refreshed } = await refreshSession();
    if (signal.aborted || refreshed.session?.user.id !== accountId) throw new Error('Session changed');
    response = await requestWith(refreshed.session.access_token);
  }
  if (!response.ok) throw new Error(`${errorLabel} (${response.status})`);
  const result = (response.text ? JSON.parse(response.text) : undefined) as T;
  heardServerTime(response.date);
  return result;
}
