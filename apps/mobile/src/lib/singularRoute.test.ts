import assert from 'node:assert/strict';
import test from 'node:test';

import { reopenSingular } from './singularRoute.ts';

type Route = { key: string; name: string; params?: object };
type Args = Parameters<ReturnType<typeof reopenSingular>['getStateForAction'] & object>;
const seen: { index: number; routes: Route[] }[] = [];
const router = reopenSingular({ getStateForAction: (state: never) => { seen.push(state); return null; } } as never);
const ask = (names: string[], type: string, name: string, index = names.length - 1) => {
  const state = { index, routes: names.map((n, i) => ({ key: n + i, name: n })) };
  router.getStateForAction!(...[state, { type, payload: { name } }, { routeGetIdList: { capture: () => 'capture' } }] as unknown as Args);
  const got = seen.pop()!;
  return { same: got === (state as unknown), index: got.index, keys: got.routes.map(route => route.key) };
};

test('a covered singular screen goes, so that a new one opens', () => {
  for (const type of ['PUSH', 'NAVIGATE'])
    assert.deepEqual(ask(['tabs', 'capture', 'lock'], type, 'capture'), { same: false, index: 1, keys: ['tabs0', 'lock2'] });
});

test('on top, absent, preloaded or any other screen: left to the router', () => {
  assert.equal(ask(['tabs', 'lock', 'capture'], 'PUSH', 'capture').same, true);
  assert.equal(ask(['tabs', 'lock'], 'PUSH', 'capture').same, true);
  assert.equal(ask(['tabs', 'lock', 'capture'], 'PUSH', 'capture', 1).same, true);
  assert.equal(ask(['tabs', 'lock', 'tabs'], 'PUSH', 'lock').same, true);
  assert.equal(ask(['tabs', 'capture', 'lock'], 'POP_TO', 'capture').same, true);
});
