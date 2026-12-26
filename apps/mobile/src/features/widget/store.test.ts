import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { drainCaptures } from './capture.ts';
import { sendSavedFirst } from './items.ts';
import type { PendingQuickAdd } from './store.ts';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const disk = { raw: null, aside: null, reads: () => {}, writes: () => {} };
  const slot = key => key.endsWith('/unreadable') ? 'aside' : 'raw';
  export default {
    async getItem(key) { disk.reads(); return disk[slot(key)]; },
    async setItem(key, raw) { disk.writes(); disk[slot(key)] = raw; },
    async removeItem(key) { disk.writes(); disk[slot(key)] = null; },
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
beforeEach(() => { Object.assign(disk, { raw: null, aside: null, reads: () => {}, writes: () => {} }); });

const at = '2026-12-20T01:00:00.000Z';
// Exactly what app 3.6.0 stored.
const old = (id: string) => ({ id, text: '우유 ' + id, defaultDate: 'tomorrow', priority: 3, at });
const owned = (id: string, owner = 'A') => ({ ...old(id), owner });
const saved = () => JSON.parse(disk.raw ?? '[]') as ReturnType<typeof owned>[];
const failOnce = () => { disk.reads = () => { disk.reads = () => {}; throw new Error('SQLITE_BUSY'); }; };
const remove = (owner: string, ids: Set<string>) =>
  store.changePendingAdds(items => items.filter(item => item.owner !== owner || !ids.has(item.id)));

test('a missing task in a snapshot leaves the neighboring tasks and signed-in state intact', async () => {
  const first = { id: 'first' }, last = { id: 'last' };
  disk.raw = JSON.stringify({ signedIn: true, tasks: [first, null, last] });
  assert.deepEqual(await store.readSnapshot(), { signedIn: true, tasks: [first, last] });
});

test('an unreadable task list does not hide a saved habit', async () => {
  const habits = [{ id: 'read' }];
  disk.raw = JSON.stringify({ signedIn: true, tasks: null, habits });
  assert.deepEqual(await store.readSnapshot(), { signedIn: true, tasks: [], habits });
});

test('settling a valid add keeps an incomplete row on disk without blocking new adds', async () => {
  const broken = { id: 'second', owner: 'A', text: 'recover me', defaultDate: 'today' };
  disk.raw = JSON.stringify([owned('first'), broken]);
  await remove('A', new Set(['first']));
  assert.deepEqual(saved(), [broken]);
  await store.changePendingAdds(items => [...items, owned('third')], true);
  assert.deepEqual(await store.readPendingAdds(), [owned('third')]);
  assert.deepEqual(saved().find(item => item.id === 'second'), broken);
});

test('sign-out counts an incomplete owned task and leaves an incomplete unclaimed draft on disk', async () => {
  const mine = { ...owned('mine'), at: undefined };
  const legacy = { id: 'legacy', text: 'draft', defaultDate: 'today' };
  disk.raw = JSON.stringify([mine, legacy, owned('valid')]);
  assert.deepEqual(await store.unsentAdds('A'), ['mine', 'valid']);
  await store.clearPendingQuickAdds();
  assert.deepEqual(saved(), [legacy]);
});

test('a bad timestamp cannot discard a queued task or prevent sending the next one', async () => {
  const broken = { ...owned('first'), at: 'invalid' };
  disk.raw = JSON.stringify([broken, owned('second')]);
  const sent: string[] = [];
  await drainCaptures(async () => 'A', store.readPendingAdds, async item => {
    sent.push(item.id);
    return 'done';
  }, remove);
  assert.deepEqual([sent, saved()], [['second'], [broken]]);
});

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

test('text that cannot be parsed is kept aside before a new add is saved, until an explicit account clear', async () => {
  const cut = '[{"id":"cut';
  disk.raw = cut;
  await store.changePendingAdds(() => []);
  assert.equal(disk.raw, cut);
  const add = () => store.changePendingAdds(items => [...items, owned('new')], true);
  // Not even then while the copy cannot be made.
  disk.writes = () => { throw new Error('full'); };
  await assert.rejects(add());
  assert.equal(disk.raw, cut);
  disk.writes = () => {};
  await add();
  assert.deepEqual([disk.aside, saved()], [cut, [owned('new')]]);
  disk.raw = 'x' + cut;
  await add();
  assert.deepEqual([disk.aside, saved()], [cut + '\nx' + cut, [owned('new')]]);
  await store.clearPendingQuickAdds();
  assert.deepEqual([disk.raw, disk.aside], [null, null]);
});

test('a sign-out counts the adds it would erase, and a queue it cannot read is not an empty one', async () => {
  disk.raw = JSON.stringify([old('typed signed out'), owned('mine'), { ...owned('sent'), created: true, remainingTags: [] },
    { ...owned('its tag is not'), created: true, remainingTags: ['home'] }, owned('theirs', 'B')]);
  assert.equal((await store.unsentAdds('A')).length, 2);
  failOnce();
  await assert.rejects(store.unsentAdds('A'), /SQLITE_BUSY/);
  disk.raw = '[{"id":"cut';
  await assert.rejects(store.unsentAdds('A'), SyntaxError);
  await store.changePendingAdds(items => [...items, owned('new')], true);
  await assert.rejects(store.unsentAdds('A'), SyntaxError);
  await store.clearPendingQuickAdds();
  assert.deepEqual(await store.unsentAdds('A'), []);
});

test('an add that cannot be saved is still sent once and never replaces the stored ones', async () => {
  disk.raw = JSON.stringify([owned('older')]);
  failOnce();
  const seen: boolean[] = [];
  await sendSavedFirst<PendingQuickAdd>(owned('new'), edit => store.changePendingAdds(edit, true), async isSaved => {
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
