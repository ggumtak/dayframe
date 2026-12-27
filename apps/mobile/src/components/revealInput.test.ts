import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { act, createElement, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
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
    shows: new Set<() => void>(), hides: new Set<() => void>(), frames: new Map<number, () => void>(), scrolled: [] as number[], renders: 0, measured: 0,
    input: {} as any, banner: 0, layouts: new Map<string, () => void>(), onTouchMove: undefined as any, onTouchCancel: undefined as any,
  };
  const viewport = () => BOTTOM - TOP - world.banner - world.padding;
  const content = () => (world.above + world.subtasks) * ROW + ADD_ROW + 90;
  const rowTop = () => TOP + world.banner - world.scroll + (world.above + world.subtasks) * ROW;
  const pad = (padding: number) => { world.padding = padding; world.scroll = Math.max(0, Math.min(world.scroll, content() - viewport())); };
  const at = (y: () => number, height: () => number) => ({ measureInWindow: (read: (...a: number[]) => void) => read(0, y(), 411, height()) });
  const listen = (set: Set<() => void>, run: () => void) => { set.add(run); return { remove: () => { set.delete(run); } }; };

  const listTop = () => TOP + world.banner;
  const View = ({ ref, children, onLayout, onTouchMove, onTouchCancel, style }: any) => {
    useImperativeHandle(ref, () => onLayout ? at(listTop, () => BOTTOM - listTop()) : at(rowTop, () => ADD_ROW));
    useLayoutEffect(() => {
      if (!onLayout) return;
      Object.assign(world, { onTouchMove, onTouchCancel });
      world.layouts.set('box', onLayout);
    });
    useLayoutEffect(() => { world.layouts.get('box')?.(); }, []);
    const padding = [style].flat().find(item => item?.paddingBottom !== undefined)?.paddingBottom;
    // A new height is laid out a frame later.
    useLayoutEffect(() => { if (padding !== undefined) requestAnimationFrame(() => pad(padding)); }, [padding]);
    return children ?? null;
  };
  const TextInput = ({ ref, ...props }: any) => {
    useImperativeHandle(ref, () => ({ ...at(() => { world.measured += 1; return rowTop() + 5; }, () => 27), isFocused: () => world.focused, focus() {} }));
    useLayoutEffect(() => { world.input = props; world.renders += 1; });
    return null;
  };
  // As in React Native: the keyboard's place on screen against a frame relative to the parent (y = 0), worked out as the
  // keyboard shows and as the frame's height changes, not as the offset does.
  const KeyboardAvoidingView = ({ children, keyboardVerticalOffset = 0 }: any) => {
    const offset = useRef(0);
    useLayoutEffect(() => { offset.current = keyboardVerticalOffset; });
    useEffect(() => {
      const show = () => {
        const next = world.keyboard === null ? 0 : Math.max(0, BOTTOM - listTop() - (world.keyboard - offset.current));
        requestAnimationFrame(() => pad(next));
      };
      world.shows.add(show); world.hides.add(show); world.layouts.set('avoid', show);
      return () => { world.shows.delete(show); world.hides.delete(show); };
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
    '@/components/ScreenKeyboardAvoid': 'components/ScreenKeyboardAvoid.tsx', '@/components/SortableList': 'components/SortableList.tsx',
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
    ...at(() => listTop(), viewport), getInnerViewRef: () => at(() => listTop() - world.scroll, content),
    scrollTo: ({ y }: { y: number }) => { world.scrolled.push(y); world.scroll = Math.max(0, Math.min(y, content() - viewport())); },
  } };
  const { ScreenKeyboardAvoid } = load('components/ScreenKeyboardAvoid.tsx');
  const { useSortScroll } = load('components/SortableList.tsx');
  let sort: any;
  const { useTaskRowRenderers } = load('features/tasks/TaskList.tsx');
  const task = { id: 'a', title: 'A' };
  function Subtasks() {
    const { context } = useSortScroll(scroll);
    useLayoutEffect(() => { sort = context; });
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
    /** A banner above the list: React Native lays out children before their parents. */
    banner: async (height: number) => {
      world.banner = height;
      await act(async () => ['avoid', 'box'].forEach(name => world.layouts.get(name)?.()));
      await settle();
    },
    /** The owner scrolls by hand, or picks a row up: the list takes the touch over. */
    drag: async (by: number, lock = false) => {
      await act(async () => { if (lock) sort.setScrollEnabled(false); else world.onTouchMove?.(); world.onTouchCancel?.(); });
      world.scroll += by;
    },
    drop: () => act(async () => sort.setScrollEnabled(true)),
    shown: () => rowTop() >= listTop() && rowTop() + ADD_ROW <= (world.keyboard ?? BOTTOM),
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

test('a banner above the list, or its going away, leaves the field above the keyboard', async () => {
  const p = phone();
  await p.draw();
  await p.focus();
  await p.keyboard(KEYBOARD);
  await p.banner(56);
  assert.equal(p.viewport(), KEYBOARD - TOP - 56, 'the list still ends at the keyboard');
  assert.ok(p.shown(), 'with the banner');
  const scrolls = p.world.scrolled.length;
  await p.settle();
  assert.equal(p.world.scrolled.length, scrolls, 'one correction, not a loop');
  await p.banner(0);
  assert.equal(p.viewport(), KEYBOARD - TOP);
  assert.ok(p.shown(), 'without it');
  await p.unmount();
});

test('nothing scrolls back what the owner scrolled, or under a row being dragged', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = phone();
  await p.draw();
  await p.focus();
  await p.keyboard(KEYBOARD);
  const scrolls = p.world.scrolled.length;
  const later = async () => { t.mock.timers.tick(400); await p.settle(); };
  await p.drag(-70);
  await later();
  assert.equal(p.world.scrolled.length, scrolls, 'scrolled by hand');

  await p.keyboard(KEYBOARD - 10);
  assert.ok(p.shown(), 'a new keyboard height counts again');
  const held = p.world.scrolled.length;
  await p.drag(-70, true);
  await p.keyboard(KEYBOARD - 20);
  await later();
  assert.equal(p.world.scrolled.length, held, 'while a row is dragged');
  await p.drop();
  await later();
  assert.equal(p.world.scrolled.length, held, 'nor as it is dropped');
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

test('a field that adding a row carried above the list, as its task rises in the smart order, is followed there', async () => {
  const p = phone();
  p.world.above = 40;
  await p.draw();
  await p.focus();
  await p.keyboard(KEYBOARD);
  assert.ok(p.shown());
  p.world.subtasks += 1;
  p.world.above = 4;
  await p.draw();
  assert.ok(p.shown(), 'after the task moved up');
  // Scrolled away by hand, a new height of the list or the keyboard does not pull it back down.
  await p.drag(200);
  const scrolls = p.world.scrolled.length;
  await p.keyboard(KEYBOARD - 10);
  assert.equal(p.world.scrolled.length, scrolls);
  await p.unmount();
});

test('a row costs nothing until its field has the focus', async () => {
  const p = phone();
  await p.draw();
  const listeners = p.world.shows.size, renders = p.world.renders;
  assert.equal(listeners, 1, 'the screen has one listener, the row none');
  await p.keyboard(KEYBOARD);
  assert.deepEqual([p.world.measured, p.world.scrolled.length], [0, 0], 'another field has the keyboard');
  await p.focus();
  assert.ok(p.world.measured > 0);
  assert.deepEqual([p.world.shows.size, p.world.renders], [listeners, renders], 'no listener and no render for the focus');
  await p.blur();
  const measured = p.world.measured;
  await p.keyboard(KEYBOARD - 20);
  assert.equal(p.world.measured, measured, 'after the focus has gone');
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
