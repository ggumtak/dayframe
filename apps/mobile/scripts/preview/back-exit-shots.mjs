// Android Back on the web build: a tab with nothing open asks before closing, and whatever is open goes first.
//   node scripts/preview/run.mjs --shots scripts/preview/back-exit-shots.mjs --out scripts/preview/out/back/light [--dark]
import { BACK_EXIT_MESSAGE } from '../../src/lib/backExit.ts';
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { choose, notebook, notebooks, writingDay } from './notebooks.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

// The web build has no Back. This gives it React Native's BackHandler (newest listener first, then the app closes) and
// the navigator's own native listener, and installs the question where Android does: before anything renders.
export const androidBack = `(() => {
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
    if (made.installBackExit) made.installBackExit(back, { addEventListener: (_name, change) => { back.state = change; } },
      { addEventListener() {}, isScreenReaderEnabled: () => Promise.resolve(!!window.previewReader) });
    if (made.useBackButton) module.exports = { ...made, useBackButton: ref => React.useEffect(() => back.addEventListener('', () => {
      if (!ref.current?.canGoBack()) return false;
      ref.current.dispatchSync({ type: 'GO_BACK' });
      return true;
    }).remove, [ref]) };
  }, id, deps);
  Object.defineProperty(window, '__d', { configurable: true, get: () => define && wrap, set: value => { define = value; } });
})();`;

const MESSAGE = BACK_EXIT_MESSAGE.replace(/\.$/, '');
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
  // Past the first 400 ms, in which a second Back does not count yet.
  await page.waitForTimeout(450);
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
const click = (label) => ({ click: { label } });
const holds = (label, value) => ({ noSettle: true, measure: async (page) => {
  const box = page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
  assert.equal(await box.evaluate((el) => el.matches('input, textarea') ? el.value : el.innerText.trim()), value);
} });
/** The app leaves the screen and Android ends it: a fresh start with what is on the phone. */
const killed = { measure: async (page) => {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('tab', { name: '기록', exact: true }).last().waitFor();
} };
const account = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
const routine = (id, name) => ({ id, name, start: 0, end: 0, blocks: [[['별 접기', [['20', '8', 60, false]]]]] });
const routines = { storage: { ...account, ['local/workout-v1/' + USER_ID + '/dayframe-workout-v1']:
  JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows: [routine('one', '새벽별 A'), routine('two', '저녁별 A')] } }) },
  initScript: rpc + releases + androidBack };
const now = Temporal.Now.plainDateISO(TIME_ZONE);
const saturday = now.subtract({ days: now.dayOfWeek % 7 + 1 }), date = saturday.subtract({ days: 2 }).toString();
const review = { storage: { ...account, 'dayframe-mistake-notes-v1': JSON.stringify({ reviews: {}, entries: [{
  id: 'late', date, rawText: '장바구니를 두고 나왔다.', weekSaturday: saturday.toString(), createdAt: date + 'T10:00:00Z', updatedAt: date + 'T10:00:00Z',
  aiStatus: 'pending', aiSummary: null, aiCategory: null, aiOrder: null, aiRepeated: false, aiRepeatNote: null, aiOrganizedAt: null,
  fixPlan: '', reviewed: false }] }) } };
const mistakes = '/diary?section=mistake', insight = '/diary?section=insight';
const wish = { id: 'walk', title: '저녁별 보며 걷기', done: false };
const bucket = { storage: { ...account, ['local/bucket-v2/' + USER_ID]: JSON.stringify({
  revision: 1, base: { wishes: [wish], deletedIds: [] }, blocked: [], imported: [],
}) }, initScript: rpc + releases + androidBack };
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
  at('back-quick', '/', [press, press, expect(MESSAGE, 0), press, expect('', 1)]),
  at('back-reader', '/', [...asks('/'), wait(3500), expect(MESSAGE, 0), press, expect('', 1)], { initScript: 'window.previewReader = true;' + androidBack }),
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
  first('workout-order', '/workout', [click('루틴 순서 바꾸기')], routines),
  at('back-workout-arrow', '/', [tab('습관'), tab('운동'), click('새벽별 A 시작'), { snap: 'open' }, click('뒤로'), expect('', 0, '/habits')], routines),
  first('mistake-memo', mistakes, [click('이번 주 메모'), { fill: { label: '이번 주 메모', value: '가방은 전날 밤에 싸기' } }]),
  at('back-memo-saved', mistakes, [click('이번 주 메모'), { fill: { label: '이번 주 메모', value: '가방은 전날 밤에 싸기' }, noSettle: true },
    press, expect('', 0), holds('이번 주 메모', '가방은 전날 밤에 싸기'), killed, holds('이번 주 메모', '가방은 전날 밤에 싸기')]),
  first('mistake-box', mistakes, [{ click: { text: /남은 \d+개 보기/ } }, click('실수 추가')], review),
  at('back-draft-mistake', mistakes, [{ fill: { label: '실수 입력', value: '우산을 두고 나왔다' } }, killed, holds('실수 입력', '우산을 두고 나왔다'),
    click('저장'), holds('실수 입력', ''), killed, holds('실수 입력', '')], { now: writingDay }),
  at('back-draft-insight', insight, [{ measure: (page) => page.getByText('다짐', { exact: true }).first().click() },
    { fill: { label: '다짐 입력', value: '하루에 한 번은 걷기' } }, ...asks('/diary'), choose('bucket'), choose('insight'),
    holds('다짐 입력', '하루에 한 번은 걷기'), killed, { snap: 'again' }, holds('다짐 입력', '하루에 한 번은 걷기')]),
  ...Object.keys(notebooks).map(id => at('back-ask-' + id, '/diary?section=' + id,
    [notebook(id), ...asks('/diary'), { ...notebook(id), noSettle: true }, press, expect('', 1)])),
  first('bucket', '/diary?section=bucket', [click(wish.title + ' 수정'), holds('버킷리스트 수정', wish.title)], bucket),
  first('insight-selection', insight, [click('더 보기'), click('여러 개 선택'), { expectText: '모두 선택' }], {
    storage: { ...account, 'dayframe-insights-v1': JSON.stringify([
      { id: 'one', kind: 'insight', text: '걸으면 생각이 정리된다.', createdAt: '2026-11-02T00:00:00.000Z' },
    ]) },
  }),
  at('back-records-result', '/records-search?q=' + encodeURIComponent('저녁별'), [
    click(wish.title), notebook('bucket'), press, expect('', 0, '/records-search'),
    holds('검색어', '저녁별'), { measure: page => page.getByLabel(wish.title, { exact: true }).waitFor({ timeout: 3000 }) },
  ], bucket),
  at('back-first-pushed', '/', [tab('습관'), tab('성장'), gear, expect('', 0, '/settings'),
    press, expect('', 0, '/growth'), ...asks('/growth')]),
  at('back-cold-link', '/settings', asks('/settings')),
];
