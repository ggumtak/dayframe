import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { act, createElement, useEffect } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');

/** The real component. The line of 할 일 and the sheet are stand-ins that say when they come and go. */
function screen() {
  const world = { row: { title: 'A', read: 0, target: 10, through: 20, finish: false } as object | null, open: () => {}, close: () => {}, sheets: [] as string[],
    held: undefined as string | undefined };
  const QuietLine = ({ onPress }: { onPress: () => void }) => { world.open = onPress; return null; };
  const Entry = ({ day, close }: { day: string; close: () => void }) => {
    world.close = close;
    useEffect(() => { world.sheets.push('+' + day); return () => { world.sheets.push('-' + day); }; }, [day]);
    return null;
  };
  const names = new Proxy({}, { get: () => () => '' });
  const stubs: Record<string, object> = {
    react: { ...require('react'), lazy: () => Entry },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': { onlineManager: { isOnline: () => true } },
    'react-native': {}, '@/components/ui': {}, '@/theme': { useTheme: () => ({ colors: {} }) }, './copy': names, './state': names,
    '@/data/session': { useSession: () => ({ account: { id: 'me' } }) },
    '@/features/today/QuietLine': { QuietLine },
    '@/features/sync/storage': { onRecordChange: () => () => {} },
    './today': { todaySelector: () => () => world.row },
  };
  const exports = {} as { TodayPlans: never };
  new Function('require', 'exports', ts.transpileModule(readFileSync(new URL('./TodayPlans.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)((name: string) => stubs[name], exports);
  const win = { HTMLIFrameElement: class {} };
  Object.assign(globalThis, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
  const ownerDocument = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
  const root = createRoot({ nodeType: 1, ownerDocument, tagName: 'DIV', addEventListener() {} });
  const onSheetDay = (day?: string) => { world.held = day; };
  return { world, show: (day: string) => act(async () => root.render(createElement(exports.TodayPlans, { day, quiet: true, onSheetDay } as never))),
    tap: (run: () => void) => act(async () => run()), leave: () => act(async () => root.unmount()) };
}

test('the reading sheet stays open with its own day, and what is typed in it, when the day turns', async () => {
  const { world, show, tap, leave } = screen();
  await show('2026-12-27');
  assert.equal(world.held, undefined);
  await tap(world.open);
  assert.deepEqual(world.sheets, ['+2026-12-27']);
  assert.equal(world.held, '2026-12-27', '할 일 draws everything anew on a new day, so it keeps this one');
  world.row = null; // Nothing to read on the new day.
  await show('2026-12-28');
  assert.deepEqual(world.sheets, ['+2026-12-27']);
  world.row = { title: 'A', read: 0, target: 10, through: 20, finish: false };
  await tap(world.close);
  assert.equal(world.held, undefined);
  await show('2026-12-29');
  await tap(world.open);
  assert.deepEqual(world.sheets, ['+2026-12-27', '-2026-12-27', '+2026-12-29'], 'opened again it is the new day');
  await leave();
  assert.equal(world.held, undefined);
});
