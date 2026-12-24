import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('record sync polls every 2 minutes when idle, but edits, foreground and reconnect sync at once', async t => {
  const state = { idle: null as null | (() => void), stop: null as null | (() => void), restoring: false, front: 'active', exchanges: 0, retries: 0, offline: false, edit: null as null | (() => void), focus: null as null | ((s: string) => void), online: null as null | ((v: boolean) => void) };
  (globalThis as Record<string, unknown>).__recordSyncTest = state;
  const shared = 'const s = globalThis.__recordSyncTest;';
  const mocks = new Map([
    ['react', `${shared} export const useEffect = fn => { const stop = fn(); if (stop) s.stop = stop; }; export const useRef = current => ({ current }); export const useSyncExternalStore = (_s, get) => get();`],
    ['react-native', `${shared} export const AppState = { get currentState() { return s.front; },
      addEventListener: (_e, fn) => { s.focus = fn; return { remove() {} }; } };`],
    ['@tanstack/react-query', `${shared} export const useIsRestoring = () => s.restoring; export const onlineManager = { isOnline: () => !s.offline,
      subscribe: fn => { s.online = fn; return () => {}; } };`],
    ['@/features/widget/render', 'export const redrawWidgets = async () => {};'],
    ['@/lib/auth', 'export const auth = {};'],
    ['@/lib/env', 'export const env = {};'],
    ['./http', 'export const syncFetchJson = async () => [];'],
    ['./storage', `${shared}
      export const exchangeRecords = async () => { s.exchanges += 1; return false; };
      export const onRecordChange = () => () => {};
      export const onRecordEdit = fn => { s.edit = fn; return () => {}; };
      export const reloadWidgetRecord = async () => {};
      export const retryFailedSaves = async () => { s.retries += 1; };`],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    return next(specifier, context);
  } });
  t.after(() => {
    hooks.deregister();
    delete (globalThis as Record<string, unknown>).__recordSyncTest;
  });
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const { IDLE_SYNC_MS, useRecordSync } = await import('./useRecordSync.ts');
  assert.equal(IDLE_SYNC_MS, 120_000);

  useRecordSync('owner');
  await settle();
  assert.equal(state.exchanges, 1);
  t.mock.timers.tick(15_000);
  await settle();
  assert.equal(state.exchanges, 1, 'no 15 s idle poll');
  t.mock.timers.tick(IDLE_SYNC_MS - 15_000);
  await settle();
  assert.equal(state.exchanges, 2);

  state.edit!();
  t.mock.timers.tick(450);
  await settle();
  assert.equal(state.exchanges, 3, 'an edit syncs after its short debounce');
  state.focus!('active');
  await settle();
  await settle();
  assert.equal(state.exchanges, 4, 'coming to the front syncs');
  state.online!(true);
  await settle();
  assert.equal(state.exchanges, 5, 'reconnecting syncs');

  // No exchange runs here to try a failed save again.
  assert.equal(state.retries, 0);
  state.focus!('background');
  assert.equal(state.retries, 1);
  state.offline = true;
  t.mock.timers.tick(IDLE_SYNC_MS);
  await settle();
  assert.deepEqual([state.exchanges, state.retries], [5, 2]);
  state.stop!();

  // On a start the first exchange waits for the first screen.
  const world = globalThis as Record<string, unknown>;
  world.requestIdleCallback = (fn: () => void) => { state.idle = fn; return 1; };
  world.cancelIdleCallback = () => { state.idle = null; };
  t.after(() => { delete world.requestIdleCallback; delete world.cancelIdleCallback; });
  const useStart = (offline = false) => {
    Object.assign(state, { offline, idle: null, stop: null, front: 'active', exchanges: 0 });
    useRecordSync('owner');
  };
  state.restoring = true;
  useStart();
  assert.equal(state.idle, null, 'the saved lists are read first');
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(state.exchanges, 0);
  state.retries = 0;
  state.front = 'background';
  state.focus!('background');
  await settle();
  assert.deepEqual([state.exchanges, state.retries], [1, 1], 'closed meanwhile, what waits still goes out');
  state.stop!();
  state.restoring = false;

  useStart();
  t.mock.timers.tick(3000);
  await settle();
  assert.deepEqual([state.exchanges, state.idle], [1, null], 'never idle, it starts after 3 seconds');
  state.stop!();

  useStart(true);
  state.offline = false;
  state.online!(true);
  state.focus!('active');
  await settle();
  await settle();
  assert.equal(state.exchanges, 0, 'the first word from the network or the front does not start it early');
  state.idle!();
  await settle();
  assert.equal(state.exchanges, 1);
  state.online!(true);
  await settle();
  assert.equal(state.exchanges, 2, 'later ones sync at once again');
  state.stop!();

  useStart();
  state.front = 'background';
  state.focus!('background');
  await settle();
  assert.deepEqual([state.exchanges, state.idle], [1, null], 'closed before that, it runs on the way out, once');
  state.focus!('background');
  await settle();
  assert.equal(state.exchanges, 1);
  state.stop!();

  useStart();
  state.edit!();
  t.mock.timers.tick(450);
  await settle();
  assert.equal(state.exchanges, 1, 'an edit does not wait for it');
  t.mock.timers.tick(5000);
  await settle();
  assert.deepEqual([state.exchanges, state.idle], [1, null], 'and takes its place');
  state.stop!();

  useStart();
  state.stop!();
  t.mock.timers.tick(5000);
  await settle();
  assert.deepEqual([state.exchanges, state.idle], [0, null], 'signing out takes it back');
});
