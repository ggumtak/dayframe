// The project's Supabase as the update scripts call it, with the service role key.

/**
 * Paths are relative to the project's URL. A request that hangs fails after two minutes, and none follows a
 * redirect: the key must not reach another address.
 */
export function service(supabaseUrl, key) {
  // fetch would repeat an unusable header value, which is the key, in its error.
  if (!/^[\w.-]+$/.test(key)) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not a key');
  const base = supabaseUrl.replace(/\/+$/, '');
  return (path, init = {}) => fetch(base + path, {
    ...init, headers: { apikey: key, Authorization: 'Bearer ' + key, ...init.headers }, signal: AbortSignal.timeout(120_000),
    redirect: 'error',
  });
}

export async function failed(response, what) {
  // Supabase error bodies name the problem; they never echo the key.
  return new Error(`${what}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
}

/** What the manifest endpoint answers a phone of this platform and runtime. */
export async function askManifest(updateUrl, platform, runtime) {
  const response = await fetch(updateUrl, {
    headers: { 'expo-platform': platform, 'expo-runtime-version': runtime, 'expo-protocol-version': '1', accept: 'multipart/mixed' },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, body: await response.text() };
}
