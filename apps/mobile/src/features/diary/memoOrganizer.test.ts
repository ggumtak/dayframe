import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const week = '2026-12-26';

test('메모 AI 정리 never replaces a memo it could not send whole, nor with an answer that would be cut', async t => {
  const mocks = new Map([
    ['@/lib/toast', 'export const warnLocalWrite = () => {}; export const showToast = () => {};'],
    ['@/data/client', 'export const claimedAccountId = () => "A";'],
    ['@/lib/ids', 'export const uuid = () => "id";'],
    ['@/features/ai/keyStore', 'export const readKey = async () => "key";'],
    ['@/features/settings/prefsStore', 'export const getPersonalPrefs = () => ({ dayStartHour: 0 });'],
    ['@/lib/dates', 'export { Temporal } from "@js-temporal/polyfill"; export const deviceTimeZone = () => "Asia/Seoul";'],
    ['@/features/ai/client', `
      export const ai = { asked: [], answer: '' };
      export const runAi = async ({ user, schema }) => {
        ai.asked.push(user);
        return { data: schema.parse({ organized_memo: ai.answer }), model: 'm', usage: {} };
      };
    `],
    ['@/features/sync/storage', `
      export const recordStorage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
      export const onRecordChange = () => {};
    `],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier === '@js-temporal/polyfill') return next(specifier, { ...context, parentURL: import.meta.url });
    if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier) && context.parentURL?.includes('/src/')) return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { organizeMistakeMemoWithSonnet: organize } = await import('./sonnetOrganizer.ts');
  const { getWeeklyMemo, saveWeeklyMemo } = await import('./store.ts');
  const { ai } = await import('@/features/ai/client' as string);

  const long = '긴 메모 '.repeat(3400) + '끝';
  assert.ok(long.length > 16_000);
  saveWeeklyMemo(week, long, '');
  ai.answer = '• 짧게';
  assert.deepEqual(await organize(week), { ok: false, reason: 'tooLong' });
  assert.equal(getWeeklyMemo(week), long);
  assert.equal(ai.asked.length, 0);

  saveWeeklyMemo(week, '보통 메모', long);
  ai.answer = Array.from({ length: 2500 }, (_, i) => `서로 다른 줄 ${i}`).join('\n');
  assert.deepEqual(await organize(week), { ok: false, reason: 'tooLong' });
  assert.equal(getWeeklyMemo(week), '보통 메모');

  ai.answer = '정리한 메모';
  assert.equal((await organize(week)).ok, true);
  assert.equal(getWeeklyMemo(week), '• 정리한 메모');
});
