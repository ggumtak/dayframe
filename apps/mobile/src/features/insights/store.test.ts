import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import type { Insight } from './model.ts';

test('changing many entries at once writes the list to disk once, and undo puts every one back', async t => {
  const mocks = new Map([
    ['@/lib/toast', 'export const warnLocalWrite = () => {};'],
    ['@/lib/ids', 'export const uuid = () => crypto.randomUUID();'],
    ['@/data/client', 'export const claimedAccountId = () => "A";'],
    ['@/features/sync/storage', `
      export const disk = new Map(), state = { writes: 0 };
      export const recordStorage = {
        getItem: async key => disk.get(key) ?? null,
        setItem: async (key, value) => { state.writes++; disk.set(key, value); },
      };
      export const onRecordChange = () => {};
    `],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    if (/^\.\.?\//.test(specifier) && !specifier.endsWith('.ts') && context.parentURL?.includes('/src/')) return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { disk, state } = await import('@/features/sync/storage' as string);
  const rows: Insight[] = Array.from({ length: 40 }, (_, i) => ({
    id: 'i' + i, kind: i % 2 ? 'insight' : 'resolve', text: '글 ' + i, createdAt: '2026-12-01T00:00:00.000Z', ...(i < 3 && { pinned: true }),
  }));
  disk.set('dayframe-insights-v1', JSON.stringify(rows));
  const { insights, removeInsights, restoreInsights, updateInsights } = await import('./store.ts');
  await insights.getWhenReady();
  const saved = () => JSON.parse(disk.get('dayframe-insights-v1')) as Insight[];
  const picked = rows.slice(0, 30);

  updateInsights(picked.map(({ id }) => ({ id, pinned: true })));
  assert.equal(state.writes, 1);
  assert.equal(saved().filter(row => row.pinned).length, 30);
  updateInsights(picked.map(({ id, pinned }) => ({ id, pinned: !!pinned })));
  assert.equal(state.writes, 2);
  assert.deepEqual(saved(), rows);

  const removed = removeInsights([...picked.map(({ id }) => id), 'gone']);
  assert.equal(state.writes, 3);
  assert.deepEqual(removed, picked);
  assert.deepEqual(saved(), rows.slice(30));
  restoreInsights(removed);
  restoreInsights(removed);
  assert.equal(state.writes, 4);
  assert.deepEqual(new Set(saved().map(row => row.id)), new Set(rows.map(row => row.id)));
});
