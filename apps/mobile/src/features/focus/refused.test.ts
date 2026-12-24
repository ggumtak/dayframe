import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export const EMPTY_SESSION_MOD = { id: '', pausedAt: null, pausedMs: 0, extraSeconds: 0 };
  export const focusSessionModReady = async () => state.mod;
  export const setFocusSessionMod = mod => { state.mod = mod; };
  export const markCut = id => { state.cut = id; };
  export const cancelAlert = async key => { state.cancelled.push(key); };
  export const showToast = text => { state.toast = text; };
`);
const { state } = await import(mock);
let refused: typeof import('./refused.ts');
before(async () => {
  const hooks = registerHooks({ resolve(name, context, next) {
    if (['@/lib/alerts', '@/lib/toast', './meta', './prefs'].includes(name)) return { shortCircuit: true, url: mock };
    return next(name === './model' ? './model.ts' : name, context);
  } });
  refused = await import('./refused.ts');
  hooks.deregister();
});

const MIN = 60_000;
const none = { id: '', pausedAt: null, pausedMs: 0, extraSeconds: 0 };
const session = (minutes: number, planned = 25) => ({ id: 's', started_at: new Date(Date.now() - minutes * MIN).toISOString(), planned_seconds: planned * 60 });
const minutes = async (item: ReturnType<typeof session>) => {
  const end = await refused.endRefused(item);
  return end && Math.round((Date.parse(end) - Date.parse(item.started_at)) / MIN);
};
beforeEach(() => Object.assign(state, { mod: none, cut: null, cancelled: [], toast: null }));

test('a refused session ends now with the time focused, never more than it was set to', async () => {
  assert.equal(await minutes(session(10)), 10);
  assert.equal(await minutes(session(90)), 25);
  assert.equal(await minutes(session(90, 480)), 90);
  assert.equal(await minutes(session(0.5)), null);
  state.mod = { id: 's', pausedAt: Date.now() - 4 * MIN, pausedMs: 3 * MIN, extraSeconds: 0 };
  assert.equal(await minutes(session(20)), 13);
  state.mod = { ...none, id: 's', extraSeconds: 600 };
  assert.equal(await minutes(session(90)), 35);
  state.mod = { ...none, id: 'another', pausedMs: 5 * MIN };
  assert.equal(await minutes(session(20)), 20);
});

test('only one cut short is no finished set, and its alerts and pause go', async () => {
  const short = session(10);
  state.mod = { ...none, id: 's', pausedMs: 1 };
  await refused.closeRefused(short, new Date().toISOString());
  assert.deepEqual([state.cut, state.cancelled, state.mod], ['s', ['focus', 'rest'], none]);
  refused.tellRefused(short, new Date().toISOString());
  assert.match(state.toast, /10분/);
  Object.assign(state, { mod: { ...none, id: 's', pausedMs: 1 }, cut: null, cancelled: [] });
  await refused.closeRefused(short, new Date().toISOString(), true);
  assert.deepEqual([state.cut, state.cancelled, state.mod], ['s', [], none]);
  state.cut = null;
  const whole = session(25);
  await refused.closeRefused(whole, new Date(Date.parse(whole.started_at) + 25 * MIN).toISOString());
  assert.equal(state.cut, null);
});
