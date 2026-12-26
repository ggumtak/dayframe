import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import * as model from './liveNotificationModel.ts';

const source = readFileSync(new URL('./FocusLiveTopBar.tsx', import.meta.url), 'utf8');
const load = compileFunction(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText, ['require', 'exports']);

// Exercise the root notification bridge. The actual timer screen never mounts here.
function mount(sdk: number, running = false) {
  const calls = { pause: 0, dismiss: 0, show: 0, tick: 0 };
  const cleanups: (() => void)[] = [];
  let action: ((payload: unknown) => void) | undefined;
  let result: ((event: unknown) => void) | undefined;
  const ready = Promise.withResolvers<void>();
  const hydrated = { useHydrated: () => true };
  const bindings = {
    __esModule: true,
    ...model,
    default: {
      addListener(_: string, listener: typeof action) { action = listener; return { remove() { action = undefined; } }; },
      dismiss: () => { calls.dismiss++; }, show: () => { calls.show++; },
    },
    Platform: { OS: 'android', Version: sdk },
    restStore: { getWhenReady: () => ready.promise, get: () => null }, metaStore: hydrated, taskRun: hydrated,
    claimedAccountId: () => 'account', hasUnpublishedStart: () => false, keys: { focus: ['focus'] },
    queryClient: {
      getQueryData: () => [],
      getQueryCache: () => ({ subscribe(listener: typeof result) { result = listener; return () => { result = undefined; }; } }),
    },
    meditating: () => false, useFocusSessionModReady: () => true,
    useFocusStatus: () => ({
      running: running ? { id: 'timer', started_at: new Date().toISOString(), planned_seconds: 300 } : null,
      activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 }, isPaused: false, activeMode: 'timer',
      togglePause: () => { calls.pause++; },
    }),
    radius: {}, space: {}, elevation: {}, StyleSheet: { create: Object }, useTheme: () => ({ colors: { accent: '#ffffff' } }),
    registerAccountStoreReset() {}, jsx: (element: unknown) => element,
    useEffect(effect: () => (() => void) | void) { const off = effect(); if (off) cleanups.push(off); },
    useState: (value: unknown) => [value, () => { calls.tick++; }], useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn, useRef: (current: unknown) => ({ current }),
  };
  const bridge = {} as { FocusLiveNotificationBridge: () => () => void };
  load(() => bindings, bridge);
  bridge.FocusLiveNotificationBridge()();
  return {
    calls, ready, send: (value: unknown) => action?.(value),
    answered: () => result?.({ type: 'updated', action: { type: 'success' }, query: { queryKey: ['focus'] } }),
    remove() { cleanups.forEach(off => off()); },
  };
}

test('an empty native action cannot crash the bridge or prevent a subsequent pause', () => {
  const bridge = mount(34);
  for (const value of [null, undefined, {}, { action: 'unknown' }, { action: 'pause' }]) bridge.send(value);
  bridge.remove();
  bridge.send({ action: 'pause' });
  assert.equal(bridge.calls.pause, 1);
});

test('a late store read from an unmounted bridge cannot dismiss the next live notification', async () => {
  for (const unmount of [true, false]) {
    const bridge = mount(35);
    bridge.answered();
    if (unmount) bridge.remove();
    bridge.ready.resolve();
    await bridge.ready.promise;
    assert.equal(bridge.calls.dismiss, unmount ? 0 : 1);
    if (!unmount) bridge.remove();
  }
});

test('only the older Android layout with a progress bar needs periodic progress renders', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const sdk of [34, 35, 36, 37]) {
    const bridge = mount(sdk, true);
    t.mock.timers.tick(15_000);
    bridge.remove();
    t.mock.timers.tick(15_000);
    assert.deepEqual([bridge.calls.show, bridge.calls.tick], [1, sdk < 36 ? 1 : 0], 'API ' + sdk);
  }
});
