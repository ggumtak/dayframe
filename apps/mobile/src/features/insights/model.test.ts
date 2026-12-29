import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canUndoClear, sameSelection, saveInsightDraft } from './resolutionDraft.ts';
import { mergeRecord } from '../sync/records.ts';
import {
  activeResolution, activeResolutionKey, assistantInsights, type Insight, insightLink, isVideoLink, parseInsights, parseSelection, patchInsight, searchInsights,
  sharedWriting, shouldShowInsightSearch, sortInsights,
} from './model.ts';

const make = (id: string, createdAt: string, extra: Partial<Insight> = {}): Insight =>
  ({ id, kind: 'insight', text: id, createdAt, ...extra });

test('pinned entries come first, then the newest', () => {
  const items = [make('old', '2026-01-01T00:00:00Z'), make('new', '2026-12-01T00:00:00Z'), make('pin', '2025-01-01T00:00:00Z', { pinned: true })];
  assert.deepEqual(sortInsights(items).map((item) => item.id), ['pin', 'new', 'old']);
});

test('stored entries are read defensively', () => {
  const raw = JSON.stringify([make('a', '2026-01-01T00:00:00Z'), { id: 'b', text: 'x' }, null, make('c', '2026-01-02T00:00:00Z', { kind: 'resolve' })]);
  assert.deepEqual(parseInsights(raw).map((item) => item.id), ['a', 'c']);
  assert.deepEqual(parseInsights('{}'), []);
});

test('search matches every word, ignoring case', () => {
  const items = [make('a', '1', { text: '말보다 행동이 먼저다' }), make('b', '2', { text: 'Sleep before 1AM' })];
  assert.deepEqual(searchInsights(items, '행동 먼저').map((item) => item.id), ['a']);
  assert.deepEqual(searchInsights(items, 'sleep').map((item) => item.id), ['b']);
  assert.equal(searchInsights(items, '  ').length, 2);
});

test('search bar stays visible while a query is active even after deleting down to 5 or fewer items', () => {
  assert.equal(shouldShowInsightSearch(5, ''), false);
  assert.equal(shouldShowInsightSearch(5, '행동'), true);
  assert.equal(shouldShowInsightSearch(0, '행동'), true);
  assert.equal(shouldShowInsightSearch(6, ''), true);
});

const first = '2026-12-01T10:00:00.000Z';
const second = '2026-12-02T10:00:00.000Z';
const resolutions = [make('a', first, { kind: 'resolve', pinned: true }), make('b', first, { kind: 'resolve' })];
const selected = { id: 'a', at: first };

test('unreleased inline markers are ignored, then removed on the next ordinary write', () => {
  const raw = JSON.stringify(resolutions.map(item => ({ ...item, activeResolutionAt: second })));
  const list = parseInsights(raw);
  assert.deepEqual(list, resolutions);
  assert.equal(activeResolution(list, null), undefined);
  const edited = saveInsightDraft(list, list[0], 'changed', () => 'copy', second);
  assert.deepEqual(edited.list, [{ ...resolutions[0], text: 'changed' }, resolutions[1]]);
  assert.doesNotMatch(JSON.stringify(edited.list), /activeResolutionAt/);
});

test('a selection requires a live nonblank resolution, with no fallback to other pins', () => {
  for (const value of [null, {}, { id: 'a', at: 'bad' }, { id: 1, at: first }, { id: '', at: first }]) {
    assert.equal(parseSelection(value), null);
  }
  assert.equal(activeResolution(resolutions, parseSelection(selected)), resolutions[0]);
  assert.equal(activeResolution(resolutions, { id: null, at: first }), undefined);
  assert.equal(activeResolution(resolutions.slice(1), selected), undefined);
  assert.equal(activeResolution([make('a', first), resolutions[1]], selected), undefined);
  assert.equal(activeResolution([{ ...resolutions[0], text: ' ' }, resolutions[1]], selected), undefined);
});

test('selection and clear merge as a single last-write-wins record, including equal clocks', () => {
  const moved = { id: 'b', at: second };
  const cleared = { id: null, at: second };
  for (const [loser, winner] of [
    [selected, moved], [selected, cleared], [{ id: null, at: first }, moved],
    [{ id: 'a', at: second }, moved], [moved, cleared], [{ id: 'bad', at: 'bad' }, moved],
  ]) {
    for (const base of [null, selected]) {
      assert.deepEqual(mergeRecord(activeResolutionKey, base, loser, winner), winner);
      assert.deepEqual(mergeRecord(activeResolutionKey, base, winner, loser), winner);
    }
  }
});

test('the assistant includes an old active entry once despite ten newer pins', () => {
  const list = [...resolutions, ...Array.from({ length: 12 }, (_, i) => make(String(i), second, { pinned: true }))];
  const active = activeResolution(list, { id: 'b', at: first });
  const visible = assistantInsights(list, active);
  assert.equal(visible.length, 10);
  assert.equal(visible[0], list[1]);
  assert.equal(visible.filter(item => item === active).length, 1);
  assert.ok(!assistantInsights(list, undefined).includes(list[1]));
});

test('explicit saves check opening text and preserve both versions after a remote change', () => {
  const [opened, other] = resolutions;
  const remote = [{ ...opened, text: 'synced' }, other];
  const save = (list: Insight[], draft: string) => saveInsightDraft(list, opened, draft, () => 'copy', second);
  for (const draft of [opened.text, ' a ', '', 'synced']) assert.equal(save(remote, draft).list, remote);
  const copy = { id: 'copy', kind: 'resolve', text: 'mine', createdAt: second };
  assert.deepEqual(save(remote, 'mine'), { list: [...remote, copy], separate: true });
  assert.deepEqual(save([other], 'mine').list, [other, copy]);
  const converted = [{ ...opened, kind: 'insight' as const }, other];
  assert.deepEqual(save(converted, 'mine').list, [...converted, copy]);
  const unpinned = [{ ...other, text: 'synced' }];
  for (const patch of [{ pinned: true }, { kind: 'insight' as const }]) {
    const result = saveInsightDraft(unpinned, other, 'mine', () => 'copy', second, patch);
    assert.deepEqual(result, { list: [...unpinned, { ...copy, ...patch }], separate: true });
  }
});

test('Today drafts stay bound to the original ID and detect switch, reselect, deletion and clear', () => {
  const target = { item: resolutions[0], selection: selected };
  assert.ok(sameSelection(resolutions, selected, target));
  assert.ok(!sameSelection(resolutions.slice(1), selected, target));
  for (const id of ['a', 'b', null]) {
    assert.ok(!sameSelection(resolutions, { id, at: second }, target));
  }
  const saved = saveInsightDraft(resolutions, target.item, 'mine', () => 'copy', second);
  assert.deepEqual(saved.list, [{ ...resolutions[0], text: 'mine' }, resolutions[1]]);
});

test('choosing while none is active stays bound to that empty selection', () => {
  const cleared = { id: null, at: first };
  assert.ok(sameSelection(resolutions, null, { selection: null }));
  assert.ok(sameSelection(resolutions, cleared, { selection: cleared }));
  assert.ok(!sameSelection(resolutions, selected, { selection: null }));
  assert.ok(!sameSelection(resolutions, { id: 'b', at: second }, { selection: cleared }));
  // A marker whose 다짐 was deleted shows nothing either.
  assert.ok(sameSelection(resolutions.slice(1), selected, { selection: selected }));
  assert.ok(!sameSelection(resolutions, selected, { selection: selected }));
});

test('표시 해제 실행 취소 runs only for the same account while the cleared marker is current', () => {
  const previous = { id: 'a', at: '2026-12-22T01:00:00.000Z' };
  const marker = { id: null, at: '2026-12-22T01:00:05.000Z' };
  const cleared = { owner: 'me', marker };
  assert.ok(canUndoClear(previous, cleared, { owner: 'me', marker }));
  assert.ok(canUndoClear(previous, cleared, { owner: 'me', marker: { ...marker } }));
  assert.ok(!canUndoClear(previous, cleared, { owner: 'other', marker }));
  assert.ok(!canUndoClear(previous, cleared, { owner: null, marker }));
  assert.ok(!canUndoClear(previous, cleared, { owner: 'me', marker: null }));
  assert.ok(!canUndoClear(previous, cleared, { owner: 'me', marker: { id: 'b', at: '2026-12-22T01:00:06.000Z' } }));
  assert.ok(!canUndoClear(previous, cleared, { owner: 'me', marker: { id: null, at: '2026-12-22T01:00:07.000Z' } }));
  assert.ok(!canUndoClear({ id: null, at: previous.at }, cleared, { owner: 'me', marker }));
});

test('the words beside the text are saved on their own and never make an entry lose something', () => {
  const opened = make('a', first, { text: '말', moment: '버스에서' });
  const save = (list: Insight[], draft: Parameters<typeof saveInsightDraft>[2]) => saveInsightDraft(list, opened, draft, () => 'copy', second);
  assert.deepEqual(save([opened], { text: '말', moment: '버스에서', meaning: ' 천천히 ' }).list, [{ ...opened, meaning: '천천히' }]);
  const { moment: _, ...bare } = opened;
  assert.deepEqual(save([opened], { text: '말', moment: '' }).list, [bare]);
  assert.equal(save([opened], { text: '말', moment: '버스에서' }).separate, false);
  // A field that was not shown stays, also when only the text is changed.
  assert.deepEqual(save([opened], '새 말').list, [{ ...opened, text: '새 말' }]);
  const elsewhere = [{ ...opened, moment: '기차에서' }];
  assert.deepEqual(save(elsewhere, { text: '새 말', moment: '버스에서' }).list, [{ ...elsewhere[0], text: '새 말' }]);
  assert.deepEqual(save(elsewhere, { text: '말', moment: '집에서' }),
    { list: [...elsewhere, { ...opened, id: 'copy', moment: '집에서', createdAt: second }], separate: true });
  assert.deepEqual(save(elsewhere, { text: '말', moment: '' }).list, elsewhere);
  assert.deepEqual(patchInsight({ ...opened, link: 'https://a.b/c' }, { link: 'not a link', text: '' }), opened);
  assert.deepEqual(searchInsights([opened], '버스 말'), [opened]);
  assert.deepEqual(parseInsights(JSON.stringify([{ ...opened, moment: 1, later: 2 }])), [{ ...bare, later: 2 }]);
});

test('two devices that wrote beside the same 깨달음 keep both, and an older app keeps the fields it does not know', () => {
  const base = [{ ...make('a', first, { text: '말' }) }], key = 'dayframe-insights-v1';
  const merge = (mine: object, theirs: object) => mergeRecord(key, base as never, [{ ...base[0], ...mine }] as never, [{ ...base[0], ...theirs }] as never);
  assert.deepEqual(merge({ moment: '버스에서' }, { meaning: '천천히' }), [{ ...base[0], meaning: '천천히', moment: '버스에서' }]);
});

test('what another app shares is split into its words and its address', () => {
  assert.deepEqual(sharedWriting('https://youtu.be/abc?si=1'), { text: '', link: 'https://youtu.be/abc?si=1' });
  assert.deepEqual(sharedWriting('좋은 말\r\nhttps://www.youtube.com/watch?v=1\u0000'), { text: '좋은 말', link: 'https://www.youtube.com/watch?v=1' });
  assert.deepEqual(sharedWriting('그냥 글'), { text: '그냥 글' });
  assert.equal(sharedWriting('https://a.b/1 https://a.b/2').link, undefined);
  assert.equal(insightLink('javascript:alert(1)'), undefined);
  assert.ok(isVideoLink('https://m.youtube.com/watch?v=1') && !isVideoLink('https://notyoutube.com/x'));
});
