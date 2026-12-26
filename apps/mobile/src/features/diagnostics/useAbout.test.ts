import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const app = new Set(), cleanups = [], ticks = [], route = {};
  export const AppState = { currentState: 'active', addEventListener(_, fn) {
    app.add(fn);
    return { remove() { app.delete(fn); } };
  } };
  export const useEffect = run => cleanups.push(run()), useCallback = fn => fn,
    useFocusEffect = run => { route.blur = run(); }, useMemo = read => read(),
    useState = init => [init(), value => { if (typeof value === 'number') ticks.push(value); }];
  export default {};
  const noop = () => {};
  export { noop as showCopied, noop as showToast, noop as guardReport, noop as readChipStatus,
    noop as versionLines, noop as readErrorLog, noop as formatReport, noop as relativeTime, noop as requestLog };
  export const appInfo = () => ({}), useLastSync = () => null, useErrorLog = () => [], chipSummary = () => ({});
`);

test('settings clock sleeps in the background and on navigation away', async t => {
  const { app, cleanups, route, ticks, AppState } = await import(mock);
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.endsWith('/diagnostics/useAbout.ts') ? { shortCircuit: true, url: mock } : next(s, ctx) });
  t.after(() => hooks.deregister());
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 60_000 });
  const { useAbout } = await import('./useAbout.ts');
  const change = (state: string) => {
    AppState.currentState = state;
    for (const listener of app) listener(state);
  };
  useAbout();
  ticks.length = 0;
  t.mock.timers.tick(30_000);
  change('background');
  t.mock.timers.tick(90_000);
  const hidden = ticks.slice();
  change('active');
  t.mock.timers.tick(30_000);
  route.blur?.();
  const visible = ticks.slice();
  t.mock.timers.tick(90_000);
  for (const off of cleanups) off?.();
  assert.deepEqual({ hidden, visible, ticks, listeners: app.size }, {
    hidden: [90_000], visible: [90_000, 180_000, 210_000], ticks: [90_000, 180_000, 210_000], listeners: 0,
  });
});
