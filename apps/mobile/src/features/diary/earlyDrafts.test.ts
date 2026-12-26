import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('closing a local draft before the first read keeps typed text and unrelated drafts', async t => {
  const mocks = new Map([
    ['react', `
      export const useRef = current => ({ current }), useCallback = fn => fn, useEffect = fn => fn();
      export const useState = init => [typeof init === 'function' ? init() : init, () => {}];
      export const useSyncExternalStore = (_, value) => value();`],
    ['react-native', `
      export const listeners = [];
      export const AppState = { addEventListener: (_, fn) => { listeners.push(fn); return { remove() {} }; } };`],
    ['@/lib/toast', 'export const warnLocalWrite = () => {};'],
    ['@/data/client', 'export const claimedAccountId = () => "local";'],
    ['@/features/sync/storage', `
      export const disk = new Map();
      export const onRecordChange = () => {};
      export const recordStorage = {
        getItem: async key => disk.get(key) ?? null,
        setItem: async (key, raw) => disk.set(key, raw),
      };`],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier === '@/lib/localStore') return next(new URL('../../lib/localStore.ts', import.meta.url).href, context);
    if (specifier === './editDraftsModel' || specifier === './boxDraftsModel') return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { disk } = await import('@/features/sync/storage' as string);
  const { listeners } = await import('react-native' as string);
  const { useEditDraft } = await import('./editDrafts.ts');
  const { useBoxDraft } = await import('./boxDrafts.ts');
  const edits = 'dayframe-edit-drafts-v1', boxes = 'dayframe-box-drafts-v1';
  const previous = { 'insight:old': { from: 'a', text: 'b' } };
  disk.set(edits, JSON.stringify(previous));
  disk.set(boxes, JSON.stringify({ mistake: 'older' }));
  const sheet = useEditDraft(() => {});
  sheet.open('resolution:new', '');
  sheet.typed('new text');
  sheet.close();
  let text = 'typed';
  const box = useBoxDraft(() => ({ insight: text, resolve: '' }), () => {});
  box.typed();
  box.keep();
  const cancelled = useEditDraft(() => {});
  cancelled.open('mistake:cancelled', 'before');
  cancelled.typed('temporary');
  let value = 'added';
  const added = useBoxDraft(() => ({ resolve: value }), () => {});
  added.typed();
  for (const fn of listeners) fn('background');
  cancelled.finish();
  value = '';
  added.keep();
  text = '';
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual([JSON.parse(disk.get(edits)), JSON.parse(disk.get(boxes))], [
    { ...previous, 'resolution:new': { from: '', text: 'new text' } },
    { mistake: 'older', insight: 'typed' },
  ]);
});
