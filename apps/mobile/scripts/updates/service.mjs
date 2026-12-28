// The project's Supabase as the update scripts call it, with the service role key.

/** Paths are relative to the project's URL. A request that hangs fails after two minutes. */
export function service(supabaseUrl, key) {
  const base = supabaseUrl.replace(/\/+$/, '');
  return (path, init = {}) => fetch(base + path, {
    ...init, headers: { apikey: key, Authorization: 'Bearer ' + key, ...init.headers }, signal: AbortSignal.timeout(120_000),
  });
}

export async function failed(response, what) {
  // Supabase error bodies name the problem; they never echo the key.
  return new Error(`${what}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
}
