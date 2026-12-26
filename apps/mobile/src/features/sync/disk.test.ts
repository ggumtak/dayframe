import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

type Phone = typeof import('./storage.ts');
type Exchange = Parameters<Phone['exchangeRecords']>[1];
type Row = Awaited<ReturnType<Exchange>>[number];
const owner = 'owner';
const disk = new Map<string, string>();
let boot = 0;
const native = {
  getAllKeys: async () => [...disk.keys()],
  multiGet: async (keys: string[]) => keys.map(k => [k, disk.get(k) ?? null]),
  multiSet: async (pairs: [string, string][]) => pairs.forEach(([key, value]) => disk.set(key, value)),
  multiRemove: async (keys: string[]) => keys.forEach(k => disk.delete(k)),
};
export default native;

// A fresh storage and chunk adapter per process, with the same underlying device.
const hooks = registerHooks({ resolve(name, context, next) {
  if (name === '@react-native-async-storage/async-storage') return { shortCircuit: true, url: import.meta.url };
  if (name === './disk.ts') return next(name + new URL(context.parentURL!).search, context);
  if (name === '@/features/sync/storage') return next(new URL('./storage.ts?' + boot, import.meta.url).href, context);
  return next(name, context);
} });
after(() => hooks.deregister());
beforeEach(() => disk.clear());

async function start(): Promise<Phone> {
  const phone: Phone = await import('./storage.ts?' + ++boot);
  await phone.bindRecords(owner, owner);
  return phone;
}

function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    for (const { key, revision, value } of changes) if ((rows.get(key)?.revision ?? 0) === revision) {
      rows.set(key, { record_key: key, payload: structuredClone(value), revision: revision + 1 });
    }
    return structuredClone([...rows.values()].filter(r => r.revision !== known[r.record_key]).slice(0, 48));
  };
  const sync = async (phone: Phone) => {
    for (let i = 0; i < 6; i++) if (!await phone.exchangeRecords(owner, exchange)) return;
    assert.fail('sync did not settle');
  };
  return { rows, sync };
}

// Load a real local store against this boot's mirror and disk queue.
const stores = (): Promise<typeof import('../../lib/localStore.ts')> => import('../../lib/localStore.ts?' + boot);
const order = 'dayframe-today-order-v1';

test('overlapping rejected commits roll back to the last successful commit in memory, on disk and at sync', async t => {
  const phone = await start(), { sync, rows } = account();
  const { createLocalStore } = await stores();
  const list = createLocalStore<string[]>({ key: order, initial: [], parse: JSON.parse, accountScoped: true });
  await list.commit(['old']);
  const write = native.multiSet;
  t.mock.method(native, 'multiSet', async (pairs: [string, string][]) => {
    if (pairs.some(([, raw]) => raw.includes('refused'))) throw Error('full');
    await write(pairs);
  }, { times: 3 });
  await Promise.all([
    list.commit(['saved']),
    assert.rejects(list.commit(items => [...items, 'refused-1']), /full/),
    assert.rejects(list.commit(items => [...items, 'refused-2']), /full/),
  ]);
  await phone.settleRecords();
  await sync(phone);
  assert.deepEqual([list.get(), JSON.parse(disk.get(order)!), rows.get(order)?.payload], [['saved'], ['saved'], ['saved']]);
});

test('a failed commit cannot undo a newer edit back to the same value', async t => {
  const phone = await start(), { createLocalStore } = await stores();
  const key = 'dayframe-mistake-memo-v1';
  const memo = createLocalStore<string>({ key, initial: '', parse: JSON.parse, accountScoped: true });
  await memo.commit('before');
  t.mock.method(native, 'multiSet', async () => { throw Error('full'); }, { times: 1 });
  const rejected = assert.rejects(memo.commit('after'), /full/);
  await Promise.resolve();
  memo.set('middle');
  memo.set('after');
  await rejected;
  await phone.settleRecords();
  assert.deepEqual([memo.get(), JSON.parse(disk.get(key)!)], ['after', 'after']);
});

test('resetting an open store cancels a commit before it can write for the next account', async () => {
  await start();
  const { createLocalStore } = await stores();
  const store = createLocalStore({ key: 'open', initial: 0, parse: Number });
  await store.commit(1);
  const pending = store.commit(2);
  await store.reset();
  await assert.rejects(pending, /Store reset/);
  assert.equal(disk.has('open'), false);
});

test('a reset cancels a save and a read waiting on the first load, even when it was empty', async () => {
  const phone = await start(), { createLocalStore } = await stores();
  const store = createLocalStore({ key: 'cold', initial: 0, parse: Number });
  const result: string[] = [];
  const cancelled = (error: Error) => { result.push(error.message); };
  void store.commit(1).catch(cancelled);
  void store.getWhenReady().then(() => store.set(2)).catch(cancelled);
  await store.reset();
  await phone.settleRecords();
  assert.deepEqual([result, store.get(), disk.has('cold')], [['Store reset', 'Store reset'], 0, false]);
});

for (const reloadFirst of [false, true]) test('reloading during the first read preserves both the stored list and an addition ' +
  (reloadFirst ? 'during reload' : 'before reload'), async () => {
  const phone = await start(), { createLocalStore } = await stores();
  disk.set('list', '["old"]');
  const list = createLocalStore<string[]>({
    key: 'list', initial: [], parse: JSON.parse, mergeOnHydrate: (stored, current) => [...stored, ...current],
  });
  const loading = reloadFirst ? list.reload() : undefined;
  list.set(['typed']);
  await (loading ?? list.reload());
  await phone.settleRecords();
  assert.deepEqual([list.get(), disk.get('list')], [['old', 'typed'], '["old","typed"]']);
});

test('a reload after a refused first edit reads the saved list, but a newer edit still wins', async t => {
  const phone = await start(), { createLocalStore } = await stores();
  for (const newer of [false, true]) {
    const key = newer ? 'changed' : 'unchanged';
    disk.set(key, '["saved"]');
    const store = createLocalStore<string[]>({ key, initial: [], parse: JSON.parse });
    t.mock.method(native, 'multiSet', async () => { throw Error('full'); }, { times: 1 });
    store.set(['refused']);
    const loading = store.reload();
    if (newer) store.set(['new']);
    await loading;
    await phone.settleRecords();
    const expected = [newer ? 'new' : 'saved'];
    assert.deepEqual(store.get(), expected);
    assert.deepEqual(JSON.parse(disk.get(key)!), expected);
  }
});

test('a reload during the first read wakes readers even if the row was empty', async () => {
  await start();
  const { createLocalStore } = await stores();
  const store = createLocalStore({ key: 'empty', initial: 0, parse: Number });
  let read: number | undefined;
  void store.getWhenReady().then(v => { read = v; });
  await store.reload();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(read, 0);
});
