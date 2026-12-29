import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Insight } from '../insights/model.ts';
import { saveInsightDraft } from '../insights/resolutionDraft.ts';
import { recordKeys } from '../sync/records.ts';
import { joinTexts, lastUnsavedEvening, mergeEarlyDrafts, NEW_RESOLUTION, parseEditDrafts, putEditDraft, startEdit } from './editDraftsModel.ts';

const key = 'insight:a';
const saved = '걷기는 아침이 낫다';
const half = { from: saved, text: '걷기는 아침이 낫다. 비 오는 날은' };

test('an unsaved change is there the next time, and the saved text is what it began from', () => {
  const drafts = putEditDraft({}, key, half);
  assert.deepEqual(startEdit(drafts, key, saved), { ...half, resumed: true });
  assert.deepEqual(startEdit(drafts, 'insight:b', '다른 글'), { from: '다른 글', text: '다른 글', resumed: false });
  // The same id of the other kind of entry is another entry.
  assert.equal(startEdit(drafts, 'mistake:a', saved).resumed, false);
});

test('blank, unchanged, saved or cancelled leaves no draft, and only its own goes', () => {
  const both = putEditDraft(putEditDraft({}, key, half), 'mistake:m', { from: '우산', text: '우산을 두고 나왔다' });
  for (const gone of [null, { from: saved, text: ' \n' }, { from: saved, text: `${saved} ` }]) {
    assert.deepEqual(Object.keys(putEditDraft(both, key, gone)), ['mistake:m']);
  }
  assert.equal(putEditDraft(both, key, { ...half }), both);
  assert.equal(putEditDraft(both, 'insight:none', null), both);
});

test('a draft that was saved elsewhere meanwhile is not offered again', () => {
  assert.deepEqual(startEdit(putEditDraft({}, key, half), key, half.text), { from: half.text, text: half.text, resumed: false });
});

test('continuing after the entry changed elsewhere saves apart and leaves that text alone', () => {
  const now: Insight = { id: 'a', kind: 'insight', text: '저녁에 걷는다', createdAt: '2026-12-01T00:00:00Z' };
  const start = startEdit(putEditDraft({}, key, half), key, now.text);
  const result = saveInsightDraft([now], { ...now, text: start.from }, start.text, () => 'new', '2026-12-24T00:00:00Z');
  assert.equal(result.separate, true);
  assert.deepEqual(result.list.map((item) => item.text), ['저녁에 걷는다', half.text]);
  // Unchanged meanwhile: the entry itself.
  const same = saveInsightDraft([{ ...now, text: saved }], { ...now, text: start.from }, start.text, () => 'new', '2026-12-24T00:00:00Z');
  assert.deepEqual(same.list.map((item) => [item.id, item.text]), [['a', half.text]]);
});

test('a new 하루의 다짐 begins empty, waits, and comes back from the phone', () => {
  const drafts = putEditDraft({ [key]: half }, NEW_RESOLUTION, { from: '', text: '물 자주 마시기' });
  assert.deepEqual(startEdit({}, NEW_RESOLUTION, ''), { from: '', text: '', resumed: false });
  assert.deepEqual(startEdit(parseEditDrafts(JSON.stringify(drafts)), NEW_RESOLUTION, ''), { from: '', text: '물 자주 마시기', resumed: true });
  assert.deepEqual(putEditDraft(drafts, NEW_RESOLUTION, { from: '', text: ' ' }), { [key]: half });
});

test('only whole drafts come back from the phone', () => {
  const good = { from: '', text: '새 글' };
  assert.deepEqual(parseEditDrafts(JSON.stringify({ 'mistake:m': good, 'insight:a': { from: 'x' }, 'insight:b': null, other: good, 'insight:': good })), { 'mistake:m': good });
  assert.deepEqual(parseEditDrafts('null'), {});
  assert.deepEqual(parseEditDrafts('[1]'), {});
  // Never cut: a restart must give back all she typed.
  const long = 'ㄱ'.repeat(200_000);
  assert.equal(parseEditDrafts(JSON.stringify({ 'mistake:m': { from: '', text: long } }))['mistake:m'].text, long);
});

test('an edit draft stays on this phone', () => {
  assert.ok(!recordKeys.includes('dayframe-edit-drafts-v1'));
});

test('the fields beside an insight and the evening blanks are kept too, and an evening left behind is found', () => {
  const draft = { from: '', text: '글' };
  const drafts = parseEditDrafts(JSON.stringify({ 'moment:a': draft, 'meaning:box': draft, 'capture:words': draft, 'other:a': draft,
    'evening:2026-12-25:new:action': draft, 'evening:2026-12-27:a:b:situation': draft, 'evening:2026-12-28:new:about': draft, 'evening:2026-12-29:new:action': draft }));
  assert.equal(Object.keys(drafts).length, 7);
  assert.equal(lastUnsavedEvening(drafts, '2026-12-29'), '2026-12-27');
  assert.equal(lastUnsavedEvening(drafts, '2026-12-25'), undefined);
});

test('what was typed before the drafts were read joins them, for every kind, and is never doubled', () => {
  const stored = { 'insight:a': { from: '원래', text: '예전에 고치던 글' }, 'mistake:m': { from: '우산', text: '우산을 두고' }, 'capture:link': { from: '', text: 'https://a.b' } };
  const merged = mergeEarlyDrafts(stored, {
    'insight:a': { from: '원래', text: '방금 친 글' }, 'insight:b': { from: '', text: '새 글' }, 'capture:link': { from: '', text: 'https://c.d' } });
  assert.deepEqual(merged, { 'insight:a': { from: '원래', text: '예전에 고치던 글\n\n방금 친 글' }, 'mistake:m': stored['mistake:m'],
    'capture:link': { from: '', text: 'https://c.d' }, 'insight:b': { from: '', text: '새 글' } });
  assert.deepEqual(mergeEarlyDrafts(merged, { 'insight:a': { from: '원래', text: '방금 친 글' } }), merged);
  assert.deepEqual([joinTexts('가', ''), joinTexts('', '가'), joinTexts('가', '가 나'), joinTexts('가 나', '나')], ['가', '가', '가 나', '가 나']);
});
