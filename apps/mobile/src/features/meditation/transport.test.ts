import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const native = {}, toasts = [];
  export const audio = { available: true, call: async (owner, op, input) => native.call(owner, op, input) };
  export const useSyncExternalStore = () => {}, AppState = { currentState: 'active' }, uuid = () => 'id',
    showToast = text => toasts.push(text), copy = { busy: 'busy', error: 'error' };
`);

test('a phone that cannot open its meditation journal never locks other timers, sign-out or account switching', async () => {
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.endsWith('/meditation/transport.ts') ? { shortCircuit: true, url: mock } : next(s, ctx) });
  try {
    const { native } = await import(mock);
    const m = await import('./transport.ts');
    const idle = (owner: string) => ({ version: 1, owner, sequence: 1, pending: 0 });
    const calls: string[] = [];
    native.call = async () => { throw Error('unreadable'); };
    const opening = m.attach('a');
    assert.equal(m.occupied(), true); // Unknown until native answers.
    await assert.rejects(opening);
    assert.equal(m.occupied(), false);
    await m.detachMeditation('a', false);
    await assert.rejects(m.detachMeditation('a', true)); // An explicit erase must report what it could not remove.

    native.call = async (owner: string, op: string) => { calls.push(owner + ' ' + op); return idle(owner); };
    await m.attach('b');
    assert.equal(m.occupied(), false);
    native.call = async (owner: string) => ({ ...idle(owner), sequence: 2, live: { id: 'x', generation: 1 } });
    await m.invoke('b', 'snapshot');
    assert.equal(m.blockMeditation(), true);
    // A late reply for the previous account is dropped.
    native.call = async () => { await m.detachMeditation('', false); return idle('a'); };
    await assert.rejects(m.invoke('b', 'snapshot'), /Detached/);
    assert.equal(m.snapshot()?.owner, 'b');
    assert.deepEqual(calls, ['b attach']);
  } finally { hooks.deregister(); }
});
