import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { isDeviceStoreKey } from '../backup/format.ts';
import { diaryKey, recordKeys } from '../sync/records.ts';

import { bucketDraft, createBucketDraft } from './draft.ts';
import { bucketDiskKey, bucketKey, bucketRecord } from './state.ts';

test('a new wish and rename survive leaving the notebook without being submitted', async () => {
  const writing = createBucketDraft('A');
  const wish = { id: '1', title: '기차 여행', alternatives: ['밤 기차'], done: false };
  assert.equal(writing.pending(), false);
  writing.type('  여름 산책  ');
  const off = writing.subscribe(() => {});
  writing.edit(wish, wish.alternatives[0]);
  writing.type('겨울 기차 여행');
  off();
  assert.equal(writing.pending(), true);
  assert.deepEqual(createBucketDraft('B').read(), { draft: '' });
  assert.deepEqual(writing.read(), { draft: '  여름 산책  ', rename: { wish, title: '겨울 기차 여행' } });
  await assert.rejects(writing.save(async () => { throw new Error('stale'); }));
  assert.equal(writing.read().rename?.wish, wish);
  assert.equal(writing.read().rename?.title, '겨울 기차 여행');
  writing.cancel();
  assert.deepEqual(writing.read(), { draft: '  여름 산책  ' });
  writing.edit(wish, '봄 기차 여행');
  assert.equal(await writing.save(async (text, original) => {
    assert.equal(original, wish);
    assert.equal(text, '봄 기차 여행');
  }), true);
  assert.deepEqual(writing.read(), { draft: '  여름 산책  ' });
  assert.equal(await writing.save(async (text, original) => {
    assert.equal(original, undefined);
    assert.equal(text, '  여름 산책  ');
  }), true);
  assert.equal(writing.pending(), false);
  assert.deepEqual(writing.read(), { draft: '' });
});

test('every open 기록 screen shares one draft until the account changes', () => {
  const first = bucketDraft('A');
  first.type('여름 산책');
  assert.equal(bucketDraft('A').read().draft, '여름 산책');
  assert.equal(bucketDraft('B').read().draft, '');
  assert.equal(bucketDraft('A').read().draft, '');
});

test('leaving ends a rename that was only opened and keeps one that was typed', () => {
  const writing = createBucketDraft('A');
  const wish = { id: '1', title: '바다', alternatives: ['산'], done: false };
  for (const title of ['바다', '산']) {
    writing.edit(wish, title);
    assert.equal(writing.pending(), false);
    writing.leave();
    assert.equal(writing.read().rename, undefined);
  }
  writing.edit(wish, '바다');
  writing.type('밤바다');
  writing.leave();
  assert.equal(writing.pending(), true);
  assert.equal(writing.read().rename?.title, '밤바다');
});

test('typing during a slow rename leaves the next save starting from the title just written', async () => {
  const writing = createBucketDraft('A');
  writing.edit({ id: '1', title: '바다', alternatives: ['산'], done: false }, '바다');
  writing.type(' 밤바다 ');
  const gate = Promise.withResolvers<void>();
  const save = writing.save(() => gate.promise);
  writing.type('밤바다 보기');
  gate.resolve();
  assert.equal(await save, false);
  assert.equal(await writing.save(async (title, wish) => {
    assert.deepEqual([title, wish?.title, wish?.alternatives], ['밤바다 보기', '밤바다', undefined]);
  }), true);
});

test('a late save can neither submit twice nor erase later input, even when the text matches', async () => {
  const writing = createBucketDraft('A');
  for (const rename of [false, true]) {
    if (rename) writing.edit({ id: '1', title: '바다', done: false }, '바다');
    writing.type('가는 길');
    const gate = Promise.withResolvers<void>();
    const save = writing.save(() => gate.promise);
    writing.type('가는 길에');
    writing.type('가는 길');
    assert.equal(await writing.save(async () => assert.fail('duplicate')), false);
    gate.resolve();
    assert.equal(await save, false);
    assert.equal(writing.pending(), true);
    assert.equal(rename ? writing.read().rename?.title : writing.read().draft, '가는 길');
  }
  writing.type('');
  assert.equal(await writing.save(async () => assert.fail('blank rename')), false);
  assert.equal(writing.read().draft, '가는 길');
  writing.cancel();
  writing.type('');
  assert.equal(writing.pending(), false);
});

type Storage = typeof import('../sync/storage.ts');
type Exchange = Parameters<Storage['exchangeRecords']>[1];
type Row = Awaited<ReturnType<Exchange>>[number];

function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    assert.ok(changes.length <= 24);
    for (const { key, revision, value } of changes) {
      assert.match(key, /^dayframe-[a-z0-9-]+(\/[0-9]{4}-[0-9]{2}-[0-9]{2})?$/);
      if ((rows.get(key)?.revision ?? 0) === revision) {
        rows.set(key, { record_key: key, revision: revision + 1, payload: structuredClone(value) });
      }
    }
    return structuredClone([...rows.values()].filter(row => row.revision !== known[row.record_key]).slice(0, 48));
  };
  return { rows, exchange };
}

async function device(name: string, owner = 'A', restart = false) {
  const query = '?device=' + name + (restart ? '&restart' : '');
  const storage: Storage = await import('../sync/storage.ts' + query);
  const bucket: typeof import('./bucket.ts') = await import('./bucket.ts' + query);
  await storage.bindRecords(owner, owner);
  return {
    ...storage, ...bucket, list: bucket.bucketFor(owner),
    sync: async (exchange: Exchange) => {
      for (let i = 0; i < 8; i++) {
        if (!await storage.exchangeRecords(owner, exchange)) return;
      }
      assert.fail('동기화가 수렴하지 않음');
    },
  };
}

test('버킷리스트 계정 저장', async (t) => {
  // One AsyncStorage per device. Restart only JS; use the production disk, queue and exchange.
  const memory = `
    const rows = new Map();
    export default {
      getAllKeys: async () => [...rows.keys()],
      multiGet: async keys => keys.map(k => [k, rows.get(k) ?? null]),
      multiSet: async pairs => {
        if (rows.has('fail') && pairs.some(([key]) => key.startsWith('local/bucket-v2/'))) throw new Error('disk full');
        pairs.forEach(([k,v]) => rows.set(k,v));
      },
      multiRemove: async keys => keys.forEach(k => rows.delete(k)),
    };
  `;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const source = new URL(context.parentURL!);
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(memory) + '#' + source.searchParams.get('device') };
    }
    if (specifier === '../sync/storage.ts' || specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + source.search };
    }
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());

  await t.test('빈 계정과 빈 제목을 막고, 연속 변경은 호출한 순서대로 저장한다', async () => {
    const { bucketFor, list } = await device('order');
    assert.throws(() => bucketFor(''));
    assert.throws(() => bucketFor('  '));
    assert.deepEqual(await list.read(), []);
    await assert.rejects(list.add('x', '   '));
    const wish = { id: '1', title: '제주 한 달 살기', done: false };
    assert.deepEqual(await list.add('1', '  제주 한 달 살기 '), [wish]);
    await assert.rejects(list.rename('1', '  '));
    await assert.rejects(list.add('1', '중복'));
    assert.deepEqual(await list.read(), [wish]);
    const [, , done] = await Promise.all([
      list.add('2', '수영'), list.rename('2', '  바다 수영  '), bucketFor('A').toggle('2'),
    ]);
    assert.deepEqual(done, [{ id: '2', title: '바다 수영', done: true }, wish]);
    assert.deepEqual(await list.read(), done);
    assert.equal((await list.toggle('2'))[0].done, false);
    const stale = { id: '2', title: '수영', done: false };
    await assert.rejects(list.rename('2', '이전 내용 덮어쓰기', stale));
    await assert.rejects(list.remove('2', stale));
    assert.equal((await list.read())[0].title, '바다 수영');
  });

  await t.test('resuming a rename keeps the original version and cannot replace a newer title', async () => {
    const phone = await device('draft');
    await phone.list.add('walk', '기차 여행');
    const writing = createBucketDraft('A');
    const [original] = await phone.list.snapshot();
    writing.edit(original, original.title);
    writing.type('겨울 기차 여행');
    await phone.list.rename('walk', '여름 기차 여행');
    await assert.rejects(writing.save((title, wish) => phone.list.rename(wish!.id, title, wish)), phone.StaleWishError);
    assert.equal(writing.read().rename?.title, '겨울 기차 여행');
    assert.deepEqual(await phone.list.snapshot(), [{ ...original, title: '여름 기차 여행' }]);
  });

  await t.test('드래그는 최신 항목의 순서만 바꾸고 삭제된 항목을 되살리지 않는다', async () => {
    const { reorderWish }: typeof import('./reorder.ts') = await import('./reorder.ts' + '?device=drag');
    const phone = await device('drag');
    const { exchange } = account();
    const first = { id: '1', title: '캠핑', done: true, alternatives: ['가을 캠핑'] };
    const second = { id: '2', title: '등산', done: false };
    await phone.importWishes('A', [first, second]);
    await phone.sync(exchange);
    await phone.list.rename('2', '겨울 등산');
    await reorderWish('A', '2', '1');
    const reordered = [{ ...second, title: '겨울 등산' }, first];
    assert.deepEqual(await phone.list.snapshot(), reordered);
    await phone.sync(exchange);
    const tablet = await device('drag-tablet');
    await tablet.sync(exchange);
    assert.deepEqual(await tablet.list.snapshot(), reordered);
    await phone.list.remove('1');
    await assert.rejects(reorderWish('A', '2', '1'));
    await assert.rejects(reorderWish('B', '2', '1'));
    assert.deepEqual(await phone.list.snapshot(), [reordered[0]]);
  });

  await t.test('기기별 3.4.1 이관, 순서·완료 유지, 구버전이 모르는 레코드도 다시 수신', async () => {
    const a = await device('phone'), b = await device('tablet');
    const phone = [{ id: '1', title: '여행', done: true }, { id: '2', title: '운동', done: false }];
    const tablet = [{ id: '3', title: '강연', done: false }, { id: '4', title: '등산', done: true }];
    const { rows, exchange } = account();
    await a.recordStorage.setItem(bucketKey('A'), JSON.stringify(phone));
    await b.recordStorage.setItem(bucketKey('A'), JSON.stringify(tablet));
    // Even before the bucket screen is opened, a normal sync migrates only this owner.
    await a.sync(exchange);
    assert.deepEqual([...rows.keys()], [bucketRecord]);
    await b.recordStorage.setItem('account-sync/base/A/' + bucketRecord, JSON.stringify(rows.get(bucketRecord)));
    await b.sync(exchange);
    let refreshes = 0;
    const stop = a.list.subscribe(() => refreshes++);
    await a.sync(exchange);
    stop();
    assert.equal(refreshes, 1);
    assert.deepEqual(await b.list.read(), [...tablet, ...phone]);
    assert.deepEqual(await a.list.read(), await b.list.read());
    assert.equal(await a.recordStorage.getItem(bucketKey('A')), JSON.stringify(phone));
    assert.equal(await a.recordStorage.getItem(bucketRecord), null);
    assert.equal(await a.recordStorage.getItem('account-sync/base/A/' + bucketRecord), null);
    assert.equal(rows.get(bucketRecord)?.revision, 2);
  });

  await t.test('일부 ID가 겹치는 기존 기기들도 서로의 추가 순서와 완료 상태를 유지한다', async () => {
    const a = await device('older'), b = await device('newer');
    const one = { id: 'one', title: '봄', done: false };
    const two = { id: 'two', title: '여름', done: true };
    const three = { id: 'three', title: '가을', done: false };
    const { exchange } = account();
    await a.recordStorage.setItem(bucketKey('A'), JSON.stringify([one, { ...two, done: false }]));
    await b.recordStorage.setItem(bucketKey('A'), JSON.stringify([two, three]));
    await a.sync(exchange);
    await b.sync(exchange);
    await a.sync(exchange);
    assert.deepEqual(await a.list.read(), [one, two, three]);
    assert.deepEqual(await b.list.read(), await a.list.read());
  });

  await t.test('오프라인 편집·동시 수정과 연속 체크를 합치고 변경 중인 제목을 보존한다', async () => {
    const a = await device('first'), b = await device('second');
    const { exchange } = account();
    let queued = 0;
    const stop = a.onRecordEdit(() => queued++);
    await a.list.add('1', '바다');
    assert.equal(queued, 1);
    stop();
    await a.sync(exchange);
    await b.sync(exchange);
    await a.list.rename('1', '동해');
    await b.list.toggle('1');
    await a.sync(exchange);
    await b.sync(exchange);
    await a.sync(exchange);
    assert.deepEqual(await a.list.read(), [{ id: '1', title: '동해', done: true }]);
    await a.list.rename('1', '서해');
    await b.list.rename('1', '남해');
    await b.sync(exchange);
    await a.sync(exchange);
    await b.sync(exchange);
    const conflict = [{ id: '1', title: '남해', done: true, alternatives: ['서해'] }];
    assert.deepEqual(await b.list.snapshot(), conflict);
    assert.deepEqual((await a.exportWishes('A')).wishes, conflict);
    await a.list.rename('1', '서해');
    await a.list.toggle('1');
    await a.exchangeRecords('A', async (known, patch) => {
      const result = await exchange(known, patch);
      await a.list.toggle('1');
      return result;
    });
    await a.sync(exchange);
    await b.sync(exchange);
    assert.deepEqual(await b.list.snapshot(), [{ id: '1', title: '서해', done: true }]);
  });

  await t.test('응답 유실·디스크 오류·재시작 후 재시도, 삭제와 오래된 수정 충돌은 삭제 우선', async () => {
    let a = await device('retry');
    const b = await device('stale');
    const { exchange, rows } = account();
    const original = await a.list.add('1', '이전 소망');
    await assert.rejects(a.sync(async (known, patch) => {
      await exchange(known, patch);
      throw new Error('응답 유실');
    }));
    a = await device('retry', 'A', true);
    await a.sync(exchange);
    assert.equal(rows.get(bucketRecord)?.revision, 1);
    await b.recordStorage.setItem('fail', 'true');
    await assert.rejects(b.sync(exchange), /disk full/);
    await b.recordStorage.removeItem('fail');
    await b.sync(exchange);
    assert.deepEqual(await b.list.read(), original);
    await a.list.remove('1');
    await b.list.rename('1', '오프라인 수정');
    await a.sync(exchange);
    await b.sync(exchange);
    assert.deepEqual(await b.list.read(), []);
    assert.deepEqual(await b.exportWishes('A'), { wishes: [], deletedIds: ['1'] });
    assert.deepEqual(await b.importWishes('A', original), { added: 0, skipped: 1 });
    await assert.rejects(b.list.add('1', '재사용 불가'));
    assert.deepEqual(rows.get(bucketRecord)?.payload, { wishes: [], deletedIds: ['1'] });
  });

  await t.test('체크 응답 유실 뒤 완료 취소와 재시작이 오래된 완료 상태로 돌아가지 않는다', async () => {
    const a = await device('lost-ack');
    const { exchange, rows } = account();
    const original = await a.list.add('1', '산책');
    await a.sync(exchange);
    await a.list.toggle('1');
    await assert.rejects(a.sync(async (known, patch) => {
      await exchange(known, patch);
      throw new Error('응답 유실');
    }));
    await a.list.toggle('1');
    const restart = await device('lost-ack', 'A', true);
    await restart.sync(exchange);
    assert.deepEqual(await restart.list.read(), original);
    assert.deepEqual(rows.get(bucketRecord)?.payload, { wishes: original, deletedIds: [] });
  });

  await t.test('버킷 1건과 일기 55일을 함께 동기화해도 전송 한도와 페이지를 지킨다', async () => {
    const a = await device('paged-source'), b = await device('paged-target');
    const { exchange, rows } = account();
    const dates = Array.from({ length: 55 }, (_, index) => new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10));
    const diary = JSON.stringify(Object.fromEntries(dates.map(date => [date, { date, content: '합성 일기' }])));
    await a.recordStorage.setItem(diaryKey, diary);
    const original = await a.list.add('1', '함께 전송');
    await a.sync(exchange);
    assert.equal(rows.size, 56);
    await b.sync(exchange);
    assert.deepEqual(await b.list.read(), original);
    assert.deepEqual(JSON.parse(await b.recordStorage.getItem(diaryKey) ?? '{}'), JSON.parse(diary));
    await b.sync(async (known, patch) => {
      assert.deepEqual(patch, []);
      assert.equal(known[bucketRecord], 1);
      return exchange(known, patch);
    });
  });

  await t.test('백업 미리보기 이후 수정된 일기와 다른 계정은 덮어쓰지 않는다', async () => {
    const a = await device('restore');
    const day = JSON.stringify({ '2026-12-12': { content: '원본' } });
    const received: (string | null)[] = [];
    const stop = a.onRecordChange(diaryKey, raw => received.push(raw));
    await a.restoreRecord('A', diaryKey, null, day);
    await assert.rejects(a.restoreRecord('A', diaryKey, null, '{}'), /changed/);
    await assert.rejects(a.restoreRecord('B', diaryKey, day, '{}'), /changed/);
    await assert.rejects(a.restoreRecord('A', bucketRecord, null, '{}'), /changed/);
    assert.deepEqual(received, [day]);
    assert.equal(await a.recordStorage.getItem(diaryKey), day);
    stop();
  });

  await t.test('파일 재입력과 파일 삭제 표식이 기존·아직 받지 못한 서버 내용을 변경하지 않는다', async () => {
    const a = await device('online'), b = await device('offline');
    const { exchange } = account();
    await a.list.add('1', '기존 1');
    const expected = await a.list.add('2', '기존 2');
    await a.sync(exchange);
    const file = [{ id: '1', title: '중복', done: true }, { id: '3', title: '새 소망', done: true }];
    assert.deepEqual(await b.importWishes('A', file, ['2', '4']), { added: 2, skipped: 0 });
    assert.deepEqual(await b.importWishes('A', file, ['2', '4']), { added: 0, skipped: 2 });
    await assert.rejects(b.importWishes('A', file, ['1']));
    await assert.rejects(b.importWishes('A', [{ id: '7', title: '\uD800', done: true }]));
    await assert.rejects(b.importWishes('A', [{ id: '7', title: '가'.repeat(301), done: true }]));
    const fresh = await device('offline', 'A', true);
    assert.deepEqual(await fresh.list.read(), file);
    await fresh.sync(exchange);
    await a.sync(exchange);
    assert.deepEqual(await a.list.snapshot(), [...expected, file[1]]);
    assert.deepEqual(await fresh.exportWishes('A'), { wishes: [...expected, file[1]], deletedIds: ['4'] });
    assert.deepEqual(await fresh.importWishes('A', [{ id: '4', title: '차단', done: false }]), { added: 0, skipped: 1 });
  });

  await t.test('계정 전환 중 늦은 응답, 다른 계정 읽기·쓰기·백업을 차단하고 로그아웃 후 원본 보존', async () => {
    const a = await device('switch');
    for (const key of [bucketKey('A'), bucketDiskKey('A')]) {
      assert.equal(recordKeys.includes(key), false);
      assert.equal(isDeviceStoreKey(key), false);
    }
    const saved = await a.list.add('1', '작은 전시회 열기');
    const { exchange } = account();
    await a.exchangeRecords('A', async (known, patch) => {
      await a.detachRecords('A');
      await assert.rejects(a.list.read());
      await a.bindRecords('B', null);
      return exchange(known, patch);
    });
    const b = a.bucketFor('B');
    assert.deepEqual(await b.read(), []);
    await assert.rejects(a.list.read());
    await assert.rejects(a.list.toggle('1'));
    await assert.rejects(a.importWishes('A', saved));
    await assert.rejects(a.exportWishes('A'));
    await assert.rejects(a.exchangeRecords('A', exchange));
    await a.exchangeRecords('B', async (known, patch) => {
      assert.deepEqual(known, {});
      assert.deepEqual(patch, []);
      return [];
    });
    const other = await b.add('1', '책 쓰기');
    await a.detachRecords('B');
    const fresh = await device('switch', 'A', true);
    assert.deepEqual(await fresh.list.read(), saved);
    await fresh.detachRecords('A');
    await fresh.bindRecords('B', null);
    assert.deepEqual(await fresh.bucketFor('B').read(), other);
  });

  await t.test('손상된 JSON, 중단된 청크, 잘못된 원격 값을 빈 목록으로 덮어쓰지 않는다', async () => {
    const { recordStorage, list, sync } = await device('corrupt');
    const key = bucketKey('A');
    const row = { id: 'x', title: '산책', done: false };
    for (const raw of ['{', '{}', '[null]', JSON.stringify([row, row]), '~dayframe-record-parts:2']) {
      await recordStorage.setItem(key, raw);
      await assert.rejects(list.read());
      await assert.rejects(list.add('1', '산책'));
      assert.equal(await recordStorage.getItem(bucketDiskKey('A')), null);
      if (!raw.startsWith('~')) assert.equal(await recordStorage.getItem(key), raw);
    }
    await recordStorage.setItem(key, JSON.stringify([row]));
    await assert.rejects(sync(async () => [{ record_key: bucketRecord, revision: 1, payload: {} }]));
    assert.deepEqual(await list.read(), [row]);
  });
});
