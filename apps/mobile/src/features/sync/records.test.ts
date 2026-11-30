import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diaryKey, type Json, mergeRecord, pack, same, unpack } from './records.ts';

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
