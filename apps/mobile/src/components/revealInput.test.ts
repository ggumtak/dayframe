import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { act, createElement, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');
const src = new URL('../', import.meta.url);

/** A 914 dp phone as measured on the emulator: the list starts at 152 and ends at 847 above the tab bar. */
const TOP = 152, BOTTOM = 847, KEYBOARD = 578;
const ROW = 48, ADD_ROW = 38;

/** The real list row, hook and wrapper on stand-ins for the native views, which know where everything is. */
function phone() {
  const world = {
    keyboard: null as number | null, padding: 0, scroll: 0, above: 6, subtasks: 4, focused: false,
    shows: new Set<() => void>(), hides: new Set<() => void>(), frames: new Map<number, () => void>(), scrolled: [] as number[], renders: 0,
    input: {} as any,
  };
  const viewport = () => BOTTOM - TOP - world.padding;
  const content = () => (world.above + world.subtasks) * ROW + ADD_ROW + 90;
  const rowTop = () => TOP - world.scroll + (world.above + world.subtasks) * ROW;
  const at = (y: () => number, height: () => number) => ({ measureInWindow: (read: (...a: number[]) => void) => read(0, y(), 411, height()) });
  const listen = (set: Set<() => void>, run: () => void) => { set.add(run); return { remove: () => { set.delete(run); } }; };

  const View = ({ ref, children, onLayout }: any) => {
    useImperativeHandle(ref, () => onLayout ? at(() => TOP, () => BOTTOM - TOP) : at(rowTop, () => ADD_ROW));
    useLayoutEffect(() => { onLayout?.(); }, [onLayout]);
    return children ?? null;
  };
  const TextInput = ({ ref, ...props }: any) => {
    useImperativeHandle(ref, () => ({ ...at(() => rowTop() + 5, () => 27), isFocused: () => world.focused, focus() {} }));
    useLayoutEffect(() => { world.input = props; world.renders += 1; });
    return null;
  };
  // As in React Native: the keyboard's place on screen against a frame that is relative to the parent (y = 0).
  const KeyboardAvoidingView = ({ children, keyboardVerticalOffset = 0 }: any) => {
    const [, draw] = useState(0);
    const offset = useRef(0);
    useLayoutEffect(() => { offset.current = keyboardVerticalOffset; });
    useEffect(() => {
      const show = () => {
        // The new height is laid out a frame after the event.
        requestAnimationFrame(() => { world.padding = Math.max(0, BOTTOM - TOP - (world.keyboard! - offset.current)); draw(n => n + 1); });
      };
      const hide = () => { world.padding = 0; world.scroll = Math.min(world.scroll, Math.max(0, content() - viewport())); };
      world.shows.add(show); world.hides.add(hide);
      return () => { world.shows.delete(show); world.hides.delete(hide); };
    }, []);
    return children;
  };
  const native = {
    View, TextInput, KeyboardAvoidingView, Pressable: () => null, Text: () => null, Platform: { OS: 'android' }, StyleSheet: { create: (s: object) => s },
    Keyboard: {
      metrics: () => world.keyboard === null ? undefined : { screenY: world.keyboard },
      addListener: (name: string, run: () => void) => listen(name === 'keyboardDidShow' ? world.shows : world.hides, run),
    },
  };
  const loaded = new Map<string, any>();
  const real: Record<string, string> = {
    '@/components/useRevealInput': 'components/useRevealInput.ts', './useRevealInput': 'components/useRevealInput.ts',
    '@/components/ScreenKeyboardAvoid': 'components/ScreenKeyboardAvoid.tsx',
  };
  // Everything else the row imports: any value, any hook, and nothing on screen.
  const noop: any = new Proxy(() => null, { get: (_, key) => key === Symbol.toPrimitive ? () => 0 : noop, apply: () => noop });
  const jsx = (type: any, { key, ...props }: any, id?: string) => type === noop ? null : createElement(type, { ...props, key: id });
  const jsxs = (type: any, { children, ...props }: any, id?: string) => type === noop ? null : createElement(type, { ...props, key: id }, ...children);
  const { Fragment } = require('react');
  function load(file: string) {
    if (loaded.has(file)) return loaded.get(file);
    const exports = {};
    loaded.set(file, exports);
    const code = ts.transpileModule(readFileSync(new URL(file, src), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'exports', code)((name: string) => name === 'react/jsx-runtime' ? { jsx, jsxs, Fragment } : name.startsWith('react') && !name.startsWith('react-native') ? require(name)
      : name === 'react-native' ? native : real[name] ? load(real[name]) : noop, exports);
    return exports;
  }
  const scroll = { current: {
    ...at(() => TOP, viewport), getInnerViewRef: () => at(() => TOP - world.scroll, content),
    scrollTo: ({ y }: { y: number }) => { world.scrolled.push(y); world.scroll = Math.max(0, Math.min(y, content() - viewport())); },
  } };
  const { ScreenKeyboardAvoid } = load('components/ScreenKeyboardAvoid.tsx');
  const { useTaskRowRenderers } = load('features/tasks/TaskList.tsx');
  const task = { id: 'a', title: 'A' };
  function Subtasks() {
    const children = new Map([['a', Array.from({ length: world.subtasks }, (_, i) => ({ id: 's' + i, title: 's' }))]]);
    return useTaskRowRenderers({
      model: { children, completedChildren: new Map(), progress: new Map(), projectNames: new Map(), expanded: new Set(['a']), createSubtask() {} },
      selectedIds: null,
    }).renderSubtasks(task, true);
  }
  const win = { HTMLIFrameElement: class {} };
  let serial = 0;
  Object.assign(globalThis, {
    window: win, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (run: () => void) => { world.frames.set(++serial, run); return serial; },
    cancelAnimationFrame: (id: number) => { world.frames.delete(id); },
  });
  const ownerDocument = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
  const root = createRoot({ nodeType: 1, ownerDocument, tagName: 'DIV', addEventListener() {} });
  const settle = () => act(async () => {
    for (let i = 0; i < 40 && world.frames.size; i += 1) {
      const due = [...world.frames.values()];
      world.frames.clear();
      due.forEach(run => run());
      await Promise.resolve();
    }
  });
  const draw = async () => { await act(async () => root.render(createElement(ScreenKeyboardAvoid, { scroll }, createElement(Subtasks)))); await settle(); };
  return {
    world, draw, settle, unmount: () => act(async () => root.unmount()),
    focus: async () => { world.focused = true; await act(async () => world.input.onFocus?.()); await settle(); },
    blur: async () => { world.focused = false; await act(async () => world.input.onBlur?.()); await settle(); },
    type: (text: string) => act(async () => world.input.onChangeText(text)),
    keyboard: async (y: number | null) => {
      world.keyboard = y;
      await act(async () => [...y === null ? world.hides : world.shows].forEach(run => run()));
      await settle();
    },
    shown: () => rowTop() >= TOP && rowTop() + ADD_ROW <= (world.keyboard ?? BOTTOM),
    viewport,
  };
}

test('the inline subtask field stays above the keyboard as it opens, as rows are added and as it grows', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = phone();
  await p.draw();
  await p.focus();
  await p.keyboard(KEYBOARD);
  assert.equal(p.viewport(), KEYBOARD - TOP, 'the list ends at the keyboard, whatever is above it');
  assert.ok(p.shown(), 'opened');
  // Android's own scroll, to the text alone, ends after ours.
  p.world.scroll -= 9;
  t.mock.timers.tick(400);
  await p.settle();
  assert.ok(p.shown(), 'after the native scroll');
  for (let i = 0; i < 6; i += 1) {
    p.world.subtasks += 1;
    await p.draw();
    assert.ok(p.shown(), 'after adding ' + (i + 1));
  }
  await p.keyboard(KEYBOARD - 124);
  assert.ok(p.shown(), 'a taller keyboard');
  await p.keyboard(null);
  assert.equal(p.viewport(), BOTTOM - TOP, 'the room goes away with the keyboard');
  await p.unmount();
});

test('a field that already shows is never scrolled, and typing scrolls nothing', async () => {
  const p = phone();
  p.world.above = 0;
  await p.draw();
  await p.focus();
  await p.keyboard(KEYBOARD);
  await p.type('one');
  p.world.subtasks += 1;
  await p.draw();
  assert.ok(p.shown());
  assert.deepEqual(p.world.scrolled, []);
  assert.equal(p.world.input.value, 'one', 'what was typed is still there');
  await p.unmount();
});

test('a row costs nothing until its field has the focus', async () => {
  const p = phone();
  await p.draw();
  const before = p.world.shows.size, renders = p.world.renders;
  await p.keyboard(KEYBOARD);
  assert.deepEqual([p.world.shows.size, p.world.scrolled.length], [before, 0], 'another field has the keyboard');
  await p.focus();
  assert.equal(p.world.shows.size, before + 1);
  assert.equal(p.world.renders, renders, 'no render for the focus');
  await p.blur();
  assert.equal(p.world.shows.size, before);
  await p.focus();
  await p.unmount();
  assert.equal(p.world.shows.size, 0);
});

test('screens leave the space above their list to ScreenKeyboardAvoid', () => {
  const bare = (readdirSync(new URL('app/', src), { recursive: true }) as string[]).filter(file => file.endsWith('.tsx')
    && readFileSync(new URL('app/' + file.replaceAll('\\', '/'), src), 'utf8').includes('<KeyboardAvoidingView'));
  // Sign-in has nothing above it.
  assert.deepEqual(bare, ['sign-in.tsx']);
});
