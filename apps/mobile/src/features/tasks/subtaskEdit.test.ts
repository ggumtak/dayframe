import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('the task screen submits each edit once', async t => {
  const sub = { id: 'sub', title: 'first' };
  const byId = new Map([[sub.id, sub]]);
  const writes: string[] = [];
  let rename: (task: typeof sub) => void, change: (text: string) => void, blur: () => void, background: (state: string) => void;
  let title: { onChangeText: (text: string) => void; onBlur: () => void };
  let note: typeof title;
  let slot = 0;
  const slots = new Map<number, unknown>();
  const noop = () => {};
  const identity = (v: unknown) => v;
  // Capture the real menu, row and background handlers without mounting native views.
  function jsx(_view: unknown, props: {
    onRename?: typeof rename; onChangeDraft?: typeof change; renderItem?: typeof rename; onCommitEdit?: (focus: boolean) => void;
    maxLength?: number; onChangeText?: (text: string) => void; onBlur?: () => void;
  }) {
    if (props.maxLength === 500 && props.onBlur && props.onChangeText) title = { onChangeText: props.onChangeText, onBlur: props.onBlur };
    if (props.maxLength === 10000 && props.onBlur && props.onChangeText) note = { onChangeText: props.onChangeText, onBlur: props.onBlur };
    if (props.onRename) rename = props.onRename;
    if (props.renderItem) props.renderItem(sub);
    if (props.onChangeDraft) change = props.onChangeDraft;
    if (props.onCommitEdit) blur = props.onCommitEdit.bind(null, false);
  }
  const mocks = {
    jsx, jsxs: jsx, memo: identity, useCallback: identity, useMemo: (fn: () => unknown) => fn(),
    useEffect: (effect: () => void) => effect(), useRef: (current: unknown) => ({ current }),
    useState: (initial: unknown) => {
      const id = slot++;
      if (!slots.has(id)) slots.set(id, initial);
      return [slots.get(id), (value: unknown) => slots.set(id, value)];
    }, useTheme: () => ({ colors: {} }),
    Keyboard: { addListener: noop }, AppState: { addEventListener: (_: string, fn: typeof background) => { background = fn; } },
    haptic: { tap: noop }, Temporal: { PlainDate: { from: noop } }, useDailyFocus: () => ({ isMit: noop, isEvening: noop }),
    taskLinks: { useValue: () => ({}) }, useReminderOverrides: () => ({ tasks: {} }),
    Platform: { select: noop }, StyleSheet: { create: identity }, useStartLabel: noop,
    useTaskIndex: () => ({ byId, children: new Map([['parent', [sub]]]) }),
    useSubtaskProgress: () => ({ completedChildren: new Map() }),
    useTaskKinds: () => ({ checks: new Set(), focusable: new Set() }),
    useTaskFlow: () => ({ update: (id: string, patch: { title?: string; notes?: string }) => {
      for (const field of [patch.title, patch.notes]) if (field !== undefined) writes.push(id + '/' + field);
    } }),
  };
  const source = readFileSync(new URL('../../app/task/[id].tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source + '\nexport { TaskEditor };', {
    fileName: 'task.tsx', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, (props: object) => void> = {};
  const view = new Proxy(mocks, { get: (obj, key) => Reflect.get(obj, key) ?? (() => ({})) });
  runInNewContext(code, { exports, require: () => view, setTimeout: noop, clearTimeout: noop });
  const render = (text: string) => {
    slot = 0;
    exports.TaskEditor({ task: { id: 'parent', title: text }, onExiting: noop });
  };
  t.beforeEach(() => { slots.clear(); writes.length = 0; });
  await t.test('leaving an untouched rename never resubmits a stale subtask title after a peer edit', () => {
    render('parent');
    rename!(sub);
    byId.set(sub.id, { ...sub, title: 'newer' });
    background!('background');
    blur!();
    rename!(byId.get(sub.id)!);
    change!('saved');
    background!('background');
    byId.set(sub.id, { ...sub, title: 'later' });
    blur!();
    rename!(byId.get(sub.id)!);
    change!('typed');
    blur!();
    assert.deepEqual(writes, ['sub/saved', 'sub/typed']);
  });

  await t.test('acknowledging a trimmed title lets the next peer rename stand', () => {
    render('parent');
    // A trailing space isn't another edit after the trimmed title was acknowledged.
    title!.onChangeText('saved ');
    render('parent');
    title!.onBlur();
    render('saved');
    render('saved');
    render('peer');
    render('peer');
    background!('background');
    assert.deepEqual(writes, ['parent/saved']);
  });

  await t.test('backgrounding and blur before acknowledgement queue a title and a memo just once', () => {
    render('peer');
    // The cache update is asynchronous. Backgrounding and blur can happen before it lands.
    title!.onChangeText('renamed');
    render('peer');
    title!.onBlur();
    background!('background');
    render('renamed');
    note!.onChangeText('memo');
    render('renamed');
    background!('background');
    note!.onBlur();
    assert.deepEqual(writes, ['parent/renamed', 'parent/memo']);
  });
});
