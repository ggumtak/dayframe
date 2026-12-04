import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diaryKey, isRetiredStorageKey, type Json, mergeRecord, pack, recordKeys, retiredRecordKeys, same, unpack } from './records.ts';

const date = '2026-11-30';
const key = diaryKey + '/' + date;
const entry = (content: string) => ({ date, content, promptUsed: null });
test('legacy diaries migrate individually and a concurrent edit preserves both full texts', () => {
  const a = '가'.repeat(50_000), b = '나'.repeat(50_000);
  const records = unpack(diaryKey, JSON.stringify({ [date]: entry(a) }));
  const merged = mergeRecord(key, null, records[key], entry(b));
  assert.deepEqual(merged, { ...entry(a), otherTexts: [b] });
  assert.deepEqual(unpack(diaryKey,pack(diaryKey,{ [key]: merged })), { [key]: merged });
  assert.deepEqual(mergeRecord(key,entry(b),merged,entry(b)), merged);
});
test('an unchanged offline device accepts deletion and cannot resurrect the day', () => {
  assert.equal(mergeRecord(key,entry('before'),entry('before'),null), null);
  assert.deepEqual(mergeRecord(key,entry('before'),entry('edited'),null), entry('edited'));
  assert.deepEqual(unpack(diaryKey,pack(diaryKey,{[key]:null})), {});
});
test('independent template edits and deletions survive, including JSONB key reordering', () => {
  const k = 'dayframe-checklist-templates';
  const base = [{ id:'a', title:'a' },{ id:'b',title:'b' }];
  const merged = mergeRecord(k,base,[{ id:'a',title:'new' }, ...base.slice(1)],[base[0],{id:'c',title:'c'}]);
  assert.deepEqual(merged,[{ id:'a',title:'new' }, {id:'c',title:'c'}]);
  assert.ok(same({a:1,b:['1','2']},{b:['1','2'],a:1}));
});
test('receiving a remote version while an acknowledged write is in flight keeps the subsequent local edit', () => {
  const sent: Json = entry('upload');
  assert.deepEqual(mergeRecord(key,sent,entry('still typing'),sent),entry('still typing'));
  assert.deepEqual(mergeRecord(key,sent,entry('phone'),entry('tablet')), { ...entry('phone'), otherTexts:['tablet'] });
});
test('the retired quest rows are no longer synced, and only their local copies count as retired', () => {
  for (const retired of retiredRecordKeys) assert.equal(recordKeys.includes(retired), false);
  assert.equal(isRetiredStorageKey('dayframe-rpg-state-v1'), true);
  assert.equal(isRetiredStorageKey('dayframe-rpg-state-v2'), true);
  assert.equal(isRetiredStorageKey('record-parts/dayframe-rpg-state-v2/0'), true);
  assert.equal(isRetiredStorageKey('account-sync/local/user-1/dayframe-rpg-state-v2'), true);
  // The server's base row stays, so the next exchange does not download it again.
  assert.equal(isRetiredStorageKey('account-sync/base/user-1/dayframe-rpg-state-v2'), false);
  for (const kept of [...recordKeys, 'dayframe-theme', 'record-parts/' + diaryKey + '/0', 'account-sync/mirror-owner']) {
    assert.equal(isRetiredStorageKey(kept), false, kept);
  }
});

test('AI review merge guards against missing or empty timestamps instead of comparing "undefined"', () => {
  const reviewKey = 'dayframe-ai-review-v1';
  const validLocal: Json = { createdAt: '2026-11-30T10:00:00Z', review: { headline: 'local' } };
  const validNewerRemote: Json = { createdAt: '2026-12-01T10:00:00Z', review: { headline: 'remote' } };
  const missingRemote: Json = { review: { headline: 'broken remote' } };
  const emptyLocal: Json = { createdAt: '   ', review: { headline: 'empty local' } };
  const generatedRemote: Json = { generatedAt: '2026-12-02T10:00:00Z', review: { headline: 'generated' } };

  // Previously String(undefined) = "undefined" > "2026-..." caused missingRemote to overwrite validLocal!
  assert.deepEqual(mergeRecord(reviewKey, null, validLocal, missingRemote), validLocal);
  assert.deepEqual(mergeRecord(reviewKey, null, emptyLocal, validNewerRemote), validNewerRemote);
  assert.deepEqual(mergeRecord(reviewKey, null, validLocal, validNewerRemote), validNewerRemote);
  assert.deepEqual(mergeRecord(reviewKey, null, validNewerRemote, validLocal), validNewerRemote);
  assert.deepEqual(mergeRecord(reviewKey, null, validLocal, generatedRemote), generatedRemote);
  assert.deepEqual(mergeRecord(reviewKey, null, emptyLocal, missingRemote), emptyLocal);
});

test('unpack recovers safely from corrupt JSON and non-object diary blobs', () => {
  assert.deepEqual(unpack('dayframe-ai-review-v1', '{not valid json'), {});
  assert.deepEqual(unpack(diaryKey, '["not","an","object"]'), {});
  assert.deepEqual(unpack(diaryKey, 'broken-json'), {});
});
