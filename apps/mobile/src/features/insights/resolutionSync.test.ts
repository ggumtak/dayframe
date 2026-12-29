import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

import {
  dayLines, type LineDay, lineText, type LineWriting, parseLines, resolutionLinesKey, writeLine,
} from '../../../../../packages/shared/resolutionLines.ts';

type Storage = typeof import('../sync/storage.ts');
const disks: Record<string, Map<string, string>> = {};
Object.assign(globalThis, { lineDisks: disks });
// `released`: the sync of 3.6.0, which has never heard of these lines.
const released = '5d5dd7094f51a11d1842fd243e571edc022a3773';
const hooks = registerHooks({
  load(url, context, next) {
    const { pathname, searchParams } = new URL(url);
    const file = /\/sync\/((?:storage|records)\.ts)$/.exec(pathname)?.[1];
    if (!file || !searchParams.has('released')) return next(url, context);
    const source = execFileSync('git', ['show', released + ':apps/mobile/src/features/sync/' + file], { cwd: new URL('.', import.meta.url), encoding: 'utf8' });
    return { format: 'module-typescript', shortCircuit: true, source };
  },
  resolve(specifier, context, next) {
    const parent = context.parentURL?.startsWith('file:') ? new URL(context.parentURL) : undefined;
    if (specifier === './disk.ts' || (specifier === './records.ts' && parent?.searchParams.has('released'))) {
      const target = next(specifier, context);
      return { ...target, url: target.url + parent!.search };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const device = parent!.searchParams.get('device') ?? 'none';
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
      const disk = globalThis.lineDisks['${device}'] ??= new Map();
      export default {
        getAllKeys: async () => [...disk.keys()], multiGet: async keys => keys.map(k => [k, disk.get(k) ?? null]),
        multiSet: async pairs => { pairs.forEach(([k, v]) => disk.set(k, v)); }, multiRemove: async keys => { keys.forEach(k => disk.delete(k)); },
        getItem: async k => disk.get(k) ?? null, setItem: async (k, v) => { disk.set(k, v); }, removeItem: async k => { disk.delete(k); },
      };`) + '#' + device };
  },
});
after(() => hooks.deregister());

const day = '2026-12-28', key = resolutionLinesKey + '/' + day, insightsKey = 'dayframe-insights-v1';
let runs = 0;
function server() {
  type Row = { record_key: string; revision: number; payload: LineDay };
  const rows = new Map<string, Row>();
  const exchange = (lost = false) => async (known: Record<string, number>, changes: { key: string; revision: number; value: unknown }[]) => {
    for (const change of changes) {
      // The account_records check of the live server.
      assert.match(change.key, /^dayframe-[a-z0-9-]+(\/[0-9]{4}-[0-9]{2}-[0-9]{2})?$/);
      const revision = rows.get(change.key)?.revision ?? 0;
      if (revision === change.revision) rows.set(change.key, { record_key: change.key, revision: revision + 1, payload: structuredClone(change.value) as LineDay });
    }
    if (lost) throw Error('lost reply');
    return [...rows.values()].filter(row => (known[row.record_key] ?? 0) !== row.revision).slice(0, 48).map(row => structuredClone(row));
  };
  return { rows, exchange };
}
async function phone(name: string, query = '', owner = 'a') {
  let storage: Storage = await import('../sync/storage.ts?device=' + name + '&run=' + ++runs + query);
  await storage.bindRecords(owner, null);
  const read = async () => parseLines(JSON.parse(await storage.recordStorage.getItem(resolutionLinesKey) ?? '{}'));
  return {
    read,
    get storage() { return storage; },
    async restart(next: string, from: string | null, nextQuery = '') {
      owner = next;
      storage = await import('../sync/storage.ts?device=' + name + '&run=' + ++runs + nextQuery);
      await storage.bindRecords(next, from);
    },
    async write(writing: Partial<LineWriting>, now?: number) {
      const old = await read();
      const map = writeLine(old, day, dayLines(old[day])[0] ?? null, { resolutionId: 'r', situation: '', action: '', kept: true, ...writing }, 'e' + ++runs, now);
      await storage.recordStorage.setItem(resolutionLinesKey, JSON.stringify(map));
    },
    async sync(host: ReturnType<typeof server>, lost = false) {
      if (lost) { await assert.rejects(storage.exchangeRecords(owner, host.exchange(true))); return; }
      for (let i = 0; i < 8; i++) if (!await storage.exchangeRecords(owner, host.exchange())) return;
      assert.fail('sync did not settle');
    },
  };
}
const name = (label: string) => label + '-' + ++runs;
const say = (row: LineDay | undefined) => dayLines(row).map(lineText).join(' | ');
const text = async (p: Awaited<ReturnType<typeof phone>>) => say((await p.read())[day]);

test('one phone with a poor connection never doubles its own line', async () => {
  const host = server(), one = await phone(name('one'));
  await one.write({ action: '하나' });
  await one.sync(host, true);
  await one.write({ action: '둘' });
  await one.sync(host, true);
  await one.write({ action: '셋' });
  await one.sync(host);
  assert.equal(await text(one), '나는 셋');
  assert.equal(say(host.rows.get(key)!.payload), '나는 셋');
});

test('two phones offline keep both lines and settle on the same one; a clear reaches the other', async () => {
  const host = server(), one = await phone(name('one')), two = await phone(name('two'));
  await one.write({ situation: '회의', action: '들었다' }, 1000);
  await two.write({ action: '쉬었다' }, 2000);
  for (let i = 0; i < 3; i++) { await one.sync(host); await two.sync(host); }
  assert.equal(await text(one), '나는 쉬었다 | 회의 때, 나는 들었다');
  assert.deepEqual(await one.read(), await two.read());
  const revision = host.rows.get(key)!.revision;
  for (let i = 0; i < 3; i++) { await one.sync(host); await two.sync(host); }
  assert.equal(host.rows.get(key)!.revision, revision);
  await two.write({});
  await two.sync(host);
  await one.sync(host);
  assert.equal(await text(one), '회의 때, 나는 들었다', 'only the line that was cleared');
  await one.write({});
  await one.sync(host);
  await two.sync(host);
  assert.equal(await text(two), '');
});

test('a clock put back, a second correction and a lost reply never take the other phone’s writing', async () => {
  const host = server(), one = await phone(name('one')), two = await phone(name('two'));
  await one.write({ action: '처음' }, 100_000);
  await one.sync(host);
  await two.sync(host);
  await one.write({ action: '하나' }, 50_000);
  await one.write({ action: '하나 고침' }, 50_000);
  await two.write({ action: '둘' }, 50_000);
  await two.sync(host, true);
  await one.sync(host, true);
  for (let i = 0; i < 3; i++) { await two.sync(host); await one.sync(host); }
  assert.deepEqual((await text(one)).split(' | ').sort(), ['나는 둘', '나는 하나 고침']);
  assert.deepEqual(await one.read(), await two.read());
});

test('another account and an older app never take or delete the lines', async () => {
  const host = server(), other = server(), label = name('shared'), one = await phone(label), old = await phone(name('old'), '&released');
  await one.write({ action: '내 것' });
  await one.sync(host);
  await old.sync(host);
  await old.storage.recordStorage.setItem(insightsKey, JSON.stringify([{ id: 'i', kind: 'insight', text: '말', createdAt: '2026-12-28T00:00:00.000Z' }]));
  await old.sync(host);
  assert.equal(say(host.rows.get(key)!.payload), '나는 내 것');
  // The older phone is updated: the line it already received shows, and nothing is sent back.
  await old.restart('a', 'a');
  await old.sync(host);
  assert.equal(await text(old), '나는 내 것');
  assert.equal(host.rows.get(key)!.revision, 1);

  await one.restart('b', 'a');
  assert.deepEqual(await one.read(), {});
  await one.sync(other);
  assert.equal(other.rows.has(key), false);
  await one.restart('a', 'b');
  assert.equal(await text(one), '나는 내 것');
});
