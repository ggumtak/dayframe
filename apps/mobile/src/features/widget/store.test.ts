import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { drainCaptures } from './capture.ts';
import { sendSavedFirst } from './items.ts';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const disk = { raw: null, reads: () => {}, writes: () => {} };
  export default {
    async getItem() { disk.reads(); return disk.raw; },
    async setItem(_, raw) { disk.writes(); disk.raw = raw; },
    async removeItem() { disk.writes(); disk.raw = null; },
  };
`);
const { disk } = await import(mock);
let store: typeof import('./store.ts');
before(async () => {
  const hooks = registerHooks({ resolve(name, context, next) {
    if (name === '@react-native-async-storage/async-storage') return { shortCircuit: true, url: mock };
    return next(name === './items' ? './items.ts' : name, context);
  } });
  try { store = await import('./store.ts'); } finally { hooks.deregister(); }
});
beforeEach(() => { Object.assign(disk, { raw: null, reads: () => {}, writes: () => {} }); });

const at = '2026-12-20T01:00:00.000Z';
// Exactly what app 3.6.0 stored.
const old = (id: string) => ({ id, text: '우유 ' + id, defaultDate: 'tomorrow', priority: 3, at });
const owned = (id: string, owner = 'A') => ({ ...old(id), owner });
const saved = () => JSON.parse(disk.raw ?? '[]') as ReturnType<typeof owned>[];
const failOnce = () => { disk.reads = () => { disk.reads = () => {}; throw new Error('SQLITE_BUSY'); }; };
const remove = (owner: string, ids: Set<string>) =>
  store.changePendingAdds(items => items.filter(item => item.owner !== owner || !ids.has(item.id)));

test('one failed read while an answered add is removed cannot erase the others', async () => {
  disk.raw = JSON.stringify([owned('first'), owned('second')]);
  await drainCaptures(async () => 'A', store.readPendingAdds, async item => {
    if (item.id === 'second') return 'retry';
    failOnce();
    return 'done';
  }, remove);
  assert.deepEqual(saved().map(item => item.id), ['first', 'second']);
  // The answered one is still there with the same id and is settled by the next drain.
  await drainCaptures(async () => 'A', store.readPendingAdds, async () => 'done', remove);
  assert.equal(disk.raw, null);
});

test('text that cannot be parsed is never overwritten by an edit, only by an explicit account clear', async () => {
  disk.raw = '[{"id":"cut';
  await store.changePendingAdds(() => []);
  await assert.rejects(store.changePendingAdds(items => [...items, owned('new')], true), SyntaxError);
  assert.equal(disk.raw, '[{"id":"cut');
  await store.clearPendingQuickAdds();
  assert.equal(disk.raw, null);
});

test('an add that cannot be saved is still sent once and never replaces the stored ones', async () => {
  disk.raw = JSON.stringify([owned('older')]);
  failOnce();
  const seen: boolean[] = [];
  await sendSavedFirst(owned('new'), edit => store.changePendingAdds(edit, true), async isSaved => {
    seen.push(isSaved);
    failOnce(); // and the removal after the answer fails too
    return 'done';
  });
  assert.deepEqual(seen, [false]);
  assert.deepEqual(saved().map(item => item.id), ['older']);
});

test('adds of app 3.6.0 are never sent unasked and outlive restarts, sign-out and another account', async () => {
  disk.raw = JSON.stringify([old('a'), owned('b')]);
  const sent: string[] = [];
  const drain = (owner: string) => drainCaptures(async () => owner, store.readPendingAdds,
    async item => { sent.push(owner + item.id); return 'done'; }, remove);
  await drain('A');
  assert.deepEqual(sent, ['Ab']);
  await store.changePendingAdds(items => [...items, owned('c')], true);
  await store.clearPendingQuickAdds();
  assert.deepEqual(saved(), [old('a')]);
  await drain('B');
  assert.deepEqual(sent, ['Ab']);
  assert.deepEqual((await store.unclaimedAdds()).map(item => item.id), ['a']);
});

test('a confirmed add keeps what was typed, belongs to that account and survives a lost reply', async () => {
  disk.raw = JSON.stringify([old('a'), old('later'), owned('b', 'B')]);
  await store.claimAdds('B', new Set(['a', 'b']));
  assert.deepEqual(saved(), [{ ...old('a'), owner: 'B' }, old('later'), owned('b', 'B')]);
  const sent: string[] = [];
  let lost = true;
  const drain = () => drainCaptures(async () => 'B', store.readPendingAdds, async item => {
    sent.push(item.id);
    if (!lost) return 'done';
    lost = false;
    return 'retry';
  }, remove);
  await drain();
  await drain();
  assert.deepEqual(sent, ['a', 'a', 'b']);
  assert.deepEqual(saved(), [old('later')]);
});

test('discarding removes only the asked-about adds and can be undone without doubling', async () => {
  disk.raw = JSON.stringify([old('a'), owned('b')]);
  const adds = await store.unclaimedAdds();
  await store.discardUnclaimedAdds(new Set(['a', 'b']));
  assert.deepEqual(saved(), [owned('b')]);
  await store.restoreUnclaimedAdds(adds);
  await store.restoreUnclaimedAdds(adds);
  assert.deepEqual(saved(), [old('a'), owned('b')]);
  // A failed save rejects, so the prompt stays and says so.
  disk.writes = () => { throw new Error('full'); };
  await assert.rejects(store.claimAdds('A', new Set(['a'])));
  assert.deepEqual(saved(), [old('a'), owned('b')]);
});
