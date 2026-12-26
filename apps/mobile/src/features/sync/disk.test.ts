import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('a corrupt part count cannot allocate a read or removal for every missing piece', async t => {
  const source = `
    const data = new Map();
    const check = keys => { if (keys.length > 64) throw Error('unbounded request: ' + keys.length); };
    export default {
      getAllKeys: async () => [...data.keys()],
      multiGet: async keys => { check(keys); return keys.map(k => [k, data.get(k) ?? null]); },
      multiSet: async pairs => pairs.forEach(([k, v]) => data.set(k, v)),
      multiRemove: async keys => { check(keys); keys.forEach(k => data.delete(k)); },
    };
  `;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    return specifier === '@react-native-async-storage/async-storage'
      ? { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) } : next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { recordDisk } = await import('./disk.ts');
  const key = 'writing', part = 'record-parts/' + key + '/';
  await recordDisk.multiSet([
    [key, '~dayframe-record-parts:50000'], [part + 49999, 'last'], [part + 2, 'middle'], [part + 0, 'first'],
    [part + 50000, 'outside'], [part + 'other/1', 'unrelated'], ['whole', 'intact'],
  ]);
  await assert.rejects(recordDisk.getStrict(key), /Incomplete/);
  const damaged = new Map<string, string>();
  assert.deepEqual(await recordDisk.multiGet([key, 'whole'], false, damaged), [[key, null], ['whole', 'intact']]);
  assert.equal(damaged.get(key), 'firstmiddlelast');
  await recordDisk.setItem(key, 'new');
  assert.equal(await recordDisk.getItem(key), 'new');
  const long = 'z'.repeat(180_000 * 32) + 'end';
  await recordDisk.setItem('long', long);
  assert.equal((await recordDisk.getStrict('long')) === long, true);
  assert.equal((await recordDisk.getItem('long')) === long, true);
});
