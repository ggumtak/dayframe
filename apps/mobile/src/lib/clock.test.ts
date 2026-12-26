import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const app = new Set(), AppState = { currentState: 'active',
    addEventListener(_, listener) { app.add(listener); return { remove: () => app.delete(listener) }; } };
  export const useSyncExternalStore = subscribe => subscribe(() => changes.push(Date.now())), changes = [];
  export const useMemo = () => {}, useCallback = () => {}, deviceTimeZone = () => 'UTC';
  export const Temporal = {}, logicalToday = () => {};
`);

test('the shared minute clock stops during headless work, catches up on resume and releases the last listener', async t => {
  const { app, AppState, changes } = await import(mock);
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.endsWith('/lib/clock.ts') ? { shortCircuit: true, url: mock } : next(s, ctx) });
  t.after(() => hooks.deregister());
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 60_000 });
  const { useMinute } = await import('./clock.ts');
  const subscribe = useMinute as unknown as () => () => void;
  const change = (state: string) => {
    AppState.currentState = state;
    for (const listener of app) listener(state);
  };
  const first = subscribe();
  change('background');
  const second = subscribe();
  assert.equal(app.size, 1);
  t.mock.timers.tick(120_000);
  assert.deepEqual(changes, []);
  change('active');
  assert.deepEqual(changes, [180_000, 180_000]);
  first();
  t.mock.timers.tick(60_000);
  assert.equal(changes.length, 3);
  second();
  assert.equal(app.size, 0);
  change('background');
  const last = subscribe();
  t.mock.timers.tick(60_000);
  assert.equal(changes.length, 3);
  last();
  assert.equal(app.size, 0);
});
