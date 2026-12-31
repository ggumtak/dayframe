import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

import { AI_ROUTES } from '../features/ai/routes.ts';
import * as routines from '../features/habits/routines.ts';
import { matchesCombo } from '../features/keyboard/normalize.ts';
import type { KeyHandler } from '../features/keyboard/types.ts';
import { PRIORITY_ORDER, priorityMark, taskA11yLabel } from '../features/tasks/priority.ts';
import { colorsFor, priorityTone } from '../theme/tokens.ts';

type Props = {
  children?: unknown; accessibilityLabel?: string; accessibilityHint?: string;
  onPress?: () => void; style?: object[]; name?: string;
};
const identity = (value: unknown) => value;
const noop = () => {};

// Run the screen's JSX and handlers with stand-ins for native views and no account or storage.
function screen(file: string, stubs: object) {
  const elements: Props[] = [];
  const jsx = (view: string | ((p: Props) => void), props: Props) => {
    if (typeof view === 'function') return view(props);
    elements.push(props);
    return props;
  };
  const mocks = {
    jsx, jsxs: jsx, memo: identity, useCallback: identity, useMemo: (fn: () => unknown) => fn(),
    useRef: (current: unknown) => ({ current }), useState: (v: unknown) => [typeof v === 'function' ? v() : v, noop],
    useScreenFocused: () => true, useTheme: () => ({ colors: colorsFor(false, 'blue') }),
    StyleSheet: { create: identity }, Platform: { OS: 'android' }, space: {}, radius: {}, type: {},
    haptic: { tap: noop, light: noop, success: noop }, matchesCombo, ...stubs,
  };
  const ui = new Proxy(mocks, { get: (obj, key) => Reflect.get(obj, key) ?? (String(key).startsWith('use') ? () => ({}) : key) });
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const views: Record<string, (props: object) => void> = {};
  new Function('require', 'exports', code)(() => ui, views);
  return {
    render(props = {}) { elements.length = 0; (views.default ?? views.TaskRow)(props); },
    button: (label: string) => elements.find(p => p.accessibilityLabel === label && p.onPress),
    words: (text: string) => elements.filter(p => p.children === text),
    elements,
  };
}

test('quick add is separate from the row, ignores a second tap before refresh and works again after undo', () => {
  const made: string[] = [], removed: string[] = [], opened: string[] = [];
  const categories = routines.galleryCategories.slice();
  let cards = 0;
  let undo: () => void;
  const gallery = screen('../app/routines.tsx', {
    ...routines, galleryCategories: categories, SectionCard: () => { cards++; },
    useHabits: () => ({ data: [{ id: 'mine', name: '명상10분' }, { name: '물 2리터 마시기', archived_at: 'past' }] }),
    useHabitActions: () => ({ create: (input: { name: string }) => String(made.push(input.name)), remove: (id: string) => removed.push(id) }),
    deviceTimeZone: () => 'Asia/Seoul', setHabitMeta: noop,
    showToast: (_: string, options: { onAction?: () => void }) => { if (options.onAction) undo = options.onAction; },
    router: { push: ({ params }: { params: { id: string } }) => opened.push(params.id) },
  });
  gallery.render();
  assert.equal(cards, 1);
  assert.equal(gallery.button('명상 10분 바로 추가'), undefined);
  gallery.button('명상 10분, 매일, 이미 추가한 습관, 자세히 보기')!.onPress!();
  const main = gallery.button('물 2리터 마시기, 하루 8번, 눌러서 설정하고 추가하기')!;
  const add = gallery.button('물 2리터 마시기 바로 추가')!;
  assert.ok(gallery.elements.some(({ children }) => Array.isArray(children) && children.includes(main) && children.includes(add)));
  add.onPress!();
  add.onPress!();
  assert.deepEqual(made, ['물 2리터 마시기']);
  undo!();
  add.onPress!();
  assert.deepEqual([removed, made.length, opened], [['1'], 2, ['mine']]);
  categories[0] = { ...categories[0], items: [] };
  cards = 0;
  gallery.render();
  assert.equal(cards, 0);
});

test('the hub keeps the key requirement in each hint, with the same destination for taps and number keys', () => {
  let ready = true, hasKey = false, running = false;
  let key: KeyHandler;
  const routes: string[] = [];
  const room = { id: 'room', messages: [] };
  const hub = screen('../app/assistant/index.tsx', {
    AI_ROUTES, useAiKeyStatus: () => ({ ready, hasKey }), useAiChannelStatus: (id: string) => running && id === 'plan' ? 'loading' : 'idle',
    askChat: { useValue: () => ({ rooms: [room] }) }, getActiveRoom: () => room, useAskGlobalSummary: () => ({ runningRoomIds: [] }),
    useAskRoomRuntime: () => ({ waiting: [] }),
    assistantSource: () => ({ screen: 'app' }), appGuide: () => [], screenTitle: () => 'Dayframe',
    router: { push: (route: string) => routes.push(route) }, useKeyHandler: (fn: KeyHandler) => { key = fn; },
  });
  const names = ['메모 정리', 'AI 하루 계획', '큰 일 쪼개기', '주간 돌아보기'];
  const tools = [AI_ROUTES.organize, AI_ROUTES.plan, AI_ROUTES.breakdown, AI_ROUTES.review];
  for (hasKey of [false, true]) {
    hub.render();
    assert.equal(hub.words('대화와 AI 도구에는 AI 연결 키가 필요해요.').length, hasKey ? 0 : 1);
    assert.equal(hub.words('AI 연결 키 필요').length, 0);
    assert.equal(hub.elements.filter(p => p.name === 'key').length, hasKey ? 0 : 1);
    for (const name of names) {
      const button = hub.button(name)!;
      assert.equal(button.accessibilityHint!.includes('AI 연결 키 필요'), !hasKey);
      button.onPress!();
    }
    for (const digit of '12345') {
      const event = { key: digit, editing: false, repeat: false, ctrl: false, alt: false, meta: false, shift: false, modal: false };
      key!(event);
      key!({ ...event, repeat: true });
      assert.equal(key!({ ...event, editing: true }), false);
    }
    assert.deepEqual(routes.splice(0), hasKey ? [...tools, AI_ROUTES.ask, ...tools] : Array(9).fill(AI_ROUTES.key));
  }
  running = true;
  hub.render();
  assert.equal(hub.button('AI 하루 계획')!.accessibilityHint, '진행 중');
  assert.equal(hub.words('진행 중…').length, 1);
  ready = hasKey = false;
  hub.render();
  assert.equal(hub.words('에일리 연결').length, 0);
});

test('task marks use priority ink in all three row layouts and inherit the title colour on check', () => {
  let dark = false, checked = false;
  const row = screen('./TaskRow.tsx', {
    priorityMark, priorityTone, taskA11yLabel, useTheme: () => ({ colors: colorsFor(dark, 'blue') }),
    useState: () => [checked, noop], useLayout: () => ({ column: { width: 360 } }),
    usePersonalPrefs: () => ({ density: 'default', swipeLeft: 'none', swipeRightPrimary: 'none', swipeRightSecondary: 'none' }),
    appLinksAvailable: false, useTaskPomo: () => null,
    dueBucket: () => 'none', dueDate: () => null, dueMinutes: () => null, formatDue: () => null, runCopy: { focus: identity },
  });
  for (dark of [false, true]) for (checked of [false, true]) for (const variant of ['today', 'default', 'matrix']) {
    for (const priority of PRIORITY_ORDER) {
      row.render({ variant, task: { id: 'a', title: '창문 열기', priority } });
      const marks = row.elements.filter(p => typeof p.children === 'string' && /^!+ $/.test(p.children));
      assert.deepEqual(marks.map(p => p.children), priority === 4 ? [] : [priorityMark(priority) + ' ']);
      if (priority < 4) assert.equal(Object.assign({}, ...marks[0].style!).color, checked ? undefined : priorityTone(colorsFor(dark, 'blue'), priority).text);
    }
  }
});
