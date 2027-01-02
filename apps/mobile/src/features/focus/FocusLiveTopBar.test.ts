import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { act, createElement, type ReactElement } from 'react';
import ts from 'typescript';

const { createRoot } = createRequire(import.meta.url)('react-dom/client') as {
  createRoot(host: object): { render(element: ReactElement): void; unmount(): void };
};

// Hold the rest store open while a successful focus query reaches the mounted bridge.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  const noop = () => null;
  export const rest = Promise.withResolvers(), state = { dismissals: 0 };
  export default { dismiss() { state.dismissals++; }, addListener: () => ({ remove: noop }) };
  export const restStore = { get: noop, getWhenReady: () => rest.promise };
  export const keys = { focus: ['focus'] }, queryClient = {
    getQueryData: () => [],
    getQueryCache: () => ({ subscribe(fn) { state.listener = fn; return () => { state.listener = null; }; } }),
  };
  export const claimedAccountId = () => 'A', useFocusStatus = () => ({ activeMod: { extraSeconds: 0 } }), useTheme = () => ({ colors: {} });
  export const taskRun = { useHydrated: noop }, metaStore = { useHydrated: noop, useValue: () => ({ active: null }) };
  export const StyleSheet = { create: Object }, space = {}, radius = {}, elevation = {};
  export const liveNotificationSyncKey = () => 'none';
  export { noop as hasUnpublishedStart, noop as MeditationPill, noop as meditating, noop as useLiveId, noop as useMeditation,
    noop as router, noop as useSegments, noop as Pressable, noop as useWindowDimensions, noop as View, noop as Gesture,
    noop as GestureDetector, noop as cancelAnimation, noop as FadeIn, noop as FadeInUp, noop as FadeOut,
    noop as LinearTransition, noop as useAnimatedStyle, noop as useSharedValue, noop as withRepeat, noop as withSequence,
    noop as withSpring, noop as withTiming, noop as useSafeAreaInsets, noop as Circle, noop as Icon, noop as Txt,
    noop as formatDuration, noop as focusCatchUp, noop as haptic, noop as useLayout, noop as registerAccountStoreReset, noop as showToast,
    noop as SPRING_GENTLE, noop as SPRING_SNAPPY, noop as useMotion, noop as buildFocusLivePayload, noop as liveSession,
    noop as DISMISS_TARGET_BOTTOM_OFFSET, noop as DISMISS_TARGET_SIZE, noop as focusPillSessionKey, noop as isInsideDismissZone,
    noop as isPillDismissedForSession, noop as PILL_AUTO_COLLAPSE_MS, noop as shouldResetDismissedPill,
    noop as togglePillExpanded, noop as useFocusSessionModReady, noop as useFocusRuntime };
`);

test('a rest read finishing after unmount cannot dismiss the next timer notification', async t => {
  const file = new URL('./FocusLiveTopBar.tsx', import.meta.url);
  const hooks = registerHooks({
    resolve(name, context, next) {
      return context.parentURL === file.href && name !== 'react' && name !== 'react/jsx-runtime'
        ? { shortCircuit: true, url: mock } : next(name, context);
    },
    load(url, context, next) {
      if (url !== file.href) return next(url, context);
      const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    },
  });
  t.after(() => hooks.deregister());
  const { state, rest } = await import(mock);
  const { FocusLiveNotificationBridge } = await import('./FocusLiveTopBar.tsx');
  const win = { HTMLIFrameElement: class {} };
  const ownerDocument = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
  Object.assign(globalThis, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot({ nodeType: 1, ownerDocument, tagName: 'DIV', addEventListener() {} });
  await act(async () => root.render(createElement(FocusLiveNotificationBridge)));
  state.listener({ type: 'updated', action: { type: 'success' }, query: { queryKey: ['focus'] } });
  await act(async () => root.unmount());
  assert.equal(state.listener, null);
  const before = state.dismissals;
  rest.resolve();
  await rest.promise;
  assert.equal(state.dismissals, before);
});
