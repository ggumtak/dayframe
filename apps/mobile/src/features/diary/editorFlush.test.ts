import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('an immediate backup and an account change save all three open diary fields before their timers', async t => {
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
    ['@/lib/toast', 'export const warnLocalWrite = () => {}; export const showToast = () => {};'],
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
  t.after(() => hooks.deregister());
  const storage = await import('../sync/storage.ts');
  const { diaryKey, rewriteKey } = await import('../sync/records.ts');
  const client = await import('@/data/client' as string);
  const noop = () => {};
  const identity = (value: unknown) => value;
  const cleanup: (() => void)[] = [];
  const modules: Record<string, unknown> = {
    '@/features/sync/storage': storage, '@/data/client': client,
    './store': await import('./store.ts'), './rewriteStore': await import('./rewriteStore.ts'),
    './model': await import('./model.ts'), './rewrite': await import('./rewrite.ts'),
    './useWritingInput': { useWritingInput: () => ({ inputProps: {}, typedText: noop, replaceText: noop }) },
    '@/features/keyboard': { useSubmitShortcut: noop },
    '@/theme': { space: {}, type: {}, radius: {}, fontFamily: {}, useTheme: () => ({ colors: {} }) },
    'react-native': {
      Platform: { OS: 'android', select: () => ({}) }, StyleSheet: { create: identity },
      useWindowDimensions: () => ({ height: 800, fontScale: 1 }),
    },
    react: {
      memo: identity, useCallback: identity, useImperativeHandle: noop, useRef: (current: unknown) => ({ current }),
      useState: (init: unknown) => [typeof init === 'function' ? init() : init, noop],
      useEffect: (effect: () => void | (() => void)) => { const off = effect(); if (off) cleanup.push(off); },
    },
  };
  const date = '2026-12-20';
  // Run the editor code, capture the native input callback and hold its debounce timer.
  function mount(file: string, name = file) {
    let type: ((value: string) => void) | undefined;
    const jsx = (_component: unknown, props: { onChangeText?: typeof type }) => { if (props.onChangeText) type = props.onChangeText; };
    modules['react/jsx-runtime'] = { jsx, jsxs: jsx };
    const source = readFileSync(new URL('./' + file + '.tsx', import.meta.url), 'utf8');
    const code = ts.transpileModule(source + (name === file ? '' : '\nexport { DiaryEditor };'), {
      fileName: file + '.tsx', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports: Record<string, (props: object) => void> = {};
    runInNewContext(code, { exports, require: (key: string) => modules[key] ?? {}, setTimeout: () => 1, clearTimeout: noop });
    exports[name]({ date, dateIso: date, stored: '', storedContent: '', endSweep: noop, onDraftLengthChange: noop, registerHandle: noop, appendRef: {} });
    assert.ok(type);
    return type;
  }
  await storage.bindRecords('first', 'first');
  const fields = [mount('ThoughtDiaryView', 'DiaryEditor'), mount('RewriteEditor'), mount('RewriteHappiness')];
  const saved = async () => {
    const thought = JSON.parse(await storage.recordStorage.getItem(diaryKey) ?? '{}')[date];
    const day = JSON.parse(await storage.recordStorage.getItem(rewriteKey) ?? '{}')[date];
    return [thought?.content, day?.draft, day?.happiness?.text];
  };
  const input = ['thought', 'rewrite', 'line'];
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
  assert.deepEqual({ backup, second, first: await saved() }, {
    backup: input, second: [undefined, undefined, undefined], first: final,
  });
});
