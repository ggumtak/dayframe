import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

// The real module, with Android's side and the signed-in account replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export const claimedAccountId = () => state.account;
  export default {
    async waitingShared(account) {
      if (state.fails) throw new Error('EIO');
      for (const share of state.kept) share.owner ??= account;
      const texts = state.kept.filter(share => share.owner === account).map(({ id, text }) => ({ id, text }));
      await state.slow;
      return texts;
    },
    async dropShared(ids) { if (state.full) throw new Error('ENOSPC'); state.kept = state.kept.filter(share => !ids.includes(share.id)); },
  };
`);
const { state } = await import(mock);
let incoming: typeof import('./incoming.ts');
before(async () => {
  const hooks = registerHooks({ resolve: (name, context, next) => (name === '@/data/client' || name.endsWith('/resolution-wall')
    ? { shortCircuit: true, url: mock } : next(name, context)) });
  try { incoming = await import('./incoming.ts'); } finally { hooks.deregister(); }
});

let run = 0;
const id = (name: string) => name + run;
beforeEach(() => {
  run++;
  const share = (name: string, text: string, owner?: string) => ({ id: id(name), text, owner });
  Object.assign(state, { account: 'A', fails: false, full: false, slow: null,
    kept: [share('a', 'https://example.org/a%20b?q=R%26D', 'A'), share('b', '🙂'.repeat(20_000), 'B'), share('free', '아무도'), share('c', '셋', 'A')] });
});
const read = async (...names: string[]) => (await incoming.readShares(names.map(id))).map((share) => share.id);

test('gives the texts as they were shared, in the order asked for, and leaves out what it does not know', async () => {
  assert.deepEqual(await incoming.readShares([id('c'), id('a'), id('c'), 'unknown']), [
    { id: id('c'), text: '셋' }, { id: id('a'), text: 'https://example.org/a%20b?q=R%26D' }]);
  assert.deepEqual(await incoming.readShares([]), []);
});

test('only this account’s and what came while nobody was signed in, which is this account’s from then on', async () => {
  assert.deepEqual(await read('a', 'b', 'free'), [id('a'), id('free')]);
  state.account = 'B';
  assert.deepEqual(await read('a', 'b', 'free'), [id('b')]);
  state.account = null;
  assert.deepEqual(await read('a', 'b', 'free'), []);
});

test('an account that changes while they are read gets nothing of the last one', async () => {
  let go = () => {};
  state.slow = new Promise<void>((resolve) => { go = resolve; });
  const reading = read('a');
  state.account = 'B';
  go();
  assert.deepEqual(await reading, []);
});

test('a failed read is not an empty one', () => {
  state.fails = true;
  return assert.rejects(read('a'));
});

test('reading takes nothing, accepting does, once and for good', async () => {
  let told = 0;
  const off = incoming.onAccepted(() => { told++; });
  assert.deepEqual([await read('a'), await read('a')], [[id('a')], [id('a')]]);
  // Android could not write that down: not offered again all the same, and tried again with the next look.
  state.full = true;
  await incoming.acceptShares([id('a')]);
  assert.equal(told, 1);
  assert.equal(state.kept.length, 4);
  assert.deepEqual(await read('a', 'c'), [id('c')]);
  state.full = false;
  assert.deepEqual(await read('a', 'c'), [id('c')]);
  assert.deepEqual(state.kept.map((share: { id: string }) => share.id), [id('b'), id('free'), id('c')]);
  off();
});
