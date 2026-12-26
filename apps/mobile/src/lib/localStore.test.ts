import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('commit resolves only on disk and puts the stored value back when the write fails', async t => {
  const mocks = new Map([
    ['@/features/sync/storage', `
      export const disk = new Map([['k', '1']]);
      export const fail = { next: 0, gate: null };
      // Like the record replica: the latest value handed over, whether or not its write worked.
      export const replica = new Map();
      export const recordStorage = {
        getItem: async key => disk.get(key) ?? null,
        setItem: async (key, value) => {
          replica.set(key, value);
          await null;
          if (fail.gate) await fail.gate;
          if (fail.next) { fail.next -= 1; throw new Error('disk full'); }
          disk.set(key, value);
        },
        removeItem: async key => { replica.set(key, null); disk.delete(key); },
      };
      export const onRecordChange = () => {};
    `],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { createLocalStore } = await import('./localStore.ts');
  const storage = await import('@/features/sync/storage') as unknown as { disk: Map<string, string>; replica: Map<string, string | null>; fail: { next: number; gate: Promise<void> | null } };
  const store = createLocalStore<number>({ key: 'k', initial: 0, parse: Number });
  let heard = 0;
  store.subscribe(() => { heard += 1; });

  await store.commit(prev => prev + 1);
  assert.deepEqual([store.get(), storage.disk.get('k')], [2, '2']);

  // A failed write: memory goes back to what is on disk, and listeners hear about it.
  storage.fail.next = 1;
  const before = heard;
  await assert.rejects(store.commit(5), /disk full/);
  assert.deepEqual([store.get(), storage.disk.get('k')], [2, '2']);
  assert.ok(heard >= before + 2);
  // The replica syncs what it was last given: never the value the owner was told failed.
  assert.equal(storage.replica.get('k'), '2');
  const fresh = createLocalStore<number>({ key: 'new', initial: 0, parse: Number });
  storage.fail.next = 1;
  await assert.rejects(fresh.commit(3), /disk full/);
  assert.equal(storage.replica.get('new'), null);
  // The retry writes again instead of trusting memory.
  await store.commit(5);
  assert.deepEqual([store.get(), storage.disk.get('k')], [5, '5']);

  // An unchanged value is still written (a commit means "on disk"), and a failure leaves the value alone.
  storage.fail.next = 1;
  await assert.rejects(store.commit(prev => prev), /disk full/);
  assert.equal(store.get(), 5);

  // A newer change made while the failing write was in flight is never undone.
  let open = () => {};
  storage.fail.gate = new Promise<void>(resolve => { open = resolve; });
  storage.fail.next = 1;
  const failing = store.commit(7);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(store.get(), 7);
  store.set(8);
  open();
  await assert.rejects(failing, /disk full/);
  assert.equal(store.get(), 8);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(storage.disk.get('k'), '8');
});

test('a record handed over before anyone asked for it is read on first use, and only the latest', async t => {
  const mock = `
    export const heard = new Map();
    export const onRecordChange = (key, fn) => { heard.set(key, fn); };
    export const writes = [];
    export const recordStorage = {
      getItem: async () => { throw new Error('the record was already handed over'); },
      setItem: async (key, value) => { writes.push([key, value]); },
      removeItem: async () => {},
    };
  `;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@/features/sync/storage') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { createLocalStore } = await import('./localStore.ts?handed-over' as './localStore.ts');
  const storage = await import('@/features/sync/storage') as unknown as { heard: Map<string, (raw: string | null) => void>; writes: string[][] };
  const parsed: string[] = [];
  const make = (key: string) => createLocalStore<string[]>({
    key, initial: [], accountScoped: true, parse: raw => { parsed.push(raw); return JSON.parse(raw) as string[]; },
  });
  const store = make('a');
  const hand = storage.heard.get('a')!;
  hand('["old"]');
  hand('["one"]');
  assert.deepEqual(parsed, []);
  assert.deepEqual([store.get(), parsed], [['one'], ['["one"]']]);

  // From then on each change is read at once.
  let told = 0;
  store.subscribe(() => { told += 1; });
  hand('["two"]');
  assert.deepEqual([store.get(), told], [['two'], 1]);
  hand(null);
  assert.deepEqual([store.get(), told], [[], 2]);

  // The first use may be a write: it builds on the record, never on an empty list.
  for (const write of ['set', 'commit'] as const) {
    const first = make(write);
    storage.heard.get(write)!('["kept"]');
    await first[write](list => [...list, 'new']);
    assert.deepEqual(storage.writes.at(-1), [write, '["kept","new"]']);
  }
  const ready = make('ready');
  storage.heard.get('ready')!('["kept"]');
  assert.deepEqual(await ready.getWhenReady(), ['kept']);

  // Nor is it lost when the store is asked to read again before its first use: a write may come before the answer.
  const again = make('again');
  storage.heard.get('again')!('["kept"]');
  const reading = again.reload();
  again.set(list => [...list, 'new']);
  await reading;
  assert.deepEqual([again.get(), storage.writes.at(-1)], [['kept', 'new'], ['again', '["kept","new"]']]);

  // A record of the account that was left is not picked up afterwards.
  const left = make('left');
  storage.heard.get('left')!('["theirs"]');
  await left.reset();
  assert.deepEqual(left.get(), []);
});
