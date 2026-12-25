import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { after, afterEach, beforeEach, mock, test } from 'node:test';

import {
  BACK_EXIT_MESSAGE, BACK_EXIT_READABLE, BACK_EXIT_SPOKEN, cancelBackExit, cancelBackExitOnTouch, installBackExit,
} from './backExit.ts';
import {
  dismissToast, endUndo, getToastSnapshot, newToastHostId, registerToastHost, showToast, TOAST_ERROR_READ, toastDurationFor,
} from './toast.ts';

const src = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(src, file), 'utf8');

/** React Native's BackHandler.android.js: newest first, and the app closes when nobody takes the press. */
const listeners: (() => boolean)[] = [];
const appStates: ((state: string) => void)[] = [];
let closed = 0;
const back = {
  addEventListener(_event: string, listener: () => boolean) {
    listeners.push(listener);
    return { remove: () => { listeners.splice(listeners.indexOf(listener), 1); } };
  },
};
function pressBack(): void {
  for (let i = listeners.length - 1; i >= 0; i--) if (listeners[i]()) return;
  closed += 1;
}

let speak: (on: boolean) => void = () => {};
installBackExit(back, { addEventListener: (_event, listener) => appStates.push(listener) }, {
  isScreenReaderEnabled: () => Promise.resolve(false),
  addEventListener: (_event, listener) => { speak = listener; },
});

const shown = () => getToastSnapshot().toast?.message ?? null;
const readable = toastDurationFor({ message: BACK_EXIT_MESSAGE });
let unmount: () => void;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  closed = 0;
  unmount = registerToastHost(newToastHostId());
});
afterEach(() => {
  while (shown()) dismissToast();
  unmount();
  mock.timers.reset();
});
after(() => mock.restoreAll());

test('Back asks first and closes on the second press while the message is there', () => {
  pressBack();
  assert.equal(shown(), BACK_EXIT_MESSAGE);
  assert.equal(closed, 0);
  mock.timers.tick(readable - 1);
  pressBack();
  assert.equal(closed, 1);
  assert.equal(shown(), null, 'the app does not reopen with the message');
});

test('a second Back before the message can be read does not close the app', () => {
  for (const gap of [0, 80, BACK_EXIT_READABLE - 1]) {
    pressBack();
    mock.timers.tick(gap);
    pressBack();
    assert.deepEqual([closed, shown()], [0, BACK_EXIT_MESSAGE], `${gap} ms`);
    cancelBackExit();
  }
  pressBack();
  mock.timers.tick(BACK_EXIT_READABLE);
  pressBack();
  assert.equal(closed, 1);
});

test('with a screen reader on the message stays long enough to be read out', () => {
  speak(true);
  pressBack();
  mock.timers.tick(BACK_EXIT_SPOKEN - 1);
  assert.equal(shown(), BACK_EXIT_MESSAGE);
  pressBack();
  assert.equal(closed, 1);
  speak(false);
  pressBack();
  mock.timers.tick(readable);
  assert.equal(shown(), null);
});

test('a screen reader that was already on at the start counts, and a failed check does not matter', async () => {
  const alone: (() => boolean)[] = [];
  const install = (enabled: Promise<boolean>) => installBackExit(
    { addEventListener: (_event, listener) => alone.push(listener) }, { addEventListener: () => {} },
    { isScreenReaderEnabled: () => enabled, addEventListener: () => {} });
  install(Promise.resolve(true));
  await Promise.resolve();
  pressBack();
  mock.timers.tick(BACK_EXIT_SPOKEN - 1);
  assert.equal(shown(), BACK_EXIT_MESSAGE);
  install(Promise.reject(new Error('no service')));
  await Promise.resolve();
  speak(false);
});

test('once the message is gone Back asks again', () => {
  pressBack();
  mock.timers.tick(readable);
  assert.equal(shown(), null);
  pressBack();
  assert.equal(closed, 0);
  assert.equal(shown(), BACK_EXIT_MESSAGE);
});

test('going to the background, another tab, a key or a tap means asking again', () => {
  for (const other of [() => appStates.forEach((change) => change('background')), cancelBackExit,
    () => cancelBackExitOnTouch(200, 360)]) {
    pressBack();
    other();
    assert.equal(shown(), null);
    pressBack();
    assert.equal(closed, 0);
    cancelBackExit();
  }
});

test('the first touch of the Back gesture at either edge does not cancel the question', () => {
  pressBack();
  cancelBackExitOnTouch(3, 360);
  cancelBackExitOnTouch(357, 360);
  mock.timers.tick(BACK_EXIT_READABLE);
  pressBack();
  assert.equal(closed, 1);
});

test('doing something else never closes another message', () => {
  showToast('저장하지 못했어요.', { tone: 'error' });
  cancelBackExit();
  cancelBackExitOnTouch(200, 360);
  appStates.forEach((change) => change('background'));
  assert.equal(shown(), '저장하지 못했어요.');
});

test('a newer message takes the place, so the next Back asks again', () => {
  pressBack();
  showToast('저장하지 못했어요.', { tone: 'error' });
  pressBack();
  assert.equal(closed, 0);
  assert.equal(shown(), BACK_EXIT_MESSAGE);
});

test('an undo steps aside for the question and comes back', () => {
  let sent = 0;
  let undone = 0;
  showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => { undone += 1; }, onDismiss: () => { sent += 1; } });
  pressBack();
  assert.equal(shown(), BACK_EXIT_MESSAGE, 'the question is readable even over an undo');
  assert.equal(closed, 0);
  mock.timers.tick(readable);
  assert.equal(shown(), '삭제했습니다.');
  assert.equal(sent, 0);
  pressBack();
  cancelBackExit();
  assert.equal(shown(), '삭제했습니다.', 'a tap brings the undo back at once');
  getToastSnapshot().toast?.onAction?.();
  assert.deepEqual([undone, sent, closed], [1, 0, 0]);
});

test('closing sends a delete its undo still holds, once', () => {
  let sent = 0;
  showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => {}, onDismiss: () => { sent += 1; } });
  pressBack();
  pressBack();
  assert.deepEqual([closed, sent, shown()], [0, 0, BACK_EXIT_MESSAGE], 'a quick double press sends nothing');
  mock.timers.tick(BACK_EXIT_READABLE);
  pressBack();
  assert.deepEqual([closed, sent, shown()], [1, 1, null]);
  mock.timers.tick(60_000);
  assert.equal(sent, 1);
});

test('an error nobody could read yet is still there after closing', () => {
  showToast('저장하지 못했어요.', { tone: 'error' });
  mock.timers.tick(TOAST_ERROR_READ - 100);
  pressBack();
  assert.equal(shown(), BACK_EXIT_MESSAGE);
  mock.timers.tick(BACK_EXIT_READABLE);
  pressBack();
  assert.equal(closed, 1);
  assert.equal(shown(), '저장하지 못했어요.');
});

test('endUndo ends an undo and leaves an error', () => {
  let sent = 0;
  showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => {}, onDismiss: () => { sent += 1; } });
  endUndo();
  assert.deepEqual([sent, shown()], [1, null]);
  showToast('저장하지 못했어요.', { tone: 'error' });
  endUndo();
  assert.equal(shown(), '저장하지 못했어요.');
});

test('with nowhere to show the question Back closes the app at once', () => {
  unmount();
  pressBack();
  assert.equal(closed, 1);
  unmount = registerToastHost(newToastHostId());
});

test('whatever is open takes Back before the question, however early it subscribed after install', () => {
  let open = true;
  const sheet = back.addEventListener('hardwareBackPress', () => {
    const took = open;
    open = false;
    return took;
  });
  pressBack();
  assert.equal(open, false);
  assert.equal(shown(), null);
  pressBack();
  assert.equal(shown(), BACK_EXIT_MESSAGE);
  assert.equal(closed, 0);
  sheet.remove();
});

test('the navigator has nothing to go back to after moving between tabs', () => {
  const load = createRequire(import.meta.url);
  const { TabRouter } = load('expo-router/build/react-navigation/routers/TabRouter.js');
  const behaviour = /backBehavior="(\w+)"/.exec(read('app/(tabs)/_layout.tsx'))?.[1];
  const routeNames = ['index', 'inbox', 'habits'];
  const options = { routeNames, routeParamList: {}, routeGetIdList: {} };
  const router = TabRouter({ backBehavior: behaviour });
  const act = (state: unknown, action: object) => router.getStateForAction(state, action, options);
  let state = router.getInitialState?.(options) ?? {
    key: 'tabs', type: 'tab', index: 0, routeNames, routes: [{ key: 'index-1', name: 'index' }], stale: false, preloadedRouteKeys: [],
  };
  for (const name of ['inbox', 'habits', 'inbox', 'index', 'habits']) {
    state = act(state, { type: 'NAVIGATE', payload: { name } }).state;
  }
  assert.equal(state.routes[state.index].name, 'habits');
  assert.equal(act(state, { type: 'GO_BACK' })?.state, undefined);
});

test('the question is installed before Expo Router loads, so before any other Back listener can exist', () => {
  const entry = [...read('../index.ts').matchAll(/^import '([^']+)';$/gm)].map(([, name]) => name);
  assert.deepEqual(entry, ['./src/lib/temporalStart', './src/background', './src/backExit', 'expo-router/entry']);
  assert.match(read('backExit.ts'), /^if \(Platform\.OS === 'android'\) installBackExit\(BackHandler, AppState, AccessibilityInfo\);$/m);
  // One that subscribes while its module loads could come from the background handlers: none may.
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || /backExit/.test(file)) continue;
    assert.doesNotMatch(read(file), /^(\S.*)?BackHandler\.addEventListener/m, file);
    assert.doesNotMatch(read(file), /BackHandler\.exitApp/, file);
  }
});
