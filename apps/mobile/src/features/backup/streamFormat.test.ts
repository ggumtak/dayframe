import { catalogKey, checksKey } from '../../../../../packages/shared/habitSteps.ts';
import { editStep, exportSteps } from '../habitSteps/state.ts';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';

import { legacyMemoCopiesKey, mistakeMemoKey, rewriteKey, weeklyMemoKey } from '../sync/records.ts';
import { mergeDevice } from './device.ts';
import { buildBackup } from './format.ts';
import { BLOCK_SIZE, decodeBackup, encodeBackup } from './streamFormat.ts';

const now = new Date('2026-12-12T01:00:00Z');
const profile = {
  id: 'synthetic', display_name: '오프라인', timezone: 'Asia/Seoul', new_task_date: 'none' as const, created_at: now.toISOString(),
};
const fixture = buildBackup({
  profile, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
  habits: [], habit_logs: [], focus_sessions: [],
}, { 'dayframe-theme': 'dark' }, { version: 'synthetic', update: '기본' }, now, {
  owner: profile.id, partial: true,
  bucket: [{ id: 'b', title: '⛰ 설악산', done: false }, { id: 'a', title: '🚲', done: true }], deletedIds: ['c'],
});

function decode(bytes: Uint8Array, step = BLOCK_SIZE) {
  let cursor = 0;
  return decodeBackup(async () => {
    const chunk = bytes.subarray(cursor, cursor + step);
    cursor += chunk.length;
    return chunk;
  });
}

const sample = Buffer.concat([...encodeBackup(fixture)]);
const body = sample.subarray(0, sample.lastIndexOf(10, -2) + 1);
const footer = sample.subarray(body.length);

test('v2 uses standard CRC-32 and survives 1-byte reads through UTF-8, header, bucket order and tombstones', async () => {
  assert.deepEqual(JSON.parse(footer.toString()), ['end', body.toString().split('\n').length - 1, crc32(body)]);
  assert.deepEqual(await decode(sample, 1), fixture);
});

test('v2 round-trips all six notebooks and the legacy box value and omits unknown ones', async () => {
  const key = 'dayframe-diary-section';
  for (const value of ['thought', 'rewrite', 'mistake', 'insight', 'bucket', 'note', 'box', 'invalid']) {
    const file = buildBackup(fixture.server, { [key]: value }, fixture.app, now);
    const restored = await decode(Buffer.concat([...encodeBackup(file)]));
    assert.deepEqual(mergeDevice({}, restored.device), value === 'invalid' ? {} : { [key]: value });
  }
});

test('v2 round-trips a separate choice, explicit clear and older files without a marker', async () => {
  const key = 'dayframe-insights-v1', marker = 'dayframe-active-resolution-v1';
  const row = { id: 'r', kind: 'resolve', text: 'read', createdAt: now.toISOString() };
  for (const id of ['r', null, undefined]) {
    const device = { [key]: JSON.stringify([row]), ...(id !== undefined && { [marker]: JSON.stringify({ id, at: now.toISOString() }) }) };
    const file = buildBackup(fixture.server, device, fixture.app, now);
    const restored = await decode(Buffer.concat([...encodeBackup(file)]));
    assert.deepEqual(mergeDevice({}, restored.device), device);
  }
});

test('multi-megabyte diary and large individual row round-trip in bounded blocks', async () => {
  const pair = { original: '솔직한 마음'.repeat(8000), rewrite: '새로운 시선'.repeat(8000) };
  const device = {
    [rewriteKey]: JSON.stringify({ '2026-12-11': pair, '2026-12-12': { ...pair, rewrite: '', draft: '그래도' } }),
    'dayframe-diary-entries-v1': JSON.stringify(Object.fromEntries(Array.from({ length: 25 }, (_, n) => [
      `2026-12-${String(n + 1).padStart(2, '0')}`, { content: '일기🧑‍🚀\n"'.repeat(5200) },
    ]))),
  };
  const backup = buildBackup({
    ...fixture.server,
    projects: [{ id: 'project', name: '🌱'.repeat(60_000), user_id: profile.id, position: 0, created_at: now.toISOString() }],
  }, device, fixture.app, now);
  assert.ok(Buffer.byteLength(backup.device['dayframe-diary-entries-v1']) > 2_000_000);
  const iterator = encodeBackup(backup);
  let size = 0;
  const result = await decodeBackup(async () => {
    const block = iterator.next();
    if (block.done) return new Uint8Array();
    assert.ok(block.value.length <= BLOCK_SIZE);
    size += block.value.length;
    return block.value;
  });
  assert.ok(size > 2_000_000);
  assert.deepEqual(result, backup);
  const rewrites = JSON.parse(result.device[rewriteKey]);
  assert.equal(rewrites['2026-12-11'].original, pair.original);
  assert.equal(rewrites['2026-12-11'].rewrite, pair.rewrite);
  assert.equal(rewrites['2026-12-12'].draft, '그래도');
});

test('a cut-off transfer, changed data, trailing bytes or a raw v2 JSON never reaches preview', async () => {
  for (const bad of [
    body, sample.subarray(0, sample.length - 1), Buffer.from(sample.toString().replace('dark', 'light')),
    Buffer.concat([sample, footer]), Buffer.from(JSON.stringify(fixture)), Buffer.from('wrong file'),
  ]) await assert.rejects(decode(bad, 17), /not-json|not-backup/);
  let reads = 0;
  await assert.rejects(decodeBackup(async () => {
    if (reads++) throw new Error('USB disconnected');
    return body;
  }), /USB disconnected/);
  assert.deepEqual(await decode(sample), fixture);
});

test('reject malformed or mixed account rows even with a recomputed checksum', async () => {
  for (const row of [['device', 'dayframe-theme', 'light'], ['part', 'unfinished'], ['__proto__', {}],
    ['tags', { id: 'z', name: '다른 계정', user_id: 'foreign', created_at: now.toISOString() }]]) {
    const changed = Buffer.concat([body, Buffer.from(JSON.stringify(row) + '\n')]);
    const end = JSON.stringify(['end', changed.toString().split('\n').length - 1, crc32(changed)]) + '\n';
    await assert.rejects(decode(Buffer.concat([changed, Buffer.from(end)])), /not-backup/);
  }
});

test('v1 JSON remains readable and oversized legacy or unterminated v2 records stop early', async () => {
  const old = { format: fixture.format, version: 1, server: fixture.server, device: fixture.device };
  const result = await decode(Buffer.from(JSON.stringify(old, null, 2)), 3);
  assert.equal(result.version, 1);
  assert.equal(result.owner, profile.id);
  assert.deepEqual(result.device, fixture.device);
  await assert.rejects(decode(Buffer.from(JSON.stringify({ ...old, version: 3 }))), /newer-version/);
  await assert.rejects(decode(Buffer.concat([body, Buffer.alloc(BLOCK_SIZE + 1, 32)])), /too-large/);
  const spaces = new Uint8Array(BLOCK_SIZE).fill(32);
  await assert.rejects(decodeBackup(async () => spaces), /too-large/);
  let reads = 0;
  await assert.rejects(decodeBackup(async () => {
    reads++;
    return Buffer.from('PK\x03\x04' + 'binary'.repeat(32));
  }), /not-json/);
  assert.equal(reads, 1);
});

test('Android integration with a simulated SAF provider: cancellation, account switch, interrupted and complete writes', async t => {
  const source = `export const Directory = {}, File = {}, Paths = {}, FileMode = { ReadOnly: 'r', WriteOnly: 'w' };`;
  const provider = 'data:text/javascript,' + encodeURIComponent(source);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === 'expo-file-system') return { shortCircuit: true, url: provider };
    if (specifier === 'react-native') return { shortCircuit: true, url: 'data:text/javascript,export const Platform={OS:"android"}' };
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { Directory, File } = await import(provider);
  const { pickFile, saveFile } = await import('./streamIO.ts');
  Directory.pickDirectoryAsync = async () => { throw new Error('Picker was cancelled'); };
  File.pickFileAsync = async () => ({ canceled: true });
  assert.deepEqual(await saveFile(fixture), { saved: false });
  assert.equal(await pickFile(), null);

  const events: string[] = [];
  const blocks: Uint8Array[] = [];
  const file = {
    open(mode: string) {
      events.push(mode);
      let cursor = 0;
      return {
        close() { events.push('close'); },
        readBytes: async () => blocks[cursor++] ?? new Uint8Array(),
        writeBytes: async (bytes: Uint8Array) => { blocks.push(bytes); },
      };
    },
  };
  Directory.pickDirectoryAsync = async () => ({ createFile(name: string) {
    assert.match(name, /\.jsonl$/);
    events.push('create');
    blocks.length = 0;
    return file;
  } });
  File.pickFileAsync = async () => ({ canceled: false, result: file });
  const changed = () => { throw new Error('owner'); };
  await assert.rejects(saveFile(fixture, changed), /owner/);
  assert.deepEqual(events, []);
  await assert.rejects(saveFile(fixture, () => { if (blocks.length) changed(); }), /owner/);
  await assert.rejects(pickFile(), /not-backup/);
  assert.deepEqual(events.splice(0), ['create', 'w', 'close', 'r', 'close']);
  assert.equal((await saveFile(fixture)).saved, true);
  assert.deepEqual(await pickFile(), fixture);
  assert.deepEqual(events, ['create', 'w', 'close', 'r', 'close']);
});

test('weekly and legacy memos survive export and restore, including legacy-only v1 and v2 files', async () => {
  const legacy = { [mistakeMemoKey]: JSON.stringify('   예전 원문🌙\r\n'.repeat(8000)) };
  const device = {
    ...legacy, [legacyMemoCopiesKey]: JSON.stringify(['원문 사본']),
    [weeklyMemoKey]: JSON.stringify({
      '2026-12-05': { content: '지난주' },
      '2026-12-12': { content: '  이번 주\n', otherTexts: ['태블릿의 메모'] },
    }),
  };
  for (const source of [legacy, device]) {
    const backup = buildBackup(fixture.server, source, fixture.app, now);
    const decoded = await decode(Buffer.concat([...encodeBackup(backup)]));
    assert.deepEqual(mergeDevice({}, decoded.device), source);
    assert.deepEqual(mergeDevice(device, decoded.device), {});
  }
  const old = { format: fixture.format, version: 1, server: fixture.server, device: legacy };
  const decoded = await decode(Buffer.from(JSON.stringify(old)));
  assert.deepEqual(mergeDevice({}, decoded.device), legacy);
  assert.deepEqual(mergeDevice(device, decoded.device), {});
});

test('legacy and multiple rewrites round-trip with drafts, conflicts and deletes, and restore additively', async () => {
  const date = '2026-12-12';
  const first = { date, original: '첫 원문', rewrite: '첫 글', draft: '고치는 중',
    createdAt: date, updatedAt: date, otherVersions: [{ original: '다른 첫 원문', rewrite: '다른 글' }] };
  const second = { ...first, id: 'second', original: '둘째 원문', rewrite: '둘째 글' };
  const third = { date, id: 'third', original: '셋째 원문', rewrite: '', draft: '쓰는 중', createdAt: date, updatedAt: date };
  const multi = { ...first, more: [second, third], deletedIds: ['deleted'] };
  const device = (day: object) => ({ [rewriteKey]: JSON.stringify({ [date]: day }) });
  for (const day of [first, multi]) {
    const backup = buildBackup(fixture.server, device(day), { version: 'test', update: 'test' }, now);
    const roundTrip = await decode(Buffer.concat([...encodeBackup(backup)]), 3);
    const restored = mergeDevice({}, roundTrip.device);
    assert.deepEqual(JSON.parse(restored[rewriteKey]), { [date]: day });
    assert.deepEqual(mergeDevice(restored, roundTrip.device), {});
  }
  const oldFile = { format: fixture.format, version: 1, server: fixture.server, device: device(first) };
  const old = await decode(Buffer.from(JSON.stringify(oldFile)));
  assert.deepEqual(JSON.parse(mergeDevice({}, old.device)[rewriteKey]), { [date]: first });
  const added = mergeDevice(device(first), device(multi));
  assert.deepEqual(JSON.parse(added[rewriteKey])[date], multi);
  assert.deepEqual(mergeDevice(added, device(first)), {});
  const local = { ...first, more: [{ ...second, rewrite: '기기 수정' }] };
  const combined = mergeDevice(device(local), device(multi));
  const result = JSON.parse(combined[rewriteKey])[date];
  assert.equal(result.more[0].rewrite, '기기 수정');
  assert.deepEqual(result.more[0].otherVersions.at(-1), { original: second.original, rewrite: second.rewrite, draft: second.draft });
  assert.deepEqual(result.more[1], third);
  assert.deepEqual(mergeDevice(combined, device(multi)), {});
  const deleted = device({ date, deletedIds: ['legacy'] });
  const recovered = mergeDevice(deleted, device(first));
  assert.equal(JSON.parse(recovered[rewriteKey])[date].draft, first.draft);
  assert.deepEqual(mergeDevice(recovered, device(first)), {});
});

test('partial v2 JSONL and JSON keep pending step events, explicit false checks and links without transport metadata', async () => {
  const id = () => crypto.randomUUID(), habit = id(), step = id(), date = '2026-12-01';
  let book = editStep(new Map(), habit, date, { kind: 'add', name: 'A', title: 'B', step }, id()).next;
  book = editStep(book, habit, date, { kind: 'set', step, checked: false }, id()).next;
  book = editStep(book, habit, date, { kind: 'delete', step }, id()).next;
  book = editStep(book, habit, date, { kind: 'link', to: id() }, id()).next;
  const device = exportSteps(book);
  assert.deepEqual(Object.keys(device), [catalogKey, checksKey(date)]);
  const file = buildBackup(fixture.server, device, fixture.app, now, { owner: profile.id, partial: true, bucket: [], deletedIds: [] });
  const restored = await decode(Buffer.concat([...encodeBackup(file)]), 7);
  assert.ok(restored.partial);
  assert.deepEqual(restored.device, device);
  assert.deepEqual(mergeDevice(restored.device, device), {});
  assert.ok(!JSON.stringify(restored.device).includes('pending'));
  assert.throws(() => buildBackup(fixture.server, { [catalogKey]: '{"v":2}' }, fixture.app, now));
});

test('oversize step catalog marks a file partial without losing unrelated preview data', async () => {
  const file = { ...fixture, partial: false, device: { ...fixture.device, [catalogKey]: 'x'.repeat(4_000_001) } };
  const restored = await decode(Buffer.concat([...encodeBackup(file)]));
  assert.equal(restored.partial, true);
  assert.deepEqual(restored.skippedSteps, [catalogKey]);
  assert.deepEqual(restored.device, fixture.device);
  assert.deepEqual(restored.bucket, fixture.bucket);
});
