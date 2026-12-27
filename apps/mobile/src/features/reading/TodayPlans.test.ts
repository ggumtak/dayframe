import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { act, createElement, Fragment, useCallback, useEffect, useState } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');

/** The real component. The line of 할 일 and the sheet are stand-ins that say when they come and go. */
function screen() {
  const world = { row: { title: 'A', read: 0, target: 10, through: 20, finish: false } as object | null, open: () => {}, close: () => {}, sheets: [] as string[],
    written: [] as string[], account: { id: 'me' } };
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
    '@/data/session': { useSession: () => ({ account: world.account }) },
    '@/features/today/QuietLine': { QuietLine },
    '@/features/sync/storage': { onRecordChange: () => () => {} },
    './today': { todaySelector: () => () => world.row },
  };
  const exports = {} as { TodayPlans: never; TodayReading: never };
  new Function('require', 'exports', ts.transpileModule(readFileSync(new URL('./TodayPlans.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)((name: string) => stubs[name], exports);
  /** As 할 일 and the morning plan do: what belongs to the day is drawn anew as it turns, the sheet stands beside it. */
  const Day = ({ day }: { day: string }) => { useEffect(() => { world.written.push(day); }, [day]); return null; };
  const Screen = ({ day }: { day: string }) => {
    const [reading, setReading] = useState<string>();
    const close = useCallback(() => setReading(undefined), []);
    return createElement(Fragment, null,
      createElement(Fragment, { key: day }, createElement(Day, { day }), createElement(exports.TodayPlans, { day, quiet: true, onOpen: setReading } as never)),
      reading ? createElement(exports.TodayReading, { day: reading, close } as never) : null);
  };
  const win = { HTMLIFrameElement: class {} };
  Object.assign(globalThis, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
  const ownerDocument = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
  const root = createRoot({ nodeType: 1, ownerDocument, tagName: 'DIV', addEventListener() {} });
  return { world, show: (day: string) => act(async () => root.render(createElement(Screen, { day }))),
    tap: (run: () => void) => act(async () => run()), leave: () => act(async () => root.unmount()) };
}

test('the reading sheet stays open with its own day, and what is typed in it, while the screen goes on to the new day', async () => {
  const { world, show, tap, leave } = screen();
  await show('2026-12-26');
  await tap(world.open);
  assert.deepEqual(world.sheets, ['+2026-12-26']);
  world.row = null; // Nothing to read on the other day.
  // A later day-start hour can also turn the day back. What the screen writes by itself is of the real day at once.
  await show('2026-12-25');
  await show('2026-12-27');
  assert.deepEqual(world.sheets, ['+2026-12-26']);
  assert.deepEqual(world.written, ['2026-12-26', '2026-12-25', '2026-12-27']);
  world.row = { title: 'A', read: 0, target: 10, through: 20, finish: false };
  await tap(world.close);
  await show('2026-12-28');
  await tap(world.open);
  assert.deepEqual(world.sheets, ['+2026-12-26', '-2026-12-26', '+2026-12-28'], 'opened again it is the new day');
  await leave();
});

test('the reading sheet of one account closes with it and does not open for the next', async () => {
  const { world, show, tap, leave } = screen();
  await show('2026-12-26');
  await tap(world.open);
  world.account = { id: 'other' };
  await show('2026-12-26');
  assert.deepEqual(world.sheets, ['+2026-12-26', '-2026-12-26']);
  world.account = { id: 'me' };
  await show('2026-12-26');
  assert.deepEqual(world.sheets, ['+2026-12-26', '-2026-12-26'], 'closed for good');
  await leave();
});
