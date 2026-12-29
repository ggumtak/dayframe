import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthClient, isAuthRetryableFetchError } from '@supabase/auth-js';
import { AppState } from 'react-native';

import { env } from './env';
import { forAuthClient } from './storedSession';
import { authFetch, isRenewal } from './supabaseFetch';

export const AUTH_STORAGE_KEY = 'dayframe-auth';

let renewal: Promise<unknown> = Promise.resolve();
let asked = () => {};
const firstAsked = new Promise<void>((resolve) => { asked = resolve; });
const renewingFetch: typeof fetch = (input, init) => {
  const reply = authFetch(input, init);
  if (isRenewal(input)) {
    // With an answer the client still has to store or remove the session. Without one it tries again by itself.
    renewal = reply.then((response) => (response.status < 500 ? auth.getSession() : null)).catch(() => {});
    asked();
  }
  return reply;
};

/** Supabase Auth without the rest of the SDK: the app talks to its own REST API for data. */
export const auth = new AuthClient({
  url: (env.supabaseUrl || 'http://localhost') + '/auth/v1',
  headers: { apikey: env.supabaseKey, Authorization: 'Bearer ' + env.supabaseKey },
  fetch: renewingFetch,
  storageKey: AUTH_STORAGE_KEY,
  storage: {
    getItem: async (key) => {
      const raw = await AsyncStorage.getItem(key);
      return key === AUTH_STORAGE_KEY ? forAuthClient(raw) : raw;
    },
    setItem: (key, value) => AsyncStorage.setItem(key, value),
    removeItem: (key) => AsyncStorage.removeItem(key),
  },
  autoRefreshToken: true,
  persistSession: true,
  detectSessionInUrl: false,
});

// Token refresh timers only make sense while the app is in the foreground.
AppState.addEventListener('change', (state) => {
  if (state === 'active') void auth.startAutoRefresh();
  else void auth.stopAutoRefresh();
});

/** Resolves once the server has said whether an old session goes on, or could not be asked. At once if nothing is being renewed. */
export async function renewed(): Promise<void> {
  // A runtime that has just started may be about to ask.
  await Promise.race([auth.initialize(), firstAsked]);
  await renewal;
}

/** Thrown when the session could not be checked because the auth server was unreachable. */
export class AuthUnreachable extends Error {
  constructor() {
    super('The auth server could not be reached');
    this.name = 'AuthUnreachable';
  }
}

/**
 * A valid access token, refreshed first when it is close to expiry. Null means there is no session.
 * A refresh that fails for lack of a connection throws instead, so callers retry rather than sign out.
 * An account-bound transfer must stop if auth now belongs to a different user, including on a 401 retry.
 */
export async function accessToken(owner?: string): Promise<string | null> {
  const { data, error } = await auth.getSession();
  if (data.session) return owner === undefined || data.session.user.id === owner ? data.session.access_token : null;
  if (error && isAuthRetryableFetchError(error)) throw new AuthUnreachable();
  return null;
}

/** Forces a refresh after the API rejected a token. Same contract as `accessToken`. */
export async function refreshedToken(owner?: string): Promise<string | null> {
  const { data, error } = await auth.refreshSession();
  if (data.session) return owner === undefined || data.session.user.id === owner ? data.session.access_token : null;
  if (error && isAuthRetryableFetchError(error)) throw new AuthUnreachable();
  return null;
}

/** Korean copy for the Supabase Auth failures a user can act on. */
export function authMessage(error: { message?: string; code?: string; status?: number }): string {
  const code = error.code ?? '';
  const text = (error.message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || text.includes('invalid login')) return '이메일이나 비밀번호가 맞지 않아요.';
  if (code === 'email_not_confirmed' || text.includes('not confirmed')) return '이메일 인증이 필요해요. 받은 메일의 링크를 눌러 주세요.';
  if (code === 'user_already_exists' || text.includes('already registered')) return '이미 가입된 이메일이에요. 로그인해 주세요.';
  if (code === 'weak_password' || text.includes('password should')) return '비밀번호는 6자 이상이어야 해요.';
  if (code === 'over_email_send_rate_limit' || error.status === 429) return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
  if (code === 'validation_failed' || text.includes('invalid format')) return '이메일 형식을 확인해 주세요.';
  if (text.includes('network') || text.includes('fetch')) return '연결할 수 없어요. 인터넷 연결을 확인해 주세요.';
  return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
