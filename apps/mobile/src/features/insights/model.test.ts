import assert from 'node:assert/strict';
import { test } from 'node:test';

import { saveResolutionDraft } from './resolutionDraft.ts';
import { mergeRecord, pack, unpack } from '../sync/records.ts';
import { activeResolution, assistantInsights, type Insight, parseInsights, selectResolution, searchInsights, shouldShowInsightSearch, sortInsights } from './model.ts';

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

const key = 'dayframe-insights-v1';
const first = '2026-12-01T10:00:00.000Z';
const second = '2026-12-02T10:00:00.000Z';
const resolutions = [make('a', first, { kind: 'resolve', pinned: true }), make('b', first, { kind: 'resolve' })];
const payload = (items: Insight[]) => unpack(key, JSON.stringify(items))[key];

test('v1 filter, spread update and JSON serialization preserve a new marker, including a concurrent offline edit', () => {
  const marked = selectResolution(resolutions, 'a', first);
  // Model the pre-marker client, with no knowledge of activeResolutionAt.
  function legacyWrite(raw: string) {
    const list = (JSON.parse(raw) as Insight[]).filter(item => item && typeof item.id === 'string'
      && typeof item.text === 'string' && typeof item.createdAt === 'string'
      && (item.kind === 'insight' || item.kind === 'resolve'));
    return list.map(item => {
      if (item.id !== 'a') return item;
      const next = { ...item, text: 'edited', pinned: false };
      if (!next.pinned) delete next.pinned;
      return next;
    });
  }
  const expected = [{ ...marked[0], text: 'edited' }, marked[1]];
  delete expected[0].pinned;
  assert.deepEqual(parseInsights(JSON.stringify(legacyWrite(JSON.stringify(marked)))), expected);
  const old = payload(legacyWrite(JSON.stringify(resolutions)));
  for (const [a, b] of [[old, payload(marked)], [payload(marked), old]]) {
    const merged = mergeRecord(key, payload(resolutions), a, b);
    assert.deepEqual(parseInsights(pack(key, { [key]: merged })!), expected);
    // A generic key goes through the exact pre-feature mergeValue implementation.
    assert.deepEqual(mergeRecord('legacy-array', payload(resolutions), a, b), expected);
  }
});

test('two offline choices converge, and clearing or deleting never revives a prior resolution', () => {
  const a = selectResolution(resolutions, 'a', first);
  const b = selectResolution(resolutions, 'b', second);
  for (const pair of [[a, b], [b, a]]) {
    const merged = mergeRecord(key, payload(resolutions), payload(pair[0]), payload(pair[1]));
    assert.deepEqual(merged, b);
    assert.deepEqual(mergeRecord(key, merged, merged, payload(resolutions)), resolutions);
    assert.deepEqual(mergeRecord(key, merged, payload([b[0]]), merged), [b[0]]);
  }
  assert.equal(activeResolution([b[1], { ...a[0], activeResolutionAt: second }])?.id, 'b');
  assert.deepEqual(selectResolution(a, 'b', second), b);
  assert.deepEqual(selectResolution(b, null, second), resolutions);
  assert.equal(selectResolution(a, 'missing', second), a);
  assert.equal(activeResolution(parseInsights(JSON.stringify([
    { ...a[0], kind: 'insight' }, { ...b[1], activeResolutionAt: 'bad' },
  ]))), undefined);
});

test('the assistant includes an old active entry once despite ten newer pins', () => {
  const list = selectResolution(resolutions, 'b', second);
  const visible = assistantInsights([...list, ...Array.from({ length: 12 }, (_, i) => make(String(i), second, { pinned: true }))]);
  assert.equal(visible.length, 10);
  assert.equal(visible[0], list[1]);
  assert.equal(visible.filter(item => item.activeResolutionAt).length, 1);
});

test('only a real edit survives deletion, even when the deleted row gains or loses a marker', () => {
  const active = selectResolution(resolutions, 'a', first);
  const moved = selectResolution(active, 'b', second);
  for (const [base, changed] of [[active, moved], [active, resolutions], [resolutions, active]]) {
    const removed = [base[1]];
    for (const [left, right] of [[changed, removed], [removed, changed]]) {
      assert.deepEqual(mergeRecord(key, payload(base), payload(left), payload(right)), [changed[1]]);
    }
  }
  const edit = [{ ...moved[0], text: 'real edit' }, moved[1]];
  for (const [left, right] of [[edit, [active[1]]], [[active[1]], edit]]) {
    const result = parseInsights(JSON.stringify(mergeRecord(key, payload(active), payload(left), payload(right))));
    assert.equal(result.find(row => row.id === 'a')?.text, 'real edit');
    assert.equal(activeResolution(result)?.id, 'b');
  }
});

test('Today save checks opening text inside the update, preserving both concurrent versions', () => {
  const [opened, other] = selectResolution(resolutions, 'a', first);
  const remote = [{ ...opened, text: 'synced' }, other];
  const save = (list: Insight[], draft: string) => saveResolutionDraft(list, 'edit', opened, draft, () => 'copy', second);
  for (const draft of [opened.text, ' a ', '', 'synced']) assert.equal(save(remote, draft).list, remote);
  const copy = { id: 'copy', kind: 'resolve', text: 'mine', createdAt: second };
  assert.deepEqual(save(remote, 'mine'), { list: [...remote, copy], separate: true });
  assert.deepEqual(save([other], 'mine').list, [other, copy]);
  const converted = [{ ...opened, kind: 'insight' as const }, other];
  assert.deepEqual(save(converted, 'mine').list, [...converted, copy]);
});

test('Today drafts stay bound to the original ID and never replace a synced selection or clear', () => {
  const marked = selectResolution(resolutions, 'a', first);
  for (const selection of ['b', null]) {
    const current = selectResolution(marked, selection, second);
    const save = (mode: 'edit' | 'replace') => saveResolutionDraft(current, mode, marked[0], 'mine', () => 'new', second);
    assert.deepEqual(save('edit').list, [{ ...current[0], text: 'mine' }, current[1]]);
    assert.deepEqual(save('replace'), {
      list: [...current, { id: 'new', kind: 'resolve', text: 'mine', createdAt: second }], separate: true,
    });
  }
});
