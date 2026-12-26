import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { copy, importError, targetReason } from './copy.ts';
import { fadeMinutes } from '../../../../../packages/shared/meditation.ts';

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
    assert.equal(m.meditating(), false); // Buttons on a running focus notification still work.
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
    assert.equal(m.meditating(), true);
    // A late reply for the previous account is dropped.
    native.call = async () => { await m.detachMeditation('', false); return idle('a'); };
    await assert.rejects(m.invoke('b', 'snapshot'), /Detached/);
    assert.equal(m.snapshot()?.owner, 'b');
    assert.deepEqual(calls, ['b attach']);
  } finally { hooks.deregister(); }
});

test('preview cleanup is safe on a missing or shutting down native player', async () => {
  const module = 'data:text/javascript,export const player = {}; export const requireOptionalNativeModule = () => player;';
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.endsWith('/meditation-audio/index.ts') && s === 'expo'
      ? { shortCircuit: true, url: module }
      : next(s, ctx) });
  try {
    const { player } = await import(module);
    const { audio } = await import('../../../modules/meditation-audio/index.ts');
    let called = 0;
    player.stopPreview = async () => { called++; throw new Error('closed'); };
    await audio.stopPreview();
    assert.equal(called, 1);
    delete player.stopPreview;
    await audio.stopPreview();
  } finally { hooks.deregister(); }
});

test('a delayed timer reservation cannot start or release a replacement after switching accounts', async () => {
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.includes('/meditation/transport.ts') ? { shortCircuit: true, url: mock } : next(s, ctx) });
  try {
    const { native } = await import(mock);
    const m: typeof import('./transport.ts') = await import('./transport.ts?late' as './transport.ts');
    const first = Promise.withResolvers<void>(), second = Promise.withResolvers<void>();
    native.call = async (owner: string, op: string) => {
      if (op === 'reserve') await (owner === 'a' ? first : second).promise;
      return { version: 1, owner, sequence: 1, pending: 0 };
    };
    const starts: string[] = [];
    await m.attach('a');
    const a = m.reserve('a', async () => { starts.push('a'); }).catch(() => {});
    await m.detachMeditation('a', false);
    await m.attach('b');
    const b = m.reserve('b', async () => { starts.push('b'); });
    first.resolve();
    await a;
    const stillReserved = m.occupied();
    second.resolve();
    await b;
    assert.deepEqual([starts, stillReserved, m.occupied()], [['b'], true, false]);
  } finally { hooks.deregister(); }
});

test('a missing native sequence cannot freeze all later playback updates', async () => {
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.includes('/meditation/transport.ts') ? { shortCircuit: true, url: mock } : next(s, ctx) });
  try {
    const { native } = await import(mock);
    const m: typeof import('./transport.ts') = await import('./transport.ts?missing' as './transport.ts');
    native.call = async () => ({ version: 1, owner: 'a', pending: 0 });
    await m.attach('a').catch(() => {});
    native.call = async () => ({ version: 1, owner: 'a', pending: 0, sequence: 2 });
    await m.attach('a');
    assert.equal(m.snapshot()?.sequence, 2);
  } finally { hooks.deregister(); }
});

test('a widget start that cannot begin always reports why, and never hides an error from the start itself', async () => {
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.includes('/meditation/transport.ts') ? { shortCircuit: true, url: mock } : next(s, ctx) });
  try {
    const { native, audio } = await import(mock);
    const m: typeof import('./transport.ts') = await import('./transport.ts?widget' as './transport.ts');
    let started = 0;
    const start = async () => { started++; };
    native.call = async () => ({});
    assert.equal(await m.widgetStart(async () => undefined, start), 'offline');
    assert.equal(await m.widgetStart(async () => { throw Error('network'); }, start), 'offline');
    native.call = async (_: string, op: string) => { if (op === 'reserve') throw Error('live'); return {}; };
    assert.equal(await m.widgetStart(async () => 'a', start), 'busy');
    assert.equal(started, 0);
    native.call = async () => ({});
    assert.equal(await m.widgetStart(async () => 'a', start), undefined);
    assert.equal(started, 1);
    await assert.rejects(m.widgetStart(async () => 'a', async () => { throw Error('start'); }), /start/);
    audio.available = false; // The web and older builds never ask for the account first.
    assert.equal(await m.widgetStart(async () => undefined, start), undefined);
    assert.equal(started, 2);
    audio.available = true;
  } finally { hooks.deregister(); }
});

test('the app and the player agree on how long the fade takes', () => {
  const root = new URL('../../../modules/meditation-audio/android/src/main/java/com/ggumtak/dayframe/meditation/Timeline.kt', import.meta.url);
  assert.match(readFileSync(root, 'utf8'), new RegExp('FADE_MINUTES = ' + fadeMinutes + '\\b'));
});

test('a file that was not added says why, and stopping it says nothing', () => {
  assert.deepEqual(['E_CANCELLED', 'E_PICK', 'E_LONG', 'E_FULL', 'E_IMPORT', undefined].map(importError),
    [undefined, undefined, copy.tooLong, copy.full, copy.invalid, copy.invalid]);
});

test('a habit that cannot be checked offline says so and does not ask to choose it again', () => {
  assert.equal(targetReason({ name: '명상하기', detail: copy.habitOffline }), '명상하기 · ' + copy.habitOffline);
  assert.equal(targetReason({ detail: copy.again }), copy.again + ' ' + copy.again);
  assert.equal(targetReason({ name: 'ㄱ', detail: '2026-12-22', overdue: true }), 'ㄱ · 2026-12-22 ' + copy.overdue);
});

test('the phone module answers every operation the app can send', () => {
  const root = new URL('../../../modules/meditation-audio/', import.meta.url);
  const union = /type Operation =([^;]+);/.exec(readFileSync(new URL('index.ts', root), 'utf8'))![1];
  const kotlin = readFileSync(new URL('android/src/main/java/com/ggumtak/dayframe/meditation/Transport.kt', root), 'utf8');
  const handled = new Set([...kotlin.matchAll(/^ {8}((?:"\w+",?)+) -> /gm)].flatMap(m => m[1].match(/\w+/g)!));
  handled.add('detach'); // Returns before the table.
  const operations = [...union.matchAll(/'(\w+)'/g)].map(m => m[1]);
  assert.ok(operations.length > 15);
  assert.deepEqual(operations.filter(op => !handled.has(op)), []);
});
