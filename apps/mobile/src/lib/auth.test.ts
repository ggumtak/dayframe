import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

// The real auth client of the app, with only the disk, the network and the phone replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const disk = new Map();
  export const slow = { ms: 0 };
  export default { getItem: async key => { if (slow.ms) await new Promise(done => setTimeout(done, slow.ms)); return disk.get(key) ?? null; }, setItem: async (key, value) => { disk.set(key, value); }, removeItem: async key => { disk.delete(key); } };
  export const AppState = { addEventListener() {} };
  export const env = { supabaseUrl: 'https://example.test', supabaseKey: 'key' };
`);
const { disk, slow } = await import(mock);
before(() => {
  const src = new URL('../', import.meta.url).href;
  registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (['@react-native-async-storage/async-storage', 'react-native', './env'].includes(name)) return { shortCircuit: true, url: mock };
    return next(name.startsWith('.') && !name.includes('.ts') ? name + '.ts' : name, context);
  } });
});

const KEY = 'dayframe-auth';
const session = (seconds: number, refresh_token = 'old') => ({ access_token: 'a.b.c', refresh_token, token_type: 'bearer', expires_in: 3600,
  expires_at: Math.round(Date.now() / 1000) + seconds, user: { id: 'me' } });
let runs = 0;
/** The app's auth module as a new start of the app loads it. `answer` is what the server says to each renewal. */
async function start(answer: () => Promise<Response>) {
  let asked = 0;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://example.test/auth/v1/token?grant_type=refresh_token');
    asked++;
    return answer();
  };
  const module: typeof import('./auth.ts') = await import('./auth.ts?' + ++runs);
  const events: string[] = [];
  module.auth.onAuthStateChange((event) => { events.push(event); });
  await module.auth.stopAutoRefresh();
  return { ...module, events, asked: () => asked };
}
const says = (status: number, body: object | string = '') => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };
beforeEach(() => {
  disk.clear();
  disk.set(KEY, JSON.stringify(session(-60)));
  for (const name of ['warn', 'error'] as const) console[name] = () => {};
});

for (const [name, answer] of Object.entries({
  408: says(408), 425: says(425, { code: 425 }), 429: says(429, { code: 429, error_code: 'over_request_rate_limit', msg: 'x' }), 500: says(500), 503: says(503, '<html>'), 507: says(507),
  'no network': async () => { throw new TypeError('Network request failed'); },
})) {
  test('an old session outlives a renewal the server could not see to: ' + name, async () => {
    let now = answer;
    const { renewed, accessToken, events } = await start(() => now());
    // Before the client tries again by itself, which it does for half a minute.
    await renewed();
    assert.deepEqual([JSON.parse(disk.get(KEY)).refresh_token, events], ['old', []]);
    // The next good answer renews it.
    now = says(200, session(3600, 'new'));
    assert.equal(await accessToken('me'), 'a.b.c');
    assert.equal(JSON.parse(disk.get(KEY)).refresh_token, 'new');
    assert.ok(!events.includes('SIGNED_OUT'));
  });
}

for (const [status, code] of [[400, 'refresh_token_not_found'], [400, 'refresh_token_already_used'], [400, 'invalid_grant'], [403, 'session_expired']] as const) {
  test('a session the server refuses ends, and that is known once `renewed` resolves: ' + code, async () => {
    const { renewed, accessToken, events } = await start(says(status, { code: status, error_code: code, msg: 'Invalid Refresh Token' }));
    await renewed();
    assert.equal(disk.has(KEY), false);
    await settle();
    assert.ok(events.includes('SIGNED_OUT'));
    assert.equal(await accessToken(), null);
  });
}

const offline = async () => { throw new TypeError('Network request failed'); };
const without = (...fields: string[]) => {
  const stored: Record<string, unknown> = session(3600);
  for (const field of fields) delete stored[field];
  return JSON.stringify(stored);
};
for (const [name, raw] of Object.entries({
  'no end': without('expires_at'), 'no access token': without('access_token'), 'no user': without('user'),
  'a blank user': JSON.stringify({ ...session(3600), user: { id: ' ' } }), 'an end that is no number': JSON.stringify({ ...session(3600), expires_at: null }),
  'an end of zero': JSON.stringify({ ...session(3600), expires_at: 0 }),
})) {
  test('a stored session with a gap is kept as it is until the server is asked: ' + name, async () => {
    disk.set(KEY, raw);
    let now: () => Promise<Response> = offline;
    const { renewed, accessToken, events } = await start(() => now());
    await renewed();
    assert.deepEqual([disk.get(KEY), events], [raw, []]);
    now = says(200, session(3600, 'new'));
    assert.equal(await accessToken('me'), 'a.b.c');
    assert.equal(JSON.parse(disk.get(KEY)).refresh_token, 'new');
    assert.ok(!events.includes('SIGNED_OUT'));
  });
  test('a session with a gap outlasts a long time offline: ' + name, async (t) => {
    disk.set(KEY, raw);
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
    /** Lets the clock run on for so many seconds, with everything that waits for it. */
    const pass = async (seconds: number) => { for (let i = 0; i < seconds * 2; i++) { t.mock.timers.tick(500); await settle(); } };
    let now: () => Promise<Response> = offline;
    const { accessToken, events, asked } = await start(() => now());
    await pass(40);
    const given = asked();
    assert.ok(given > 3, 'the client has tried and given up');
    // Never a token that is none: the server would turn it away, and the app would take that for a sign-out.
    const answer = async () => { const token = accessToken('me').then((value) => 'token:' + value, (error) => error.name); await pass(40); return token; };
    assert.equal(await answer(), 'AuthUnreachable');
    now = says(200, session(3600, 'new'));
    await pass(70);
    assert.equal(await answer(), 'token:a.b.c');
    assert.equal(JSON.parse(disk.get(KEY)).refresh_token, 'new');
    assert.ok(!events.includes('SIGNED_OUT'));
  });
  test('the server still ends a session with a gap: ' + name, async () => {
    disk.set(KEY, raw);
    const { renewed, events } = await start(says(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'x' }));
    await renewed();
    await settle();
    assert.deepEqual([disk.has(KEY), events.includes('SIGNED_OUT')], [false, true]);
  });
}

for (const [name, raw] of Object.entries({ 'no refresh token': without('refresh_token'), 'a blank one': JSON.stringify(session(-60, '')), 'no JSON': '{"access', 'an empty row': '' })) {
  test('what the server cannot be asked about is no session, and stays where it is: ' + name, async () => {
    disk.set(KEY, raw);
    const { renewed, accessToken, events, asked } = await start(says(400));
    await renewed();
    assert.equal(await accessToken(), null);
    await settle();
    assert.deepEqual([asked(), disk.get(KEY), events], [0, raw, ['INITIAL_SESSION']]);
  });
}

test('a start that has not yet read the session is waited for', async () => {
  slow.ms = 5;
  try {
    const { renewed } = await start(says(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'x' }));
    await renewed();
    assert.equal(disk.has(KEY), false);
  } finally { slow.ms = 0; }
});

test('nothing is waited for while the session is good, also in a runtime that has long started', async () => {
  disk.set(KEY, JSON.stringify(session(3600)));
  const { renewed, accessToken, asked } = await start(says(400));
  await renewed();
  assert.deepEqual([asked(), await accessToken('me')], [0, 'a.b.c']);
});

test('a renewal asked for later is waited for too, by all who wait at once', async () => {
  disk.set(KEY, JSON.stringify(session(3600)));
  let answer = () => {};
  const { renewed, accessToken, asked } = await start(async () => {
    await new Promise<void>((resolve) => { answer = resolve; });
    return says(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'x' })();
  });
  await renewed();
  disk.set(KEY, JSON.stringify(session(-60)));
  void accessToken();
  await settle();
  let over = 0;
  const waiting = [renewed(), renewed()].map((one) => one.then(() => { over++; }));
  await settle();
  assert.deepEqual([asked(), over], [1, 0]);
  answer();
  await Promise.all(waiting);
  assert.equal(disk.has(KEY), false);
});
