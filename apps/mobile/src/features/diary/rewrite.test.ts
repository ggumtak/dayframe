import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MAX_DIARY_CHARS, parsePlainDate, serializeDiaryMap } from './model.ts';
import {
  addRewriteStarter, countRewrites, deleteRewrite, mergeRewriteDays, mergeRewriteMaps, parseRewriteMap, REWRITE_STARTERS, rewriteEntries, rewriteId, rewriteStatus,
  rewriteWeek, savedRewrites, selectRewriteVersion, writeHappiness, writeRewrite, type RewriteMap,
} from './rewrite.ts';

const day = '2026-12-12';
const now = '2026-12-12T10:00:00.000Z';
const later = '2026-12-12T11:00:00.000Z';
const original = '  오늘 발표를 망쳤다.\n정말 속상하다.  ';
const positive = '그래도 끝까지 내 얘기를 했다.';
const covered = writeRewrite({}, day, 'cover', original, now);
const saved = writeRewrite(covered, day, 'save', positive, later);

test('a happiness line is day metadata, never an entry, reminder signal, week mark or search result', () => {
  const legacy = parseRewriteMap(serializeDiaryMap(saved));
  assert.equal(legacy[day].happiness, undefined);
  const line = '따뜻한 물';
  const only = writeHappiness({}, day, line, now);
  assert.deepEqual(parseRewriteMap(serializeDiaryMap(only)), only);
  assert.equal(rewriteStatus(only[day]), 'empty');
  assert.equal(countRewrites(only), 0);
  assert.deepEqual(rewriteWeek(only, parsePlainDate(day)!), rewriteWeek({}, parsePlainDate(day)!));
  assert.deepEqual(savedRewrites(only), []);
  const both = writeRewrite(writeRewrite(only, day, 'cover', original, now), day, 'save', positive, later);
  assert.deepEqual(rewriteEntries(both[day]), rewriteEntries(legacy[day]));
  assert.deepEqual(savedRewrites(both, line), []);
  assert.deepEqual(mergeRewriteMaps(only, legacy), both);
  const removed = deleteRewrite(both, day, 'legacy');
  assert.deepEqual(removed[day].happiness, { text: line, updatedAt: now });
  for (const map of [only, both, removed]) {
    const cleared = deleteRewrite(map, day, undefined, later);
    assert.deepEqual(cleared[day].happiness, { text: '', updatedAt: later });
    assert.doesNotMatch(serializeDiaryMap(cleared), /[가-힣]/);
    assert.deepEqual(parseRewriteMap(serializeDiaryMap(cleared)), cleared);
    assert.deepEqual(mergeRewriteMaps(map, cleared), cleared);
  }
  assert.equal(writeHappiness(only, day, '가'.repeat(61), later)[day].happiness?.text.length, 60);
});

test('rolling continuity crosses calendar boundaries and counts only saved lines, once', () => {
  const yesterday = '2026-12-31';
  const today = parsePlainDate('2027-01-01')!;
  let map = writeRewrite(saved, yesterday, 'cover', original, now);
  map = writeRewrite(map, yesterday, 'save', positive, later);
  map = writeRewrite(map, '2027-01-01', 'cover', original, later);
  const week = rewriteWeek(map, today);
  assert.equal(week[0].key, '2026-12-26');
  assert.equal(week[6].pending, true);
  assert.deepEqual(week.filter(day => day.done).map(day => day.key), [yesterday]);
  assert.ok(rewriteWeek(deleteRewrite(map, yesterday), today).every(day => !day.done));
  assert.doesNotMatch(JSON.stringify(week), /발표|끝까지/);
});

test('the original stays intact and out of the editor after covering, even across restarts', () => {
  const raw = writeRewrite({}, day, 'draft', original, now);
  assert.equal(raw[day].draft, original);
  assert.equal(raw[day].original, '');
  assert.deepEqual(writeRewrite(raw, day, 'cover', original, now), covered);
  assert.equal(covered[day].original, original);
  assert.equal(covered[day].draft, undefined);
  const draft = writeRewrite(covered, day, 'draft', '그래도 ', now);
  for (const map of [raw, covered, draft, saved]) {
    assert.equal(serializeDiaryMap(map), JSON.stringify(map));
    assert.deepEqual(parseRewriteMap(serializeDiaryMap(map)), map);
  }
  for (const map of [raw, covered, draft]) assert.deepEqual(savedRewrites(map), []);
  assert.deepEqual(writeRewrite(draft, day, 'save', positive, later), saved);
  assert.equal(saved[day].original, original);
  assert.equal(saved[day].draft, undefined);
  assert.equal(saved[day].createdAt, now);
  assert.equal(saved[day].updatedAt, later);
  assert.equal(writeRewrite(saved, day, 'save', positive, later), saved);
});

test('no skipping the cover, accidental uncovering, whitespace saves, invalid dates or silent truncation', () => {
  const empty = {};
  assert.equal(writeRewrite(empty, day, 'save', positive, now), empty);
  assert.equal(writeRewrite(empty, day, 'cover', ' \n', now), empty);
  assert.equal(writeRewrite(empty, '2025-02-29', 'cover', original, now), empty);
  assert.equal(writeRewrite(covered, day, 'cover', '다른 원문', now), covered);
  assert.equal(writeRewrite(covered, day, 'save', ' \n', now), covered);
  assert.equal(writeRewrite(saved, day, 'save', '가'.repeat(MAX_DIARY_CHARS + 1), now), saved);
  assert.equal(writeRewrite(saved, day, 'save', ' ', now), saved);
  const edit = writeRewrite(saved, day, 'draft', '수정 중', later);
  assert.equal(edit[day].draft, '수정 중');
  assert.deepEqual(savedRewrites(edit), [{ date: day, content: positive }]);
  assert.deepEqual(writeRewrite(edit, day, 'draft', '', later), saved);
});

test('starters are optional and editable, including a complete deliberately over-the-top line', () => {
  const first = REWRITE_STARTERS[0].text;
  const pretend = REWRITE_STARTERS.find(item => item.label === '그냥 우기기')!.text;
  assert.equal(addRewriteStarter('', first), first);
  assert.equal(addRewriteStarter(first, pretend), pretend);
  assert.equal(addRewriteStarter('내 문장  ', first), '내 문장  \n' + first);
  assert.equal(addRewriteStarter('내 문장\n', first), '내 문장\n' + first);
  assert.equal(addRewriteStarter('가'.repeat(MAX_DIARY_CHARS), first), null);
  assert.equal(writeRewrite(covered, day, 'save', pretend, later)[day].rewrite, pretend);
});

test('malformed entries are ignored independently, dropping unknown fields and invalid or recursive copies', () => {
  for (const raw of ['', '{', 'null', 'true', '[]', '"text"']) assert.deepEqual(parseRewriteMap(raw), {});
  const copy = { original: '다른 원문', rewrite: '다른 한 줄' };
  const data = {
    [day]: { ...saved[day], date: 'unknown', secret: true, otherVersions: [
      null, 3, [], {}, saved[day], { ...copy, extra: 'ignore', otherVersions: [copy] }, copy,
    ] },
    '2026-02-30': saved[day],
    '2026-12-01': ['x'],
    '2026-12-02': { original: 1, rewrite: 'x' },
    '2026-12-03': { original: '', rewrite: 'x' },
    '2026-12-04': { original: '', rewrite: '', draft: '  ' },
    '2026-12-05': { original: 'x', rewrite: [] },
    '2026-12-06': { original: 'x', rewrite: ' ' },
  };
  assert.deepEqual(parseRewriteMap(JSON.stringify(data)), { [day]: { ...saved[day], otherVersions: [copy] } });
  const legacy = parseRewriteMap(JSON.stringify({ [day]: { ...copy, draft: {}, updatedAt: {}, createdAt: 'invalid' } }));
  assert.equal(legacy[day].updatedAt, new Date(0).toISOString());
  assert.equal(legacy[day].draft, undefined);
});

test('cold start merges keep both pairs once, with a finished entry ahead of any draft', () => {
  const yesterday = '2026-12-11';
  const other = writeRewrite(writeRewrite({}, day, 'cover', '다른 날씨', now), day, 'save', '따뜻한 차', later);
  const old = writeRewrite(other, yesterday, 'cover', '원문', now);
  const merged = mergeRewriteMaps(old, saved);
  assert.deepEqual(merged[yesterday], old[yesterday]);
  assert.deepEqual(merged[day].otherVersions, [{ original: '다른 날씨', rewrite: '따뜻한 차' }]);
  assert.deepEqual(mergeRewriteMaps(old, merged), merged);
  const selected = selectRewriteVersion(merged, day, 0, later);
  assert.equal(selected[day].original, '다른 날씨');
  assert.equal(selected[day].rewrite, '따뜻한 차');
  assert.deepEqual(selected[day].otherVersions, [{ original, rewrite: positive }]);
  assert.equal(selectRewriteVersion(selected, day, 1, later), selected);
  const raw = writeRewrite({}, day, 'draft', '새 초안', later);
  assert.equal(mergeRewriteMaps(covered, raw)[day].original, original);
  assert.equal(mergeRewriteMaps(saved, raw)[day].rewrite, positive);
});

test('a debounce racing a sync or initial read retains both versions without leaking a raw draft into search', () => {
  const updated = writeRewrite(saved, day, 'save', '동기화된 글', later);
  const local = writeRewrite(updated, day, 'save', '이 기기에서 수정', later, saved[day]);
  assert.equal(local[day].rewrite, '이 기기에서 수정');
  assert.deepEqual(local[day].otherVersions, [{ original, rewrite: '동기화된 글' }]);
  const raw = writeRewrite(saved, day, 'draft', '로컬 초안', later, null);
  assert.equal(raw[day].original, original);
  assert.equal(raw[day].otherVersions?.[0].draft, '로컬 초안');
  assert.deepEqual(savedRewrites(raw, '초안'), []);
  const selected = selectRewriteVersion(raw, day, 0, now);
  const cleared = writeRewrite(selected, day, 'draft', '', later);
  assert.deepEqual(cleared, saved);
  assert.equal(writeRewrite(saved, day, 'draft', '', later, selected[day]), saved);
});

test('history and date search give one finished line per day, newest first, with no drafts, alternates or originals', () => {
  const past = '2026-11-30';
  const map: RewriteMap = writeRewrite(writeRewrite(saved, past, 'cover', '숨은 말', now), past, 'save', 'Good day', now);
  const edit = writeRewrite(map, day, 'draft', '작성 중', now);
  const clean = [{ date: day, content: positive }, { date: past, content: 'Good day' }];
  assert.deepEqual(savedRewrites(edit), clean);
  assert.deepEqual(savedRewrites(edit, '2026-11'), clean.slice(1));
  assert.deepEqual(savedRewrites(edit, '  GOOD '), clean.slice(1));
  for (const q of ['숨은 말', '망쳤다', '작성 중']) assert.deepEqual(savedRewrites(edit, q), []);
  const deleted = deleteRewrite(map, day);
  assert.deepEqual(savedRewrites(deleted), clean.slice(1));
  assert.equal(deleteRewrite(deleted, day), deleted);
  assert.equal(map[day].original, original);
});

test('a legacy first entry survives independent drafts, covers, edits, version swaps and scoped deletes', () => {
  const legacy = { ...saved[day], draft: '수정하다 만 글', otherVersions: [{ original: '원문', rewrite: '예전 글' }] };
  const initial = parseRewriteMap(JSON.stringify({ [day]: legacy }));
  assert.deepEqual(initial[day], legacy);
  const entries = (map: RewriteMap) => rewriteEntries(map[day]);
  const raw = writeRewrite(initial, day, 'draft', '둘째 원문', later, null, 'second');
  const covered = writeRewrite(raw, day, 'cover', '둘째 원문', later, entries(raw)[1]);
  const pending = writeRewrite(covered, day, 'draft', '둘째 초안', later, entries(covered)[1]);
  for (const map of [raw, covered, pending]) {
    assert.deepEqual(parseRewriteMap(serializeDiaryMap(map)), map);
    assert.equal(rewriteStatus(map[day]), 'done');
    assert.equal(countRewrites(map), 2);
    assert.deepEqual(savedRewrites(map), [{ date: day, content: positive }]);
  }
  const two = writeRewrite(pending, day, 'save', '둘째 글', later, entries(pending)[1]);
  const third = writeRewrite(two, day, 'cover', '셋째 원문', later, null, 'third');
  const three = writeRewrite(third, day, 'save', '셋째 글', later, entries(third)[2]);
  const middle = entries(three)[1];
  const edit = writeRewrite(three, day, 'save', '고친 글', later, middle);
  const conflict = writeRewrite(edit, day, 'save', '또 고친 글', later, middle);
  const swapped = selectRewriteVersion(conflict, day, 0, later, 'second');
  assert.deepEqual(entries(swapped)[0], legacy);
  assert.deepEqual(entries(swapped)[2], entries(three)[2]);
  assert.deepEqual(entries(swapped)[1].otherVersions, [{ original: '둘째 원문', rewrite: '또 고친 글' }]);
  assert.deepEqual(savedRewrites(swapped, day).map(row => row.content), ['셋째 글', '고친 글', positive]);
  for (const query of ['원문', '초안', '예전 글', '또 고친 글']) assert.deepEqual(savedRewrites(swapped, query), []);
  const week = rewriteWeek(swapped, parsePlainDate(day)!);
  assert.equal(week[6].count, 3);
  assert.equal(week.filter(d => d.done).length, 1);
  const removed = deleteRewrite(swapped, day, 'second');
  assert.deepEqual(entries(removed).map(rewriteId), ['legacy', 'third']);
  // Text typed on after another device deleted the entry is kept as an entry of its own; the deleted id stays deleted.
  const late = writeRewrite(removed, day, 'draft', '늦은 수정', later, middle);
  assert.deepEqual(entries(late).map(rewriteId).sort(), ['legacy', 'restore-second', 'third']);
  assert.deepEqual(late[day].deletedIds, removed[day].deletedIds);
  assert.deepEqual(entries(deleteRewrite(removed, day, 'legacy')), [entries(three)[2]]);
  const empty = deleteRewrite(removed, day);
  assert.equal(rewriteStatus(empty[day]), 'empty');
  assert.equal(countRewrites(empty), 0);
  assert.deepEqual(parseRewriteMap(serializeDiaryMap(empty)), empty);
  assert.doesNotMatch(serializeDiaryMap(empty), /[가-힣]/);
  const fresh = writeRewrite(empty, day, 'draft', '새 초안', later, null, 'new');
  assert.equal(rewriteStatus(fresh[day]), 'draft');
  assert.deepEqual(entries(mergeRewriteMaps(swapped, fresh)), entries(fresh));
});

test('what was written on one phone stays when the entry was deleted on another meanwhile', () => {
  for (const id of ['legacy', 'second']) {
    const base = writeRewrite({}, day, 'cover', original, now, null, id), entry = rewriteEntries(base[day])[0];
    const deleted = deleteRewrite(base, day);
    const written = writeRewrite(base, day, 'save', positive, later, entry);
    const both = [mergeRewriteDays(written[day], deleted[day], base[day]), mergeRewriteDays(deleted[day], written[day], base[day])];
    for (const merged of both) {
      assert.deepEqual(rewriteEntries(merged).map(item => [rewriteId(item), item.original, item.rewrite]), [['restore-' + id, original, positive]]);
      // The phone that deleted it, an untouched phone and a second try of the same exchange all end there.
      assert.deepEqual(mergeRewriteDays(deleted[day], merged, deleted[day]), merged);
      assert.deepEqual(mergeRewriteDays(base[day], merged, base[day]), merged);
      assert.deepEqual(mergeRewriteDays(merged, merged, base[day]), merged);
    }
    // Not written on since: the deletion stands, also where nothing says what was there before.
    assert.deepEqual(rewriteEntries(mergeRewriteDays(base[day], deleted[day], base[day])), []);
    assert.deepEqual(rewriteEntries(mergeRewriteDays(base[day], deleted[day])), []);

    // The deletion arrived while the text was being typed.
    const typed = writeRewrite(deleted, day, 'draft', positive, later, entry);
    assert.deepEqual(rewriteEntries(typed[day]).map(item => [rewriteId(item), item.original, item.draft]), [['restore-' + id, original, positive]]);
    const more = writeRewrite(typed, day, 'save', positive + '!', later, rewriteEntries(typed[day])[0]);
    assert.deepEqual(rewriteEntries(more[day]).map(item => [item.rewrite, item.otherVersions]), [[positive + '!', undefined]]);
    // Nothing typed, or all of it cleared again: it stays deleted.
    assert.equal(writeRewrite(deleted, day, 'draft', '', later, entry), deleted);
    assert.deepEqual(rewriteEntries(deleteRewrite(more, day)[day]), []);
  }
});
