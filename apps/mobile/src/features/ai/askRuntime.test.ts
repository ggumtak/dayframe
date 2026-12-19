import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('leaving the assistant aborts each running room and ignores a late result', async () => {
  const stubs = new Map([
    ['expo-router', 'export const router = {};'],
    ['@/lib/localStore', 'export function registerAccountStoreReset() {}'],
    ['@/lib/toast', 'export function showToast() { throw new Error("unexpected toast"); }'],
    ['./errors', 'export const AI_ERROR_TEXT = {}; export class AiError extends Error {}'],
    ['./routes', 'export const AI_ROUTES = {};'],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const stub = stubs.get(specifier);
    return stub ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) } : next(specifier, context);
  } });
  try {
    const runtime = await import('./askRuntime.ts');
    const scope = new AbortController();
    let stopped = 0;
    let applied = 0;
    const start = (roomId: string) => runtime.runAskInBackground({
      roomId, signal: scope.signal, text: 'A', previewOnly: true,
      execute: signal => new Promise(resolve => signal.addEventListener('abort', () => {
        stopped++;
        resolve({} as never);
      }, { once: true })),
      onFinish: () => { applied++; },
    });
    const runs = [start('a'), start('b')];
    assert.equal(runtime.getAskGlobalSummary().activeCount, 2);
    scope.abort();
    assert.deepEqual(await Promise.all(runs), [null, null]);
    assert.equal(stopped, 2);
    assert.equal(await start('c'), null);
    assert.equal(applied, 0);
    assert.equal(runtime.getAskGlobalSummary().activeCount, 0);
  } finally { hooks.deregister(); }
});
