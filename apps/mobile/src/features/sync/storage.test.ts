import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { diaryKey, rewriteKey } from './records.ts';

test('two device stores converge after migration, offline edits, deletion, and switching accounts', async () => {
  // Each replica uses its own disk, as on two separate phones. Run the production exchange loop.
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + new URL(context.parentURL!).search };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const device = new URL(context.parentURL!).searchParams.get('device');
    const source = `
      const data = new Map();
      export default {
        getAllKeys: async () => [...data.keys()],
        multiGet: async keys => keys.map(k => [k, data.get(k) ?? null]),
        multiSet: async pairs => pairs.forEach(([k,v]) => data.set(k,v)),
        multiRemove: async keys => keys.forEach(k => data.delete(k)),
        getItem: async k => data.get(k) ?? null,
        setItem: async (k,v) => { data.set(k,v); },
        removeItem: async k => { data.delete(k); }
      };
    `;
    return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(source) + '#' + device };
  } });
  try {
    const device = (name: string) => import('./storage.ts?device=' + name) as Promise<typeof import('./storage.ts')>;
    const a = await device('a'), b = await device('b');
    const day = '2026-11-30';
    const write = (d: typeof a, content: string) => d.recordStorage.setItem(diaryKey, JSON.stringify({[day]:{date:day,content}}));
    const read = async (d: typeof a) => JSON.parse(await d.recordStorage.getItem(diaryKey) ?? '{}')[day];
    await write(a,'기존 기록');
    await a.bindRecords('owner','owner');
    await b.bindRecords('owner','owner');
    const rows = new Map();
    type Exchange = Parameters<typeof a.exchangeRecords>[1];
    const exchange: Exchange = async (known,patch) => {
      for (const c of patch) {
        const rev = rows.get(c.key)?.revision ?? 0;
        if (c.revision === rev) rows.set(c.key,{record_key:c.key,revision:rev+1,payload:c.value});
      }
      return [...rows.values()].filter(r => known[r.record_key] !== r.revision);
    };
    const sync = async (d: typeof a) => { while(await d.exchangeRecords('owner',exchange)) { /* drain */ } };
    await sync(a);
    await sync(b);
    assert.equal((await read(b)).content,'기존 기록');
    await write(a,'휴대폰 편집');
    await write(b,'태블릿 편집');
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual(await read(a), await read(b));
    assert.deepEqual((await read(a)).otherTexts,['휴대폰 편집']);
    await a.recordStorage.removeItem(diaryKey);
    await sync(a);
    await sync(b);
    assert.equal(await read(b),undefined);
    // Several long diary days exceed the size of a single Android SQLite cursor row.
    const days = Object.fromEntries(Array.from({length:25},(_,i) => {
      const date = '2026-11-' + String(i+1).padStart(2,'0');
      return [date,{date,content:'긴 기록'.repeat(12_000)}];
    }));
    const large = JSON.stringify(days);
    await a.recordStorage.setItem(diaryKey,large);
    await sync(a);
    await sync(b);
    assert.deepEqual(JSON.parse(await b.recordStorage.getItem(diaryKey) ?? '{}'),days);

    // An older build saw the row, but did not understand the domain. Its cached
    // revision must trigger a pull on upgrade, even if the first local map is empty.
    const remote = { original: '속상했다', rewrite: '다음 기회가 있어' };
    const rowKey = rewriteKey + '/' + day;
    const row = { record_key: rowKey, revision: 1, payload: { date: day, ...remote } };
    rows.set(rowKey, row);
    const upgraded = await device('upgrade');
    await upgraded.recordStorage.setItem('account-sync/base/owner/' + rowKey, JSON.stringify(row));
    await upgraded.bindRecords('owner', 'owner');
    const rewrites = async (d: typeof a) => JSON.parse(await d.recordStorage.getItem(rewriteKey) ?? '{}');
    await sync(upgraded);
    assert.deepEqual((await rewrites(upgraded))[day], row.payload);
    assert.equal(rows.get(rowKey).revision, 1);
    await sync(a);
    await sync(b);
    const phone = { original: '휴대폰 원문', rewrite: '휴대폰 한 줄' };
    const tablet = { original: '태블릿 원문', rewrite: '태블릿 한 줄' };
    const past = '2026-11-21';
    await a.recordStorage.setItem(rewriteKey, JSON.stringify({ [day]: phone, [past]: remote }));
    await b.recordStorage.setItem(rewriteKey, JSON.stringify({ [day]: tablet }));
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual(await rewrites(a), await rewrites(b));
    assert.deepEqual((await rewrites(b))[day].otherVersions, [phone]);
    assert.equal((await rewrites(a))[day].rewrite, tablet.rewrite);
    assert.deepEqual((await rewrites(b))[past], remote);
    await b.recordStorage.setItem(rewriteKey, JSON.stringify({ [past]: remote }));
    await sync(b);
    await sync(a);
    assert.deepEqual(await rewrites(a), { [past]: remote });
    await write(a,'오프라인 기록');
    await a.detachRecords('owner');
    await a.bindRecords('someone-else',null);
    assert.equal(await read(a),undefined);
    assert.deepEqual(await rewrites(a), {});
    await a.detachRecords('someone-else');
    await a.bindRecords('owner',null);
    assert.equal((await read(a)).content,'오프라인 기록');
    assert.deepEqual(await rewrites(a), { [past]: remote });
    await sync(a);
    await sync(b);
    assert.equal((await read(b)).content,'오프라인 기록');
    // A new build has applied the base. An offline deletion still wins after restart.
    await a.recordStorage.setItem(rewriteKey, '{}');
    await a.detachRecords('owner');
    await a.bindRecords('owner',null);
    await sync(a);
    await sync(b);
    assert.equal(rows.get(rewriteKey + '/' + past).payload, null);
    assert.deepEqual(await rewrites(b), {});
  } finally { hooks.deregister(); }
});

test('corrupt shadow/base JSON and missing record chunks never block bindRecords, and reloadWidgetRecord reloads focus rest', async () => {
  const backing = new Map<string, string>();
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + '?corrupt-test=1' };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const source = `
      const data = globalThis.__dayframeCorruptTestStore;
      export default {
        getAllKeys: async () => [...data.keys()],
        multiGet: async keys => keys.map(k => [k, data.get(k) ?? null]),
        multiSet: async pairs => pairs.forEach(([k,v]) => data.set(k,v)),
        multiRemove: async keys => keys.forEach(k => data.delete(k)),
        getItem: async k => data.get(k) ?? null,
        setItem: async (k,v) => { data.set(k,v); },
        removeItem: async k => { data.delete(k); }
      };
    `;
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) + '#corrupt' };
  } });
  (globalThis as Record<string, unknown>).__dayframeCorruptTestStore = backing;
  try {
    // Seed corrupt shadow entry, corrupt base row, and a chunked record missing part 1.
    backing.set('account-sync/local/user-corrupt/dayframe-ai-review-v1', '{broken-json');
    backing.set('account-sync/base/user-corrupt/dayframe-ai-review-v1', '{broken-base-row');
    backing.set('account-sync/local/user-corrupt/' + diaryKey, '~dayframe-record-parts:2');
    backing.set('record-parts/account-sync/local/user-corrupt/' + diaryKey + '/0', '"part-only"');

    const storage = await import('./storage.ts?corrupt-test=1') as typeof import('./storage.ts');
    // Must not throw or lock the user out of sign-in.
    await storage.bindRecords('user-corrupt', null);

    // Simulate widget runtime updating both focus-session-mod and focus-rest directly on disk.
    const seenMod: (string | null)[] = [];
    const seenRest: (string | null)[] = [];
    storage.onRecordChange('dayframe-focus-session-mod', (raw) => seenMod.push(raw));
    storage.onRecordChange('dayframe-focus-rest-v1', (raw) => seenRest.push(raw));

    backing.set('dayframe-focus-session-mod', JSON.stringify({ id: 's1', pausedAt: null, pausedMs: 0, extraSeconds: 300 }));
    backing.set('dayframe-focus-rest-v1', JSON.stringify({ endsAt: 9999999999999, seconds: 300, long: false }));
    await storage.reloadWidgetRecord('user-corrupt');

    assert.equal(seenMod.length, 1);
    assert.equal(seenRest.length, 1);
    assert.ok(seenRest[0]?.includes('"seconds":300'));
  } finally {
    delete (globalThis as Record<string, unknown>).__dayframeCorruptTestStore;
    hooks.deregister();
  }
});
