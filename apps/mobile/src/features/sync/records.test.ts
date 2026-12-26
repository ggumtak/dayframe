import assert from 'node:assert/strict';
import { test } from 'node:test';

import { editDayTypes, type DayTypeEdit } from '../../../../../packages/shared/dayTypeEdits.ts';
import { MAX_CUSTOM_DAY_KINDS, MAX_DAY_KIND_LABEL_CHARS, mergeDayTypeStates, parseDayTypeState } from '../../../../../packages/shared/dayTypes.ts';

import { parseDiaryMap, serializeDiaryMap, upsertDiaryEntry } from '../diary/model.ts';
import { diaryKey, domainOf, isRetiredStorageKey, type Json, mergeRecord, pack, readRecords, recordKeys, retiredRecordKeys, rewriteKey, same, unpack, weeklyMemoKey } from './records.ts';

const date = '2026-11-30';
const key = diaryKey + '/' + date;
const entry = (content: string) => ({ date, content, promptUsed: null });

test('two phones repeating yesterday’s choices on a new day keep both new selections', () => {
  const last = '2026-11-29', focus = 'dayframe-daily-focus-v1';
  const before = { date: last, mitIds: ['one'], eveningIds: ['two'] };
  const a = { date, mitIds: ['one'], eveningIds: [] };
  const b = { date, mitIds: [], eveningIds: ['two'] };
  for (const [here, there] of [[a, b], [b, a]]) {
    assert.deepEqual(mergeRecord(focus, before, here, there), { ...before, date });
  }
});

test('yesterday’s folded groups do not cancel the same choices made again today', () => {
  const folded = 'dayframe-today-folded';
  const prior = { date: '2026-11-29', keys: ['one', 'two'] };
  assert.deepEqual(mergeRecord(folded, prior, { date, keys: ['one'] }, { date, keys: ['two'] }), { ...prior, date });
});

test('using a diary alternative as the body does not dismiss it on the other phone', () => {
  const before = { ...entry('first'), createdAt: date, updatedAt: date, otherTexts: ['alternative'] };
  const typed = upsertDiaryEntry({ [date]: before }, date, 'alternative', date);
  const reopened = parseDiaryMap(serializeDiaryMap(typed));
  const here = { ...upsertDiaryEntry(reopened, date, 'new body', date)[date] };
  const there = { ...before, content: 'peer edit' };
  for (const [a, b] of [[here, there], [there, here]]) {
    const day = mergeRecord(key, before, a, b) as { content: string; otherTexts: string[] };
    assert.deepEqual([day.content, ...day.otherTexts].sort(), ['alternative', 'new body', 'peer edit']);
  }
});

test('a task or habit timing change on an older device preserves the diary cue and an explicit off still syncs', () => {
  const key = 'dayframe-reminder-overrides';
  const enabled = { tasks: {}, habits: {}, rewriteTime: '22:00' };
  const legacy = { tasks: { t: 10 }, habits: { h: '08:30' } };
  const merged = { ...legacy, rewriteTime: '22:00' };
  assert.deepEqual(mergeRecord(key, enabled, enabled, legacy), merged);
  assert.deepEqual(mergeRecord(key, enabled, legacy, enabled), merged);
  const off = { ...merged, rewriteTime: null };
  assert.deepEqual(mergeRecord(key, merged, merged, off), off);
  assert.deepEqual(mergeRecord(key, merged, off, merged), off);
});

test('rewrites travel per day separately from thoughts, preserve pairs on conflict, and accept deletions', () => {
  const row = rewriteKey + '/' + date;
  const a = { original: '내 원문', rewrite: '내 새 글' };
  const b = { original: '다른 원문', rewrite: '다른 새 글' };
  assert.ok(recordKeys.includes(rewriteKey));
  assert.equal(domainOf(row), rewriteKey);
  assert.deepEqual(unpack(rewriteKey, JSON.stringify({ [date]: a, invalid: a })), { [row]: a });
  assert.deepEqual(unpack(rewriteKey, pack(rewriteKey, { [row]: b, [key]: entry('생각') })), { [row]: b });
  const merged = mergeRecord(row, null, a, b) as Record<string, Json>;
  assert.equal(merged.original, a.original);
  assert.equal(merged.rewrite, a.rewrite);
  assert.deepEqual(merged.otherVersions, [b]);
  assert.deepEqual(mergeRecord(row, null, merged, b), merged);
  assert.deepEqual(mergeRecord(row, a, a, b), b);
  assert.deepEqual(mergeRecord(row, a, a, { original: 3, rewrite: '깨진 글' }), a);
  assert.deepEqual(mergeRecord(row, a, [], a), a);
  assert.equal(mergeRecord(row, a, a, null), null);
  assert.deepEqual(mergeRecord(row, a, b, null), b);
  assert.deepEqual(unpack(rewriteKey, pack(rewriteKey, { [row]: null })), {});
});

test('a rewrite line merges by its own clock across entry edits, clears and legacy overwrites', () => {
  const row = rewriteKey + '/' + date;
  const first = { date, id: 'one', original: '원문', rewrite: '한 줄', createdAt: date, updatedAt: date };
  const second = { ...first, id: 'two', createdAt: date + 'T02:00:00Z' };
  const line = (text: string, time: number) => ({ text, updatedAt: new Date(time).toISOString() });
  const base = { ...first, happiness: line('기준', 1) };
  const phone = { ...first, happiness: line('산책', 3) };
  const tablet = { ...first, happiness: line('낮잠', 2) };
  const clear = { ...first, happiness: line('', 4) };
  const edited = { ...base, rewrite: '수정', more: [second] };
  const legacy = { ...first, rewrite: '구버전' };
  const tied = { ...first, happiness: line('잠', 1) };
  for (const [left, right, expected] of [
    [phone, tablet, phone], [phone, clear, clear], [base, clear, clear], [base, tied, tied],
    [edited, phone, { ...edited, happiness: phone.happiness }],
    [base, legacy, { ...legacy, happiness: base.happiness }],
    [legacy, legacy, { ...legacy, happiness: base.happiness }],
    [null, base, base], [null, legacy, { ...legacy, happiness: base.happiness }],
  ]) {
    assert.deepEqual(mergeRecord(row, base, left, right), expected);
    assert.deepEqual(mergeRecord(row, base, right, left), expected);
  }
  const only = { date, deletedIds: [], happiness: phone.happiness };
  assert.deepEqual(mergeRecord(row, only, null, null), only);
  assert.deepEqual(unpack(rewriteKey, pack(rewriteKey, { [row]: only })), { [row]: only });
});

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

test('unpack recovers safely from corrupt JSON and non-object diary blobs and filters invalid diary date keys', () => {
  assert.deepEqual(unpack('dayframe-ai-review-v1', '{not valid json'), {});
  assert.deepEqual(unpack(diaryKey, '["not","an","object"]'), {});
  assert.deepEqual(unpack(diaryKey, 'broken-json'), {});
  // Only readRecords tells a row it could not read apart from an empty or cleared one.
  assert.equal(readRecords(diaryKey, 'broken-json'), undefined);
  assert.equal(readRecords(diaryKey, '["not","an","object"]'), undefined);
  assert.deepEqual(readRecords(diaryKey, null), {});
  assert.deepEqual(readRecords(diaryKey, '{}'), {});
  assert.deepEqual(
    unpack(diaryKey, JSON.stringify({ '2026-12-05': entry('ok'), 'bad-key': entry('skip') })),
    { [diaryKey + '/2026-12-05']: entry('ok') },
  );
});

test('dayframe-day-type-v1 preserves custom categories and hiddenBuiltins even if a legacy device overwrites the server row', () => {
  const dayTypeKey = 'dayframe-day-type-v1';
  const modern: Json = {
    kinds: { '2026-12-05': 'c_jjang', '2026-12-06': 'c_jugan' },
    auto: ['h1|2026-12-05'],
    week: { '1': 'c_jjang', '2': 'c_bibeon' },
    custom: [
      { id: 'c_jjang', label: '짱', icon: 'shield' },
      { id: 'c_jugan', label: '주간', icon: 'sun' },
      { id: 'c_bibeon', label: '비번', icon: 'moon' },
    ],
    hiddenBuiltins: ['work', 'rest'],
  };
  const legacyOverwrite: Json = {
    kinds: {},
    auto: ['h1|2026-12-05', 'h2|2026-12-05'],
    week: {},
  };

  // Even when local === base, a legacy remote (missing `custom`) must never wipe custom day kinds.
  const merged = mergeRecord(dayTypeKey, modern, modern, legacyOverwrite) as Record<string, Json>;
  assert.deepEqual(merged.custom, modern.custom);
  assert.deepEqual(merged.hiddenBuiltins, modern.hiddenBuiltins);
  assert.deepEqual(merged.kinds, modern.kinds);
  assert.deepEqual(merged.week, modern.week);
  assert.deepEqual(merged.auto, ['h1|2026-12-05', 'h2|2026-12-05']);

  // Conversely, a device with a legacy local copy adopts custom day kinds from a modern remote.
  const upgraded = mergeRecord(dayTypeKey, null, legacyOverwrite, modern) as Record<string, Json>;
  assert.deepEqual(upgraded.custom, modern.custom);
  assert.deepEqual(upgraded.hiddenBuiltins, modern.hiddenBuiltins);
  assert.deepEqual(upgraded.kinds, modern.kinds);
  assert.deepEqual(upgraded.week, modern.week);

  // Explicit deletion on a modern device (custom: []) still propagates cleanly.
  const explicitDelete: Json = { kinds: {}, auto: [], week: {}, custom: [] };
  assert.deepEqual(mergeRecord(dayTypeKey, modern, modern, explicitDelete), explicitDelete);
});

test('dayframe-pomodoro-progress-v1 is synced and prefers the newer date', () => {
  assert.equal(recordKeys.includes('dayframe-pomodoro-progress-v1'), true);
  const progressKey = 'dayframe-pomodoro-progress-v1';
  const older: Json = { date: '2026-12-04', groups: {}, habits: { h1: { completedSets: 2 } } };
  const newer: Json = { date: '2026-12-05', groups: {}, habits: { h1: { completedSets: 1 } } };
  assert.deepEqual(mergeRecord(progressKey, null, older, newer), newer);
  assert.deepEqual(mergeRecord(progressKey, null, newer, older), newer);
});

test('weekly memo rows validate before unchanged shortcuts and preserve competing text and copies', () => {
  const week = '2026-12-12';
  const row = weeklyMemoKey + '/' + week;
  const base = { content: '기존' };
  const phone = { content: '휴대폰', otherTexts: ['사본'] };
  const tablet = { content: '태블릿', otherTexts: ['사본', '백업'] };
  assert.match(row, /^dayframe-[a-z0-9-]+(\/[0-9]{4}-[0-9]{2}-[0-9]{2})?$/);
  assert.equal(domainOf(row), weeklyMemoKey);
  assert.deepEqual(unpack(weeklyMemoKey, pack(weeklyMemoKey, { [row]: phone, [key]: base })), { [row]: phone });
  const merged = { ...phone, otherTexts: ['사본', '백업', '태블릿'] };
  assert.deepEqual(mergeRecord(row, base, phone, tablet), merged);
  assert.deepEqual(mergeRecord(row, base, merged, tablet), merged);
  assert.deepEqual(mergeRecord(row, base, base, tablet), tablet);
  assert.deepEqual(mergeRecord(row, base, phone, base), phone);
  assert.deepEqual(mergeRecord(row, base, base, { content: '' }), { content: '' });
  assert.deepEqual(mergeRecord(row, base, base, { content: false }), base);
  assert.deepEqual(mergeRecord(row, null, [], phone), phone);
  assert.equal(mergeRecord(row, null, null, []), null);
  assert.equal(mergeRecord(weeklyMemoKey + '/2026-12-13', null, phone, tablet), null);
});

test('one rewrite row keeps independent additions, even from an empty day, and conflicts only within one id', () => {
  const key = rewriteKey + '/' + date;
  const make = (id: string, time: number) => {
    const stamp = new Date(time).toISOString();
    return { date, id, original: id + ' 원문', rewrite: id + ' 글', createdAt: stamp, updatedAt: stamp };
  };
  const a = make('a', 1), b = make('b', 2), c = make('c', 3);
  const both = { ...a, more: [b] };
  assert.deepEqual(mergeRecord(key, null, a, b), both);
  assert.deepEqual(mergeRecord(key, null, b, a), both);
  const all = { ...a, more: [b, c] };
  assert.deepEqual(mergeRecord(key, a, both, { ...a, more: [c] }), all);
  const phone = { ...b, rewrite: '휴대폰 글' }, tablet = { ...b, rewrite: '태블릿 글', draft: '편집 중' };
  const left = { ...a, more: [phone, c] }, right = { ...a, more: [tablet, c] };
  const conflict = { ...a, more: [{ ...phone, otherVersions: [
    { original: b.original, rewrite: tablet.rewrite, draft: tablet.draft },
  ] }, c] };
  assert.deepEqual(mergeRecord(key, all, left, right), conflict);
  assert.deepEqual(mergeRecord(key, right, right, conflict), conflict);
  const deleted = { ...a, more: [c], deletedIds: ['b'] };
  // Unchanged elsewhere, or with nothing to tell a change by, a deletion stands.
  assert.deepEqual(mergeRecord(key, all, deleted, all), deleted);
  assert.deepEqual(mergeRecord(key, all, all, deleted), deleted);
  assert.deepEqual(mergeRecord(key, null, deleted, left), deleted);
  assert.deepEqual(mergeRecord(key, null, right, deleted), deleted);
  // Written on elsewhere before the deletion was known, the text stays under a new id.
  const kept = (entry: typeof b) => ({ ...a, more: [{ ...entry, id: 'restore-b' }, c], deletedIds: ['b'] });
  assert.deepEqual(mergeRecord(key, all, deleted, left), kept(phone));
  assert.deepEqual(mergeRecord(key, all, right, deleted), kept(tablet));
  const withoutFirst = { ...b, more: [c], deletedIds: ['a'] };
  assert.deepEqual(mergeRecord(key, all, withoutFirst, left), { ...phone, more: [c], deletedIds: ['a'] });
  const none = { date, deletedIds: ['a', 'b', 'c'] };
  assert.deepEqual(mergeRecord(key, all, none, all), none);
  assert.deepEqual(mergeRecord(key, conflict, none, conflict), none);
  assert.deepEqual(mergeRecord(key, all, { ...all, more: [b, c, make('d', 4)] }, none),
    { ...make('d', 4), deletedIds: none.deletedIds });
});

test('a legacy rewrite of the acknowledged day cannot discard siblings, conflict copies or tombstones', () => {
  const key = rewriteKey + '/' + date;
  const first = { date, original: '처음', rewrite: '첫 글', createdAt: date, updatedAt: date };
  const extra = { ...first, id: 'second', original: '다음', draft: '작성 중', rewrite: '', otherVersions: [
    { original: '솔직한 마음', rewrite: '다른 글' },
  ] };
  const legacy = { ...first, rewrite: '구버전 수정' };
  for (const head of [first, { ...first, id: 'first' }]) {
    const base = { ...head, more: [extra], deletedIds: ['removed'] };
    const expected = { ...base, rewrite: legacy.rewrite };
    assert.deepEqual(mergeRecord(key, base, null, base), base);
    assert.deepEqual(mergeRecord(key, base, base, null), base);
    assert.deepEqual(mergeRecord(key, base, base, legacy), expected);
    assert.deepEqual(mergeRecord(key, base, legacy, base), expected);
    assert.deepEqual(mergeRecord(key, base, legacy, legacy), expected);
    assert.deepEqual(mergeRecord(key, legacy, expected, legacy), expected);
    assert.deepEqual(unpack(rewriteKey, pack(rewriteKey, { [key]: expected })), { [key]: expected });
  }
});

test('two devices giving day types one name keep both types with their dates, whichever device merges', () => {
  const key = 'dayframe-day-type-v1';
  const base = parseDayTypeState(JSON.stringify({ kinds: { '2026-12-25': 'c_b', '2026-12-26': 'c_a' }, auto: [], week: { 3: 'c_b' },
    custom: [{ id: 'c_a', label: '주간' }, { id: 'c_b', label: '야간' }] }));
  const after = (edit: DayTypeEdit) => {
    const result = editDayTypes(base, edit);
    assert.ok('state' in result);
    return result.state as unknown as Json;
  };
  const both = (a: DayTypeEdit, b: DayTypeEdit) => [[a, b], [b, a]].map(([local, remote]) => {
    const raw = mergeRecord(key, base as unknown as Json, after(local), after(remote));
    const state = parseDayTypeState(JSON.stringify(raw));
    assert.deepEqual(state, raw, 'reading the merged record drops nothing');
    return state;
  });

  for (const state of both({ action: 'update', id: 'c_a', name: '당직' }, { action: 'update', id: 'c_b', name: '당직' })) {
    assert.deepEqual(state.custom, [{ id: 'c_a', label: '당직' }, { id: 'c_b', label: '당직 2' }]);
    assert.deepEqual([state.kinds, state.week], [base.kinds, base.week]);
  }
  for (const state of both({ action: 'add', name: '휴가', newId: 'c_y' }, { action: 'add', name: '휴가', newId: 'c_x' })) {
    assert.deepEqual(Object.fromEntries(state.custom.map((item) => [item.id, item.label])), { c_a: '주간', c_b: '야간', c_x: '휴가', c_y: '휴가 2' });
  }
});

test('joined day types keep a full-length name in bounds and go past the limit rather than lose one', () => {
  const long = '가'.repeat(MAX_DAY_KIND_LABEL_CHARS);
  const state = (from: number) => ({ kinds: {}, auto: [], week: {},
    custom: Array.from({ length: MAX_CUSTOM_DAY_KINDS }, (_, i) => ({ id: 'c_' + String(from + i).padStart(2, '0'), label: i ? `유형 ${from + i}` : long })) });
  const merged = mergeDayTypeStates(state(0), state(50));
  assert.equal(merged.custom.length, 2 * MAX_CUSTOM_DAY_KINDS);
  assert.deepEqual(parseDayTypeState(JSON.stringify(merged)), merged);
  assert.ok(merged.custom.every((item) => item.label.length <= MAX_DAY_KIND_LABEL_CHARS));
});

test('sets left on two devices both stay left', () => {
  const key = 'dayframe-focus-meta-v1', base = { active: null, modes: {}, cut: { a: true } };
  assert.deepEqual(mergeRecord(key, base, { ...base, cut: { a: true, b: true } }, { ...base, cut: { a: true, c: true } }),
    { ...base, cut: { a: true, b: true, c: true } });
});
