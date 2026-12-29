import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('rewrite and happiness edits with the account record store', async suite => {
  const mocks = new Map([
    ['@react-native-async-storage/async-storage', `
      const disk = new Map();
      export default {
        getAllKeys: async () => [...disk.keys()],
        multiGet: async keys => keys.map(k => [k, disk.get(k) ?? null]),
        multiSet: async pairs => pairs.forEach(([k, v]) => disk.set(k, v)),
        multiRemove: async keys => keys.forEach(k => disk.delete(k)),
      };`],
    ['@/data/client', 'let id = "first"; export const claimedAccountId = () => id; export const change = value => id = value;'],
    ['@/lib/ids', 'export const uuid = () => "draft";'],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    if (specifier.startsWith('./') && !specifier.endsWith('.ts') && context.parentURL?.includes('/src/features/diary/')) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  } });
  suite.after(() => hooks.deregister());
  const storage = await import('../sync/storage.ts');
  const { rewriteKey } = await import('../sync/records.ts');
  const client = await import('@/data/client' as string);
  const store = await import('./rewriteStore.ts');
  await storage.bindRecords('first', 'first');

  await suite.test('an immediate backup and sign-out save both open fields before their timers', async () => {
    const noop = () => {};
    const identity = (value: unknown) => value;
    const cleanup: (() => void)[] = [];
    const modules: Record<string, unknown> = {
      '@/features/sync/storage': storage, '@/data/client': client,
      './rewriteStore': store,
      './model': await import('./model.ts'), './rewrite': await import('./rewrite.ts'),
      './useWritingInput': { useWritingInput: () => ({ inputProps: {}, typedText: noop, replaceText: noop }) },
      '@/features/keyboard': { useScreenFocused: () => true, useSubmitShortcut: noop },
      '@/features/voice/useVoice': { useVoice: noop, useVoiceBusy: () => false },
      '@/theme': { space: {}, type: {}, radius: {}, useTheme: () => ({ colors: {} }) },
      'react-native': {
        AppState: { currentState: 'active' }, Platform: { OS: 'android', select: () => ({}) }, StyleSheet: { create: identity },
        useWindowDimensions: () => ({ height: 800, fontScale: 1 }),
      },
      react: {
        useCallback: identity, useImperativeHandle: noop, useRef: (current: unknown) => ({ current }),
        useState: (init: unknown) => [typeof init === 'function' ? init() : init, noop],
        useEffect: (effect: () => void | (() => void)) => { const off = effect(); if (off) cleanup.push(off); },
      },
    };
    const date = '2026-12-20';
    // Run the editor code, capture the native input callback and hold its debounce timer.
    function mount(file: 'RewriteEditor' | 'RewriteHappiness') {
      let type: ((value: string) => void) | undefined;
      const jsx = (_component: unknown, props: { onChangeText?: typeof type }) => { if (props.onChangeText) type = props.onChangeText; };
      modules['react/jsx-runtime'] = { jsx, jsxs: jsx };
      const source = readFileSync(new URL('./' + file + '.tsx', import.meta.url), 'utf8');
      const code = ts.transpileModule(source, {
        fileName: file + '.tsx', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText;
      const exports: Record<string, (props: object) => void> = {};
      runInNewContext(code, { exports, require: (key: string) => modules[key] ?? {}, setTimeout: () => 1, clearTimeout: noop });
      exports[file]({ date, stored: '', endSweep: noop });
      assert.ok(type);
      return type;
    }
    const fields = [mount('RewriteEditor'), mount('RewriteHappiness')];
    const saved = async () => {
      const day = JSON.parse(await storage.recordStorage.getItem(rewriteKey) ?? '{}')[date];
      return [day?.draft, day?.happiness?.text];
    };
    const input = ['rewrite', 'line'];
    fields.forEach((type, i) => type(input[i]));
    await storage.saveRecordEdits('first');
    const backup = await saved();
    const final = input.map(text => text + ' edited');
    fields.forEach((type, i) => type(final[i]));
    client.change(null);
    await storage.detachRecords('first');
    await storage.bindRecords('second', 'first');
    client.change('second');
    fields.forEach(type => type('late input'));
    for (const off of cleanup) off();
    const second = await saved();
    await storage.detachRecords('second');
    await storage.bindRecords('first', 'second');
    client.change('first');
    assert.deepEqual({ backup, second, first: await saved() }, {
      backup: input, second: [undefined, undefined], first: final,
    });
  });

  await suite.test('a happiness Undo survives a synced day but cannot restore over a later clear', async t => {
    const { rewrites, saveHappiness } = store;
    const toast = await import('../../lib/toast.ts');
    const unmount = toast.registerToastHost(toast.newToastHostId());
    t.after(() => { toast.dismissToast(); unmount(); });
    const date = '2026-12-26';
    const other = '2026-12-19';
    await rewrites.getWhenReady();
    saveHappiness(date, 'keep');
    saveHappiness(date, '');
    await storage.exchangeRecords('first', async () => [{
      record_key: rewriteKey + '/' + other, revision: 1,
      payload: { date: other, original: 'another day', rewrite: '', createdAt: other, updatedAt: other },
    }]);
    assert.ok(toast.triggerActiveToastAction());
    assert.equal(rewrites.get()[date].happiness?.text, 'keep');
    assert.ok(rewrites.get()[other]);

    saveHappiness(date, '');
    const later = { text: '', updatedAt: '2099-01-01T01:00:00.000Z' };
    const map = rewrites.get();
    await storage.recordStorage.setItem(rewriteKey, JSON.stringify({ ...map, [date]: { ...map[date], happiness: later } }));
    await rewrites.reload();
    assert.ok(toast.triggerActiveToastAction());
    assert.deepEqual(rewrites.get()[date].happiness, later);
  });
});
