import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { rewriteEntries, rewriteStatus } from './rewrite.ts';

test('account store hydrates a legacy day, resumes independent drafts, and undoes only the cleared draft', async t => {
  const date = '2026-12-12';
  const first = { date, original: '첫 원문', rewrite: '첫 글', createdAt: date, updatedAt: date };
  const mocks = new Map([
    ['@/data/client', 'export let owner = "A"; export const claimedAccountId = () => owner; export const switchAccount = () => owner = "B";'],
    ['@/lib/ids', 'let n = 0; export const uuid = () => "id-" + ++n;'],
    ['@/lib/toast', 'export let undo; export const showToast = (_, options) => undo = options.onAction;'],
    ['@/features/sync/storage', `
      let raw = ${JSON.stringify(JSON.stringify({ [date]: first }))};
      export const recordStorage = { getItem: async () => raw, setItem: async (_, value) => { raw = value; } };
      export const onRecordChange = () => {};
    `],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    if (specifier === './rewrite' || specifier === './model') return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { rewrites, saveRewrite, removeRewrite, chooseRewrite, saveHappiness } = await import('./rewriteStore.ts');
  const toast = await import('@/lib/toast' as string) as { undo?: () => void };
  const undo = () => { assert.ok(toast.undo); toast.undo(); };
  const client = await import('@/data/client');
  const entries = () => rewriteEntries(rewrites.get()[date]);
  const raw = saveRewrite(date, 'draft', '두 번째', null)!;
  await Promise.resolve();
  assert.deepEqual(entries(), [first, raw]);
  const covered = saveRewrite(date, 'cover', raw.draft!, raw)!;
  assert.equal(covered.id, raw.id);
  const second = saveRewrite(date, 'save', '다시 쓴 글', covered)!;
  const third = saveRewrite(date, 'draft', '세 번째', null)!;
  saveRewrite(date, 'draft', '', third);
  const changed = saveRewrite(date, 'save', '고친 글', second)!;
  // Clearing a draft is quiet: no toast and no undo.
  assert.equal(toast.undo, undefined);
  assert.deepEqual(entries(), [first, changed]);
  assert.equal(rewriteStatus(rewrites.get()[date]), 'done');
  const conflict = saveRewrite(date, 'save', '다른 수정', second)!;
  chooseRewrite(date, conflict.id!, 0);
  assert.equal(entries()[1].rewrite, changed.rewrite);
  removeRewrite(date, 'legacy');
  assert.equal(rewriteStatus(rewrites.get()[date]), 'done');
  removeRewrite(date, second.id);
  assert.equal(rewriteStatus(rewrites.get()[date]), 'empty');
  saveHappiness(date, '잘 자기');
  saveHappiness(date, '');
  undo();
  assert.equal(rewrites.get()[date].happiness?.text, '잘 자기');
  // An unrelated day arrived while the undo action was visible.
  saveHappiness(date, '');
  const { recordStorage } = await import('@/features/sync/storage');
  const { rewriteKey } = await import('@/features/sync/records');
  const other = '2026-12-13';
  await recordStorage.setItem(rewriteKey, JSON.stringify({ ...rewrites.get(), [other]: { ...first, date: other } }));
  await rewrites.reload();
  undo();
  assert.equal(rewrites.get()[date].happiness?.text, '잘 자기');
  assert.equal(rewriteEntries(rewrites.get()[other])[0].original, first.original);
  saveHappiness(date, '');
  const newer = { ...rewrites.get()[date], happiness: { text: '', updatedAt: '2099-01-01T01:00:00.000Z' } };
  await recordStorage.setItem(rewriteKey, JSON.stringify({ ...rewrites.get(), [date]: newer }));
  await rewrites.reload();
  undo();
  assert.deepEqual(rewrites.get()[date].happiness, newer.happiness);
  saveHappiness(date, '');
  saveHappiness(date, '차 한 잔');
  undo();
  assert.equal(rewrites.get()[date].happiness?.text, '차 한 잔');
  saveRewrite(date, 'draft', '', entries()[0]);
  client.switchAccount();
  assert.equal(rewriteStatus(rewrites.get()[date]), 'empty');
  await rewrites.reload();
  assert.deepEqual(entries(), []);
  assert.equal(rewrites.get()[date].happiness?.text, '차 한 잔');
});
