import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import type { ReadingBookPage } from '../../../../../packages/shared/reading.ts';
import { editReadingBook, readingBook } from '../../../../../packages/shared/readingEdits.ts';
import type { Entry } from '../../../../../packages/shared/workout.ts';
import { book, mark, plan, stamp } from '../../../../../tests/readingFixtures.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { buildBackup, isDeviceStoreKey, validateBackup } from '../backup/format.ts';
import { decodeBackup, encodeBackup } from '../backup/streamFormat.ts';
import { changePlanning, planningSettings } from '../planning/state.ts';
import { maximaOf, saveMax } from '../workout/program/state.ts';
import { routines, saveEntry } from '../workout/state.ts';
import { recordKeys } from '../sync/records.ts';

import { exportReading, importReading, readingKey, readingPage, readingPrefix, saveReading } from './state.ts';

type Storage = typeof import('../sync/storage.ts');
type Exchange = Parameters<Storage['exchangeRecords']>[1];
type Row = Awaited<ReturnType<Exchange>>[number];
const owner = 'synthetic';
const day = '2028-04-02';
const first = book();
const key = readingKey(first);
const local = readingPrefix(owner) + key;
const mirror = 'account-sync/base/' + owner + '/' + key;

function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    assert.ok(changes.length <= 24);
    for (const { key, revision, value } of changes) {
      assert.match(key, /^dayframe-[a-z0-9-]+(\/\d{4}-\d{2}-\d{2})?$/);
      if (revision === (rows.get(key)?.revision ?? 0)) {
        rows.set(key, { record_key: key, revision: revision + 1, payload: structuredClone(value) });
      }
    }
    return structuredClone([...rows.values()].filter(v => known[v.record_key] !== v.revision)
      .sort((a, b) => a.record_key.localeCompare(b.record_key)).slice(0, 48));
  };
  return { rows, exchange };
}

const memory = 'data:text/javascript,' + encodeURIComponent(
  'export const rows = new Map(), reads = [], scans = []; ' +
  'export default {' +
  ' getAllKeys: async () => { scans.push(1); return [...rows.keys()] },' +
  ' multiGet: async keys => { reads.push(...keys); return keys.map(k => [k, rows.get(k) ?? null]) },' +
  ' multiSet: async pairs => {' +
  '   const writing = pairs.some(([k]) => k.startsWith("local/reading-v1/"));' +
  '   if (writing && rows.get("fault") === "before") throw Error("interrupted");' +
  '   pairs.forEach(([k,v]) => rows.set(k,v));' +
  '   if (writing && rows.get("fault") === "after") throw Error("lost reply");' +
  ' }, multiRemove: async keys => keys.forEach(k => rows.delete(k))' +
  '};',
);
let boot = 0;
async function device(name: string, legacy = false) {
  const storage: Storage = await import('../sync/storage.ts?device=' + name + '&boot=' + boot++ + (legacy ? '&legacy' : ''));
  const disk: { rows: Map<string, string>; reads: string[]; scans: number[] } = await import(memory + '#' + name);
  await storage.bindRecords(owner, owner);
  return {
    ...storage, disk,
    read: () => storage.accessReading(owner),
    sync: async (exchange: Exchange) => {
      for (let i = 0; i < 16; i++) if (!await storage.exchangeRecords(owner, exchange)) return;
      assert.fail('Reading exchange failed to converge');
    },
  };
}

test('reading through the regular account exchange, storage queue and Android chunk adapter', async t => {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const source = new URL(context.parentURL!);
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: memory + '#' + source.searchParams.get('device') };
    }
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + source.search };
    }
    if (specifier === '../reading/state.ts' && source.searchParams.has('legacy')) {
      const url = next(specifier, context).url;
      const code = 'import { readingPages as p, ReadingChanged } from "' + url +
        '"; export { ReadingChanged }; export const readingPages = { ...p, matches: () => false, loadBook: async () => new Map() };';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());

  await t.test('binding does no reading I/O and empty foreground sync shares the existing inventory', async () => {
    const withoutReading = await device('control', true);
    await withoutReading.sync(account().exchange);
    const d = await device('empty');
    assert.equal(d.readingSnapshot(owner), undefined);
    assert.equal(d.disk.scans.length, 0);
    assert.ok(!recordKeys.includes(key));
    await d.sync(account().exchange);
    assert.deepEqual(d.disk.scans, withoutReading.disk.scans);
    assert.deepEqual(d.disk.reads, withoutReading.disk.reads);
    const count = d.disk.reads.length;
    await d.sync(account().exchange);
    assert.deepEqual(d.disk.scans, withoutReading.disk.scans);
    assert.equal(d.disk.reads.length, count);
    assert.ok(!d.disk.reads.some(k => k.includes('reading-v1')));
    assert.equal(d.readingSnapshot(owner)?.size, 0);
  });

  await t.test('batch limits, simultaneous offline edits, durable publications and no idle notifications', async () => {
    const server = account();
    const a = await device('phone'), b = await device('tablet');
    let events = 0;
    const stop = a.onRecordChange(readingPrefix(owner), () => { events++; });
    await a.accessReading(owner, pages => {
      let result = saveReading(pages, undefined, plan());
      for (let i = 1; i <= 55; i++) result = saveReading(result, undefined, book(i));
      return result;
    });
    await a.sync(server.exchange);
    assert.equal(server.rows.size, 56);
    await b.sync(server.exchange);
    assert.equal((await b.read()).size, 56);
    await a.accessReading(owner, pages => saveReading(pages, first, mark(first, day, 70, 40)));
    await b.accessReading(owner, pages => saveReading(pages, first, mark(first, day, 90, 42)));
    await a.sync(server.exchange);
    await b.sync(server.exchange);
    await a.sync(server.exchange);
    const merged = readingPage(await a.read(), key) as ReadingBookPage;
    assert.equal(merged.marks[day].head.value, 90);
    assert.equal(merged.marks[day].copies[0].value, 70);
    assert.deepEqual(exportReading(await a.read()), exportReading(await b.read()));
    const before = events;
    await a.sync(server.exchange);
    assert.equal(events, before);
    stop();
    assert.ok(!a.disk.rows.has(key) && !a.disk.rows.has(mirror));
    assert.ok(a.disk.rows.has(local));
    const restarted = await device('phone');
    assert.equal(restarted.readingSnapshot(owner), undefined);
    await restarted.sync(async (known, changes) => {
      assert.equal(known[key], server.rows.get(key)?.revision);
      assert.equal(changes.length, 0);
      return [];
    });
    assert.deepEqual(readingPage(await restarted.read(), key), merged);
  });

  await t.test('old opaque caches never acknowledge a reading revision and downgrades do not edit it', async () => {
    const server = account();
    server.rows.set(key, { record_key: key, revision: 9, payload: first });
    const old = await device('upgrade', true);
    await old.sync(async (known, changes) => {
      assert.ok(!changes.some(row => row.key === key));
      return server.exchange(known, changes);
    });
    assert.ok(old.disk.rows.has(mirror));
    const upgraded = await device('upgrade');
    await upgraded.sync(async (known, changes) => {
      assert.equal(known[key], undefined);
      assert.equal(changes.length, 0);
      return server.exchange(known, changes);
    });
    const edit = mark(first, day, 50);
    await upgraded.accessReading(owner, pages => saveReading(pages, first, edit));
    const downgrade = await device('upgrade', true);
    await downgrade.sync(server.exchange);
    assert.equal(server.rows.get(key)?.revision, 9);
    const latest = await device('upgrade');
    await latest.sync(server.exchange);
    assert.deepEqual(server.rows.get(key)?.payload, edit);
  });

  await t.test('a partial disk failure never publishes undurable progress and a retry reloads the local revision', async () => {
    const d = await device('fault');
    await d.accessReading(owner, pages => saveReading(pages, undefined, first));
    const edit = mark(first, day, 7);
    for (const phase of ['before', 'after']) {
      d.disk.rows.set('fault', phase);
      await assert.rejects(d.accessReading(owner, pages => saveReading(pages, first, edit)));
      assert.deepEqual(readingPage(d.readingSnapshot(owner)!, key), first);
      d.disk.rows.delete('fault');
      assert.deepEqual(readingPage(await d.read(), key), phase === 'before' ? first : edit);
    }
    const server = account();
    d.disk.rows.set('fault', 'before');
    await assert.rejects(d.sync(server.exchange));
    d.disk.rows.delete('fault');
    await d.sync(server.exchange);
    assert.equal(server.rows.get(key)?.revision, 1);
    assert.deepEqual(server.rows.get(key)?.payload, edit);
  });

  await t.test('a correction while uploading survives the server accepting a request then timing out', async () => {
    const server = account();
    const d = await device('timeout');
    const logged = mark(first, day, 20);
    await d.accessReading(owner, pages => saveReading(pages, undefined, logged));
    const corrected = mark(logged, day, 10, 500);
    await assert.rejects(d.sync(async (known, changes) => {
      await server.exchange(known, changes);
      await d.accessReading(owner, pages => saveReading(pages, logged, corrected));
      throw Error('network');
    }));
    const restarted = await device('timeout');
    await restarted.sync(server.exchange);
    assert.deepEqual(server.rows.get(key)?.payload, corrected);
    assert.equal(server.rows.get(key)?.revision, 2);
  });

  for (const final of [30, 55]) await t.test('a timed-out upload landing after the retry snapshot cannot replace ' + final, async () => {
    const { exchange } = account();
    const a = await device('delayed-' + final);
    const routine = (n: number): Entry => ({ id: 'plan', name: String(n), start: 0, end: 0, blocks: [[['squat', [['5', '4', 30, false]]]]] });
    const max = (benchKg: number) => ({ id: 'max', date: day, benchKg });
    let page: ReturnType<typeof mark> | undefined;
    const write = async (n: number, op: number, old?: number) => {
      const next = mark(page ?? first, day, n, op);
      await a.accessReading(owner, pages => saveReading(pages, page, next));
      page = next;
      await a.accessWorkouts(owner, book => saveEntry(book, routine(n), old ? routine(old) : undefined));
      await a.accessPrograms(owner, book => saveMax(book, max(n), old ? max(old) : undefined));
      await a.accessPlanning(owner, book => changePlanning(book, { cutoffMinutes: n * 10 }));
    };
    await write(30, 201);
    await a.sync(exchange);
    await write(60, 202, 30);
    let delayed: Parameters<Exchange>;
    await assert.rejects(a.sync(async (...request) => {
      delayed = structuredClone(request);
      throw Error('timeout');
    }), /timeout/);
    await write(final, 203, 60);
    await a.exchangeRecords(owner, async (...request) => {
      const reply = await exchange(...request);
      await exchange(...delayed);
      return reply;
    });
    await a.sync(exchange);
    const peer = await device('peer-' + final);
    await peer.sync(exchange);
    assert.deepEqual([
      maximaOf(await peer.accessPrograms(owner)), routines(await peer.accessWorkouts(owner)),
      planningSettings(await peer.accessPlanning(owner)).cutoffMinutes, readingPage(await peer.read(), key),
    ], [[max(final)], [routine(final)], final * 10, page]);
  });

  await t.test('switching accounts keeps unsent edits separate, ignores a late response and erases only the requested owner', async () => {
    const server = account();
    const a = await device('switch');
    await a.accessReading(owner, pages => saveReading(pages, undefined, first));
    await a.exchangeRecords(owner, async (known, changes) => {
      await a.detachRecords(owner);
      await a.bindRecords('other', null);
      return server.exchange(known, changes);
    });
    assert.equal(a.readingSnapshot(owner), undefined);
    await assert.rejects(a.read());
    assert.equal((await a.accessReading('other')).size, 0);
    const other = book(2);
    await a.accessReading('other', pages => saveReading(pages, undefined, other));
    await a.detachRecords('other');
    await a.bindRecords(owner, null);
    assert.deepEqual((await a.read()).get(key)?.pending, first);
    a.disk.rows.set(mirror, 'older-client-copy');
    a.disk.rows.set('record-parts/' + mirror + '/3', 'orphan');
    a.disk.rows.set('record-parts/' + local + '/2', 'orphan');
    await a.eraseReading(owner);
    assert.equal(a.readingSnapshot(owner), null);
    await assert.rejects(a.read());
    assert.ok(![...a.disk.rows.keys()].some(k => k.includes(local) || k.includes(mirror)));
    await a.detachRecords(owner);
    await a.bindRecords('other', null);
    assert.deepEqual(readingPage(await a.accessReading('other'), readingKey(other)), other);
  });

  await t.test('an unsupported revision is isolated across restart and a repaired server page unlocks local edits', async () => {
    const server = account();
    const d = await device('protected');
    const pending = mark(first, day, 60);
    await d.accessReading(owner, pages => saveReading(pages, undefined, pending));
    server.rows.set(key, { record_key: key, revision: 1, payload: { version: 2 } });
    await d.sync(server.exchange);
    assert.equal(d.readingSnapshot(owner), null);
    await assert.rejects(d.read());
    const restarted = await device('protected');
    await assert.rejects(restarted.read());
    await restarted.sync(async (known, changes) => {
      assert.equal(changes.length, 0);
      return server.exchange(known, changes);
    });
    assert.equal((await restarted.accessGrowth(owner)).size, 0);
    server.rows.set(key, { record_key: key, revision: 2, payload: first });
    await restarted.sync(server.exchange);
    assert.deepEqual(readingPage(await restarted.read(), key), pending);
    assert.deepEqual(server.rows.get(key)?.payload, pending);
  });

  await t.test('unreadable local data does not upload, disappear, or stop unrelated records', async () => {
    const d = await device('broken');
    d.disk.rows.set(local, '~dayframe-record-parts:2');
    d.disk.rows.set('record-parts/' + local + '/0', 'incomplete');
    const server = account();
    server.rows.set(key, { record_key: key, revision: 1, payload: first });
    await d.sync(server.exchange);
    await assert.rejects(d.read());
    assert.equal((await d.accessGrowth(owner)).size, 0);
    assert.equal(d.disk.rows.get(local), '~dayframe-record-parts:2');
    assert.equal(server.rows.get(key)?.revision, 1);
  });

  await t.test('a large acknowledged book plus an offline edit survive chunking, restart and acknowledgement', async () => {
    const d = await device('chunks');
    const server = account();
    const pages = book(1, 2000, '2025-01-01');
    for (let i = 1; i <= 1024; i++) {
      const date = new Date(Date.UTC(2025, 0, i)).toISOString().slice(0, 10);
      pages.marks[date] = { head: { ...stamp(date, 1000 + i), value: i }, copies: [] };
    }
    await d.accessReading(owner, replica => saveReading(replica, undefined, pages));
    await d.sync(server.exchange);
    const updated = editReadingBook(pages, stamp(day, 6000), { finishedOn: day });
    await d.accessReading(owner, replica => saveReading(replica, pages, updated));
    assert.match(d.disk.rows.get(local)!, /^~dayframe-record-parts:/);
    const restarted = await device('chunks');
    assert.deepEqual(readingPage(await restarted.read(), key), updated);
    await restarted.sync(server.exchange);
    assert.deepEqual(server.rows.get(key)?.payload, updated);
    assert.ok(![...d.disk.rows.keys()].some(k => k.startsWith('record-parts/' + local + '/')));
  });
});

test('reading backups round-trip through v2, filter private envelopes and reject unknown record versions', async () => {
  const removed = editReadingBook(first, stamp(day, 45), { shelf: 'removed' });
  const source = [plan(2), removed, mark(book(2, null), day, 20)];
  const records = Object.fromEntries(source.map(p => [readingKey(p), JSON.stringify(p)]));
  assert.equal(isDeviceStoreKey(key), false);
  assert.equal(isDeviceStoreKey(local), false);
  const built = buildBackup({
    profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [],
  }, { ...records, [local]: 'private', [mirror]: 'private' }, { version: 'test', update: 'test' },
  new Date('2028-04-01T12:00:00Z'), { owner, partial: true, deletedIds: [], bucket: [] });
  assert.deepEqual(built.device, records);
  const iterator = encodeBackup(built);
  const restored = await decodeBackup(async () => iterator.next().value ?? new Uint8Array());
  assert.deepEqual(restored.device, records);
  const current = { [key]: JSON.stringify(first) };
  const writes = mergeDevice(current, restored.device);
  assert.equal(writes[key], undefined);
  assert.equal(Object.keys(writes).length, 2);
  const imported = Object.entries(mergeDevice({}, restored.device))
    .reduce((result, [k, raw]) => importReading(result, k, raw), new Map());
  assert.deepEqual(exportReading(imported), records);
  assert.equal(readingBook(readingPage(imported, key) as ReadingBookPage).status, 'removed');
  assert.deepEqual(mergeDevice(records, records), {});
  assert.throws(() => sanitizeDevice({ [key]: JSON.stringify({ ...first, version: 2 }) }));
  assert.equal(validateBackup({ ...restored, device: { [key]: JSON.stringify({ version: 2 }) } }).ok, false);
});
