// Android Back on the web build: a tab with nothing open asks before closing, and whatever is open goes first.
//   node scripts/preview/run.mjs --shots scripts/preview/back-exit-shots.mjs --out scripts/preview/out/back/light [--dark]
import assert from 'node:assert/strict';

import { largeText } from './record-preview.mjs';

// The web build has no Back. This gives it React Native's BackHandler (newest listener first, then the app closes) and
// the navigator's own native listener, and installs the question where Android does: before anything renders.
const androidBack = `(() => {
  const listeners = [];
  let React;
  const back = {
    closed: 0,
    exitApp() { back.closed += 1; },
    addEventListener(_name, listener) {
      listeners.push(listener);
      return { remove() { const at = listeners.indexOf(listener); if (at >= 0) listeners.splice(at, 1); } };
    },
    press() {
      for (let i = listeners.length - 1; i >= 0; i--) if (listeners[i]()) return;
      back.exitApp();
    },
    state() {},
  };
  window.previewBack = back;
  let define;
  const wrap = (factory, id, deps) => define(function (...args) {
    factory.apply(this, args);
    const module = args[4], made = module.exports;
    if (!made || typeof made !== 'object') return;
    if (made.useEffect && made.createElement) React = made;
    if (made.default?.exitApp && made.default.addEventListener) Object.assign(made.default, { addEventListener: back.addEventListener, exitApp: back.exitApp });
    if (made.installBackExit) made.installBackExit(back, { addEventListener: (_name, change) => { back.state = change; } });
    if (made.useBackButton) module.exports = { ...made, useBackButton: ref => React.useEffect(() => back.addEventListener('', () => {
      if (!ref.current?.canGoBack()) return false;
      ref.current.dispatchSync({ type: 'GO_BACK' });
      return true;
    }).remove, [ref]) };
  }, id, deps);
  Object.defineProperty(window, '__d', { configurable: true, get: () => define && wrap, set: value => { define = value; } });
})();`;

const MESSAGE = '한 번 더 뒤로 가면 앱이 종료돼요';
const TASK = '우유랑 계란 사기';
const spark = { 'dayframe-personal-prefs-v1': JSON.stringify({ completionEffect: 'spark' }) };
const wait = (ms) => ({ wait: ms, noSettle: true });
const press = { measure: (page) => page.evaluate(() => window.previewBack.press()), noSettle: true };
const tab = (name) => ({ measure: (page) => page.getByRole('tab', { name, exact: true }).last().click() });
// The tabs left behind stay mounted under the current one.
const gear = { measure: (page) => page.locator('[aria-label="설정"]').filter({ visible: true }).last().click() };
const alert = (page) => page.locator('[role="alert"]').filter({ visible: true });
/** What the screen says now, how often the app closed, and optionally which path is open. */
const expect = (message, closed, path) => ({ noSettle: true, measure: async (page) => {
  await page.waitForTimeout(300);
  const said = (await alert(page).allInnerTexts()).join(' ');
  if (message) assert.ok(said.includes(message), `said ${JSON.stringify(said)}`);
  else assert.equal(said, '');
  assert.equal(await page.evaluate(() => window.previewBack.closed), closed, 'times closed');
  if (path) assert.equal(new URL(page.url()).pathname, path);
} });
const asks = (path) => [press, expect(MESSAGE, 0, path)];
const at = (name, path, steps, rest = {}) => ({ name, path, steps, initScript: androidBack, ...rest });
/** Back once closes only what `open` opened; the next one asks and the one after closes the app. */
const first = (name, start, open, rest, path = start.split('?')[0]) => at('back-first-' + name, start, [...open, { snap: 'open' }, press, expect('', 0, path), { wait: 400 },
  ...asks(path), press, expect('', 1)], rest);
const touch = (x, y, type) => ({ noSettle: true, measure: async (page) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [] });
} });
const wide = (width) => ({ viewport: { width, height: 760 } });

export default [
  at('back-ask', '/', [tab('습관'), tab('집중'), tab('습관'), ...asks('/habits')]),
  at('back-ask-today', '/', asks('/')),
  at('back-ask-320', '/', asks('/'), wide(320)),
  at('back-ask-360', '/inbox', asks('/inbox'), wide(360)),
  at('back-ask-large', '/', asks('/'), { ...wide(360), initScript: androidBack + largeText }),
  at('back-ask-large-320', '/', asks('/'), { ...wide(320), initScript: androidBack + largeText }),
  at('back-undo', '/', [{ click: { label: TASK + ' 완료' }, noSettle: true }, wait(300), { snap: 'before' }, ...asks('/'), { snap: 'asks' },
    wait(2500), expect('실행 취소', 0)], { storage: spark, ...wide(360) }),
  at('back-again', '/', [...asks('/'), wait(2600), expect('', 0), ...asks('/'), press, expect('', 1)]),
  at('back-other-tab', '/', [...asks('/'), tab('습관'), expect('', 0, '/habits'), ...asks('/habits')]),
  at('back-background', '/', [...asks('/'), { noSettle: true, measure: (page) => page.evaluate(() => window.previewBack.state('background')) },
    expect('', 0), ...asks('/')]),
  at('back-touch', '/', [...asks('/'), touch(200, 60, 'touchEnd'), expect('', 0), ...asks('/')]),
  at('back-gesture', '/', [...asks('/'), touch(4, 400, 'touchCancel'), expect(MESSAGE, 0), press, expect('', 1)]),
  first('drawer', '/', [{ click: { label: '메뉴 열기' } }]),
  first('quick-add', '/', [{ click: { label: '할 일 빠른 추가' } }]),
  first('palette', '/', [{ press: 'Control+k' }]),
  first('selection', '/inbox', [{ drag: { text: '휴대폰 사진 백업', hold: 800, steps: 0, release: true } }]),
  first('workout', '/workout', [{ click: { label: '새 루틴' } }]),
  first('bucket', '/diary?section=bucket', []),
  at('back-first-pushed', '/', [tab('습관'), tab('성장'), gear, expect('', 0, '/settings'),
    press, expect('', 0, '/growth'), ...asks('/growth')]),
  at('back-cold-link', '/settings', asks('/settings')),
];
