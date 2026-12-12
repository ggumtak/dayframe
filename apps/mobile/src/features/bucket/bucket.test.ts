import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { isDeviceStoreKey } from '../backup/format.ts';
import { recordKeys } from '../sync/records.ts';

test('버킷리스트 기기 저장', async (t) => {
  // 재시작 시 앱 모듈만 새로 읽고 같은 AsyncStorage를 사용한다.
  const memory = `
    const rows = new Map();
    export default {
      getAllKeys: async () => [...rows.keys()],
      multiGet: async keys => keys.map(k => [k, rows.get(k) ?? null]),
      multiSet: async pairs => pairs.forEach(([k,v]) => rows.set(k,v)),
      multiRemove: async keys => keys.forEach(k => rows.delete(k)),
    };
  `;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(memory) };
    }
    if (specifier === '../sync/storage.ts' || specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + new URL(context.parentURL!).search };
    }
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { bucketFor, bucketKey } = await import('./bucket.ts');
  const storage = await import('../sync/storage.ts');

  await t.test('빈 계정과 빈 제목을 막고, 연속 변경은 호출한 순서대로 저장한다', async () => {
    assert.throws(() => bucketFor(''));
    assert.throws(() => bucketFor('  '));
    const list = bucketFor('order');
    assert.deepEqual(await list.read(), []);
    await assert.rejects(list.add('x', '   '));
    const wish = { id: '1', title: '제주 한 달 살기', done: false };
    assert.deepEqual(await list.add('1', '  제주 한 달 살기 '), [wish]);
    await assert.rejects(list.rename('1', '  '));
    await assert.rejects(list.add('1', '중복'));
    assert.deepEqual(await list.read(), [wish]);
    const [, , done] = await Promise.all([
      list.add('2', '수영'), list.rename('2', '  바다 수영  '), bucketFor('order').toggle('2'),
    ]);
    assert.deepEqual(done, [{ id: '2', title: '바다 수영', done: true }, wish]);
    assert.deepEqual(await list.read(), done);
    assert.equal((await list.toggle('2'))[0].done, false);
  });

  await t.test('동기화와 백업에서 제외하고 로그아웃과 재시작 후에도 계정별로 복원한다', async (t) => {
    const key = bucketKey('A');
    assert.notEqual(key, bucketKey('B'));
    assert.equal(recordKeys.includes(key), false);
    assert.equal(isDeviceStoreKey(key), false);
    await storage.bindRecords('A', null);
    const stop = storage.onRecordEdit(() => assert.fail('동기화 예약 발생'));
    t.after(stop);
    const a = bucketFor('A');
    await a.add('1', '작은 전시회 열기');
    await a.add('2', '여행');
    const saved = await a.toggle('1');
    await storage.exchangeRecords('A', async (_, patch) => {
      assert.deepEqual(patch, []);
      return [];
    });
    await storage.detachRecords('A');
    await storage.bindRecords('B', null);
    const b = bucketFor('B');
    assert.deepEqual(await b.read(), []);
    const other = await b.add('1', '책 쓰기');
    await storage.detachRecords('B');
    const fresh = await import('./bucket.ts?restart');
    const nextStorage = await import('../sync/storage.ts?restart');
    await nextStorage.bindRecords('A', null);
    assert.deepEqual(await fresh.bucketFor('A').read(), saved);
    assert.deepEqual(await fresh.bucketFor('B').read(), other);
  });

  await t.test('손상된 JSON을 빈 목록으로 덮어쓰지 않는다', async () => {
    const key = bucketKey('broken');
    const list = bucketFor('broken');
    const row = { id: 'x', title: '산책', done: false };
    for (const raw of ['{', '{}', '[null]', JSON.stringify([row, row])]) {
      await storage.recordStorage.setItem(key, raw);
      await assert.rejects(list.read());
      await assert.rejects(list.add('1', '산책'));
      assert.equal(await storage.recordStorage.getItem(key), raw);
    }
  });
});
