import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { buildBackup, isDeviceStoreKey } from '../backup/format.ts';
import { decodeBackup, encodeBackup } from '../backup/streamFormat.ts';

import { savePractice } from './journal.ts';
import { type Commitment, daysKey, type Entry, keyOf, type Practice, practicesKey, readPage } from './model.ts';
import { type Book, current, exportPages, growthPrefix, importPage, update } from './state.ts';

const stamp = { createdAt: 1, updatedAt: 1 };
const practice: Practice = { ...stamp, id: 'p', name: '읽기', kind: 'practice' };
const entry: Entry = { ...stamp, id: 'e', kind: 'entry', day: '2026-12-14', practiceId: 'p', did: '1장', next: '2장' };
const week: Commitment = { ...stamp, id: '87455424-9c57-4856-9d83-59aa4c89a632', kind: 'week', week: entry.day, text: '끝까지', practiceId: 'p' };
const base = { version: 1, items: [practice], deletedIds: [] };
type Storage = typeof import('../sync/storage.ts');
type Exchange = Parameters<Storage['exchangeRecords']>[1];
type Row = Awaited<ReturnType<Exchange>>[number];

function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    assert.ok(changes.length <= 24);
    for (const { key, revision, value } of changes) {
      assert.match(key, /^dayframe-[a-z0-9-]+(\/[0-9]{4}-[0-9]{2}-[0-9]{2})?$/);
      if (revision === (rows.get(key)?.revision ?? 0)) {
        rows.set(key, { record_key: key, revision: revision + 1, payload: structuredClone(value) });
      }
    }
    return structuredClone([...rows.values()].filter(v => known[v.record_key] !== v.revision)
      .sort((a,b) => a.record_key.localeCompare(b.record_key)).slice(0, 48));
  };
  return { rows, exchange };
}

let boot = 0;
async function device(name: string, owner = 'A') {
  const storage: Storage = await import('../sync/storage.ts?device=' + name + '&boot=' + boot++);
  await storage.bindRecords(owner, owner);
  return { ...storage,
    read: () => storage.accessGrowth(owner),
    write: (edit: (book: Book) => Book) => storage.accessGrowth(owner, edit),
    sync: async (exchange: Exchange) => {
      for (let i = 0; i < 16; i++) if (!await storage.exchangeRecords(owner, exchange)) return;
      assert.fail('exchange did not converge');
    },
  };
}

test('growth book · real owner boundary, disk queue, restart and account RPC', async t => {
  const memory = `
    const rows = new Map();
    export default {
      getAllKeys: async () => [...rows.keys()],
      multiGet: async keys => keys.map(k => [k, rows.get(k) ?? null]),
      multiSet: async pairs => {
        const writing = pairs.some(([k]) => k.startsWith('local/growth-v1/'));
        if (writing && rows.get('fail') === 'before') throw Error('interrupted');
        pairs.forEach(([k,v]) => rows.set(k,v));
        if (writing && rows.get('fail') === 'after') throw Error('no reply');
      },
      multiRemove: async keys => keys.forEach(k => rows.delete(k)),
    };
  `;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const source = new URL(context.parentURL!);
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(memory) + '#' + source.searchParams.get('device') };
    }
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + source.search };
    }
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());

  await t.test('kill immediately before and after each atomic disk batch', async () => {
    const reserved: Entry = { ...stamp, practiceId: 'p', day: entry.day, kind: 'entry', id: 'f:x', focusId: 'x', pending: true };
    const complete: Entry = { ...reserved, pending: false, seconds: 300 };
    const edit: Entry = { ...complete, next: '이어서', updatedAt: 2 };
    const scheduled: Commitment = { ...week, link: { kind: 'task', id: week.id, since: 1 },
      plan: { zone: 'Asia/Seoul', due: '2026-12-14T00:00:00Z', minutes: 5 } };
    const queued: Commitment = { ...scheduled, plan: { ...scheduled.plan!, queued: true } };
    const result: Commitment = { ...queued, result: 'some' };
    const cancelled = { ...reserved, focusId: 'y', id: 'f:y' };
    const check: Entry = { ...stamp, practiceId: practice.id, kind: 'entry', day: entry.day, id: 'h:h:' + entry.day, habitId: 'h' };
    const undone = { ...check, withdrawn: true, updatedAt: 2 };
    const paused = { ...practice, state: 'paused' as const };
    const pinned = { ...practice, pinned: true };
    const changes: ((book: Book) => Book)[] = [
      b => update(b, undefined, practice), b => update(b, undefined, entry), b => update(b, undefined, reserved),
      b => update(b, reserved, complete), b => update(b, complete, edit), b => update(b, undefined, week),
      b => update(b, week, scheduled), b => update(b, scheduled, queued), b => update(b, queued, result),
      b => update(b, result, undefined), b => update(b, undefined, cancelled), b => update(b, cancelled, undefined),
      b => update(b, undefined, check), b => update(b, check, undone), b => update(b, undone, check),
      b => update(b, edit, undefined), b => update(b, practice, paused), b => update(b, paused, pinned),
      b => savePractice(b, undefined, { ...pinned, id: 'second' }),
      b => importPage(b, practicesKey, readPage(practicesKey, { ...base, items: [{ ...practice, id: 'file' }] })),
    ];
    let expected: Book = new Map();
    for (const change of changes) {
      for (const phase of ['before', 'after']) {
        const d = await device('restart');
        await d.recordStorage.setItem('fail', phase);
        await assert.rejects(d.write(change));
        const restarted = await device('restart');
        if (phase === 'after') expected = change(expected);
        assert.deepEqual(exportPages(await restarted.read()), exportPages(expected));
      }
    }
    const d = await device('restart');
    await d.recordStorage.removeItem('fail');
    const server = account();
    await assert.rejects(d.sync(async (known, changes) => {
      await server.exchange(known, changes);
      throw Error('timeout after acceptance');
    }));
    const next = await device('restart');
    await next.sync(server.exchange);
    assert.deepEqual(exportPages(await next.read()), exportPages(expected));
    assert.equal(server.rows.size, 3);
    for (const v of server.rows.values()) assert.equal(v.revision, 1);
  });

  await t.test('a cut on either side of the acknowledgement batch recovers local and remote entries', async () => {
    for (const cut of ['before', 'after']) {
      const server = account();
      const writer = await device('ack-' + cut);
      const reader = await device('receiver-' + cut);
      await writer.write(b => update(b, undefined, practice));
      await writer.sync(server.exchange);
      await reader.write(b => update(b, undefined, entry));
      await reader.recordStorage.setItem('fail', cut);
      await assert.rejects(reader.sync(server.exchange));
      const fresh = await device('receiver-' + cut);
      await fresh.recordStorage.removeItem('fail');
      assert.deepEqual(current((await fresh.read()).get(keyOf(entry))).items, [entry]);
      await fresh.sync(server.exchange);
      assert.deepEqual(current((await fresh.read()).get(practicesKey)).items, [practice]);
      for (const row of server.rows.values()) assert.equal(row.revision, 1);
    }
  });

  await t.test('imported content yields to remote work but an explicit edit after import survives as a version', async () => {
    for (const edited of [true, false]) {
      const server = account();
      const reader = await device('import-' + edited);
      const local = { ...practice, name: '수정한 제목', updatedAt: 2 };
      const remote = { ...practice, name: '동기화한 제목', updatedAt: 3 };
      await reader.write(b => importPage(b, practicesKey, readPage(practicesKey, base)));
      if (edited) await reader.write(b => update(b, practice, local));
      server.rows.set(practicesKey, { record_key: practicesKey, revision: 1, payload: { ...base, items: [remote] } });
      const fresh = await device('import-' + edited);
      await fresh.sync(server.exchange);
      const actual = current((await fresh.read()).get(practicesKey));
      assert.deepEqual(actual.items, [remote]);
      assert.deepEqual(actual.copies, edited ? [local] : undefined);
    }
  });

  await t.test('upgrade ignores old opaque cache and syncs through 24/48 paging, without mixing accounts', async () => {
    const a = await device('writer');
    const b = await device('legacy');
    const server = account();
    const legacy = 'account-sync/base/A/' + practicesKey;
    await b.recordStorage.setItem(legacy, JSON.stringify({ record_key: practicesKey, revision: 1, payload: base }));
    await a.write(book => {
      let next = update(book, undefined, practice);
      for (let i = 0; i < 65; i++) {
        const day = new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
        next = update(next, undefined, { ...entry, id: 'id-' + i, day });
      }
      return next;
    });
    await a.sync(server.exchange);
    assert.equal(server.rows.size, 66);
    const upgraded = await device('legacy');
    await upgraded.sync(server.exchange);
    assert.deepEqual(exportPages(await upgraded.read()), exportPages(await a.read()));
    await upgraded.detachRecords('A');
    assert.equal(upgraded.growthSnapshot('A'), undefined);
    await upgraded.bindRecords('B', null);
    assert.equal((await upgraded.accessGrowth('B')).size, 0);
    await assert.rejects(upgraded.read());
    await upgraded.accessGrowth('B', b => update(b, undefined, week));
    await upgraded.eraseGrowth('A');
    assert.equal(await upgraded.recordStorage.getItem(legacy), null);
    assert.equal((await upgraded.accessGrowth('B')).size, 1);
    assert.equal((await (await device('legacy')).read()).size, 0);
  });

  await t.test('two offline authors, stale editor, delete wins, no silent overwrite of simultaneous writing', async () => {
    const a = await device('one'), b = await device('two'), server = account();
    await a.write(book => update(book, undefined, practice));
    await a.sync(server.exchange);
    await b.sync(server.exchange);
    const p2 = { ...practice, name: '가', updatedAt: 2 };
    const p3 = { ...practice, name: '나', updatedAt: 3 };
    await a.write(book => update(update(book, practice, p2), undefined, entry));
    await assert.rejects(a.write(book => update(book, practice, p3)));
    await b.write(book => update(update(book, practice, p3), undefined, { ...entry, id: 'other' }));
    await a.sync(server.exchange);
    await b.sync(server.exchange);
    await a.sync(server.exchange);
    const pages = await a.read();
    assert.deepEqual(exportPages(pages), exportPages(await b.read()));
    assert.deepEqual(current(pages.get(practicesKey)).copies, [p2]);
    assert.equal(current(pages.get(keyOf(entry))).items.length, 2);
    await a.write(book => update(book, entry, undefined));
    await b.write(book => update(book, entry, { ...entry, next: '3장' }));
    await a.sync(server.exchange);
    await b.sync(server.exchange);
    assert.deepEqual(current((await b.read()).get(keyOf(entry))).deletedIds, ['e']);
  });

  await t.test('undo after a restart still supersedes our edit whose acknowledgement was lost before restart', async () => {
    const d = await device('late-undo'), server = account();
    await d.write(book => update(book, undefined, practice));
    await d.sync(server.exchange);
    const renamed = { ...practice, name: '이름 변경', updatedAt: 2 };
    await d.write(book => update(book, practice, renamed));
    await assert.rejects(d.sync(async (known, changes) => {
      await server.exchange(known, changes);
      throw Error('no reply');
    }));
    const fresh = await device('late-undo');
    await fresh.write(book => update(book, renamed, practice));
    const anotherRestart = await device('late-undo');
    await anotherRestart.sync(server.exchange);
    assert.deepEqual(server.rows.get(practicesKey)?.payload, base);
  });

  await t.test('a lost disk acknowledgement never lets a later edit drop the preceding item', async () => {
    const d = await device('after-save');
    await d.read();
    await d.recordStorage.setItem('fail', 'after');
    await assert.rejects(d.write(book => update(book, undefined, practice)));
    await d.recordStorage.removeItem('fail');
    await d.write(book => update(book, undefined, { ...practice, id: 'another' }));
    const fresh = await device('after-save');
    assert.deepEqual(current((await fresh.read()).get(practicesKey)).items.map(v => v.id), ['p', 'another']);
  });

  await t.test('an undo saved during a lost response survives reboot and resubmission', async () => {
    const d = await device('undo'), server = account();
    await d.write(book => update(book, undefined, practice));
    await d.sync(server.exchange);
    const renamed = { ...practice, name: '영어', updatedAt: 2 };
    await d.write(book => update(book, practice, renamed));
    await assert.rejects(d.sync(async (known, changes) => {
      await server.exchange(known, changes);
      await d.write(book => update(book, renamed, practice));
      throw Error('lost response');
    }));
    const fresh = await device('undo');
    await fresh.sync(server.exchange);
    assert.deepEqual(server.rows.get(practicesKey)?.payload, base);
    assert.deepEqual(current((await fresh.read()).get(practicesKey)), base);
    assert.equal((await fresh.read()).get(practicesKey)?.unconfirmed, undefined);
  });

  await t.test('a file with only deletion markers survives restart and never deletes remote work', async () => {
    const d = await device('markers'), server = account();
    const markers = readPage(practicesKey, { ...base, items: [], deletedIds: ['p'] });
    await d.write(book => importPage(book, practicesKey, markers));
    const fresh = await device('markers');
    assert.deepEqual(JSON.parse(exportPages(await fresh.read())[practicesKey]), markers);
    await fresh.sync(server.exchange);
    assert.equal(server.rows.size, 0);
    server.rows.set(practicesKey, { record_key: practicesKey, revision: 1, payload: base });
    await fresh.sync(server.exchange);
    assert.deepEqual(current((await fresh.read()).get(practicesKey)), base);
  });

  await t.test('invalid JSON, missing parts and future local or remote versions are never empty editable rows', async () => {
    const key = growthPrefix('A') + practicesKey;
    const d = await device('bad');
    const server = account();
    await d.recordStorage.setItem(key, '~dayframe-record-parts:9007199254740992');
    await assert.rejects((await device('bad')).read(), /Incomplete local record/);
    for (const broken of ['{', '~dayframe-record-parts:2', '{"version":2}', JSON.stringify({ version: 1, revision: 1, base: { ...base, version: 2 } })]) {
      await d.recordStorage.setItem(key, broken);
      const fresh = await device('bad');
      await assert.rejects(fresh.write(b => update(b, undefined, practice)));
      await fresh.sync(server.exchange);
      assert.equal(await d.recordStorage.getItem(key), broken === '~dayframe-record-parts:2' ? null : broken);
    }
    const modern = await device('remote');
    await modern.write(b => update(b, undefined, practice));
    server.rows.set(practicesKey, { record_key: practicesKey, revision: 1, payload: { version: 2 } });
    await modern.sync(server.exchange);
    assert.equal(modern.growthSnapshot('A'), null);
    await assert.rejects(modern.write(b => update(b, practice, undefined)));
    assert.deepEqual(server.rows.get(practicesKey)?.payload, { version: 2 });
    const reboot = await device('remote');
    await assert.rejects(reboot.write(b => update(b, practice, undefined)));
    assert.equal(reboot.growthSnapshot('A'), null);
    await reboot.sync(server.exchange);
    reboot.retryGrowth('A');
    assert.equal(reboot.growthSnapshot('A'), null);
    server.rows.set(practicesKey, { record_key: practicesKey, revision: 2, payload: { ...base, items: [] } });
    await reboot.sync(server.exchange);
    assert.deepEqual(current((await reboot.read()).get(practicesKey)).items, [practice]);
  });
});

test('growth file roundtrip is additive, cannot execute a pending action, replace work or apply a deletion', async () => {
  const pages = exportPages([practice, entry, week].reduce<Book>((book, v) => update(book, undefined, v), new Map()));
  assert.equal(isDeviceStoreKey(practicesKey), false);
  const empty = { profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [] };
  const backup = buildBackup(empty, pages, { version: '1', update: '' }, new Date(),
    { owner: 'A', partial: true, bucket: [], deletedIds: [] });
  const bytes = [...encodeBackup(backup)];
  const restored = await decodeBackup(async () => bytes.shift() ?? new Uint8Array());
  assert.deepEqual(restored.device, pages);
  assert.deepEqual(mergeDevice(pages, restored.device), {});
  const older = { [practicesKey]: JSON.stringify({ ...base, items: [{ ...practice, name: 'old' }] }) };
  assert.deepEqual(mergeDevice(pages, older), {});
  assert.deepEqual(mergeDevice(pages, { [practicesKey]: JSON.stringify({ ...base, items: [], deletedIds: ['p'] }) }), {});
  assert.deepEqual(mergeDevice(older, {}), {});
  assert.throws(() => sanitizeDevice({ [practicesKey]: '{"version":2}' }));
  assert.throws(() => readPage(daysKey + '/2026-12-14', { ...base, items: [entry, entry] }));
  assert.throws(() => readPage(practicesKey, { ...base, items: [{ ...practice, name: 2 }] }));
});
