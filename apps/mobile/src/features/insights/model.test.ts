import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Insight, parseInsights, searchInsights, shouldShowInsightSearch, sortInsights } from './model.ts';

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
