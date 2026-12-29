import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import type { Insight } from './model.ts';

test('the day shows its 다짐 and yesterday’s line about it, and tells of every change', async t => {
  const mocks = new Map([
    ['@/lib/toast', 'export const warnLocalWrite = () => {};'],
    ['@/lib/ids', 'export const uuid = () => crypto.randomUUID();'],
    ['@/data/client', 'export const claimedAccountId = () => globalThis.dailyOwner;'],
    ['@/features/sync/storage', `
      export const disk = new Map();
      export const recordStorage = { getItem: async key => disk.get(key) ?? null, setItem: async (key, value) => { disk.set(key, value); } };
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
  const account = globalThis as { dailyOwner?: string };
  account.dailyOwner = 'A';
  const { addInsight, saveLine, setResolution, resolutionSelection, updateInsight, resolutionLines } = await import('./store.ts');
  const { dailyReady, dailyResolution, dayBefore, eveningDone, subscribeDaily } = await import('./daily.ts');
  await dailyReady();
  let told = 0;
  const off = subscribeDaily(() => { told += 1; });
  const today = '2026-12-29', yesterday = '2026-12-28';
  assert.equal(dayBefore('2027-01-01'), '2026-12-31');
  assert.equal(dayBefore('x'), '');
  assert.equal(dailyResolution(today), null);

  const item = addInsight('resolve', '천천히 말하기', { moment: '버스에서', meaning: '  ' }) as Insight;
  assert.deepEqual([item.moment, 'meaning' in item], ['버스에서', false]);
  const other = addInsight('resolve', '일찍 자기') as Insight;
  setResolution(item.id, resolutionSelection.get());
  assert.deepEqual(dailyResolution(today), { id: item.id, text: '천천히 말하기', yesterday: null });
  assert.equal(told, 3);

  const undoFirst = saveLine(yesterday, { resolutionId: item.id, situation: '답장이 짧게 왔을 때,', action: '', kept: true });
  assert.equal(dailyResolution(today)?.yesterday, '답장이 짧게 왔을 때');
  assert.deepEqual([eveningDone(yesterday), eveningDone(today)], [true, false]);
  const undo = saveLine(yesterday, { resolutionId: item.id, situation: '', action: '', kept: true });
  assert.deepEqual([dailyResolution(today)?.yesterday, eveningDone(yesterday)], [null, false]);
  undoFirst();
  assert.equal(eveningDone(yesterday), false, 'an older undo leaves a newer change alone');
  account.dailyOwner = 'B';
  undo();
  assert.equal(eveningDone(yesterday), false, 'another account');
  account.dailyOwner = 'A';
  undo();
  assert.equal(dailyResolution(today)?.yesterday, '답장이 짧게 왔을 때');

  updateInsight(item.id, { moment: '', meaning: '서두르지 않기' });
  // Another 다짐 does not carry this one's line.
  setResolution(other.id, resolutionSelection.get());
  assert.deepEqual(dailyResolution(today), { id: other.id, text: '일찍 자기', yesterday: null });
  off();
  const before = told;
  resolutionLines.set({});
  assert.equal(told, before);
});
