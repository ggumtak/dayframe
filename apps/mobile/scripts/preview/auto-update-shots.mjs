// A downloaded update that applies when the user comes back (src/features/update/AutoUpdate.tsx). The web build has no
// updates, so one is put in its place, and the restart is only counted.
//   node scripts/preview/run.mjs --shots scripts/preview/auto-update-shots.mjs --out scripts/preview/out/auto-update
import assert from 'node:assert/strict';

import { USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const waiting = `(() => {
  const RealDate = Date, state = window.previewUpdate = { id: 'new', link: null, away: 0, restarts: 0, refuse: false, moment: null };
  const now = () => RealDate.now() + state.away;
  window.Date = new Proxy(RealDate, {
    construct: (target, args) => args.length ? new target(...args) : new target(now()),
    get: (target, key) => key === 'now' ? now : target[key],
  });
  let define;
  const wrap = (factory, id, deps) => define(function (...args) {
    factory.apply(this, args);
    const module = args[4], made = module.exports;
    if (!made || typeof made !== 'object') return;
    // Android's name for what react-native-web calls the focused field.
    const field = made.default?.State;
    if (field?.currentlyFocusedField) field.currentlyFocusedInput ??= field.currentlyFocusedField;
    if (made.default?.getInitialURL) made.default.getInitialURL = async () => state.link;
    if (made.useUpdate && made.UpdateProvider) {
      module.exports = { ...made, useUpdate: () => ({ ...made.useUpdate(), otaPendingId: state.id }) };
    } else if (made.restartQuietly) module.exports = { ...made, restartQuietly: async () => {
      state.restarts += 1;
      if (state.refuse) throw new Error('refused');
    } };
    else if (made.tryUpdate) {
      module.exports = { ...made, tryUpdate: ports => made.tryUpdate({ ...ports, look: async () => state.moment = await ports.look() }) };
    }
  }, id, deps);
  Object.defineProperty(window, '__d', { configurable: true, get: () => define && wrap, set: value => { define = value; } });
})();`;

const show = (state) => (page) => page.evaluate((value) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
/** Away for so many minutes and back. `after` happens at once on the return. */
const away = (minutes, after) => ({ noSettle: true, measure: async (page) => {
  await page.waitForTimeout(500);
  await show('hidden')(page);
  await page.waitForTimeout(300);
  await page.evaluate((ms) => { window.previewUpdate.moment = null; window.previewUpdate.away += ms; }, minutes * 60_000);
  await show('visible')(page);
  await after?.(page);
  await page.waitForTimeout(1500);
} });
const OFF = ['awayMs', 'sinceReturnMs', 'updateId', 'runningId'];
/** How often it restarted, and what held it back. */
const expect = (restarts, ...held) => ({ noSettle: true, measure: async (page) => {
  const state = await page.evaluate(() => window.previewUpdate);
  const on = Object.entries(state.moment ?? {}).filter(([key, value]) => !OFF.includes(key) && value === !['onTab', 'inFront'].includes(key)).map(([key]) => key);
  assert.equal(state.restarts, restarts, 'restarts; held by ' + JSON.stringify(on));
  if (held.length) for (const key of held) assert.ok(on.includes(key), key + ' is not in ' + JSON.stringify(on));
  else assert.deepEqual(on, []);
} });
/** Whether the plain cover lies over the whole app. */
const cover = (up) => ({ noSettle: true, measure: async (page) => {
  assert.equal(await page.evaluate(() => {
    const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2), box = top.getBoundingClientRect();
    return !top.childNodes.length && box.width === innerWidth && box.height === innerHeight;
  }), up, 'covered');
} });
const blur = { measure: (page) => page.evaluate(() => document.activeElement.blur()) };
const click = (label) => ({ click: { label } });
const tab = (name) => ({ measure: (page) => page.getByRole('tab', { name, exact: true }).last().click() });
const wait = (ms) => ({ wait: ms, noSettle: true });
const account = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
const wishes = { ['local/bucket-v2/' + USER_ID]: JSON.stringify({ revision: 1, base: { wishes: [
  { id: 'sea', title: '겨울 바다에서 해돋이 보기', done: false }], deletedIds: [] }, blocked: [], imported: [] }) };
const plan = { id: 'one', name: '새벽별 A', start: 0, end: 0, blocks: [[['별 접기', [['20', '8', 60, false]]]]] };
const at = (name, path, steps, rest = {}) => ({ name: 'update-' + name, path, steps, initScript: rpc + releases + waiting,
  ...rest, storage: { ...account, ...rest.storage } });
/** Away long enough with `steps` done before: it must wait. */
const held = (name, path, steps, ...by) => at(name, path, [...steps, away(31), { snap: 'back' }, expect(0, ...by)]);

export default [
  at('once', '/', [away(31), expect(1), away(31), expect(1)]),
  // Here nothing restarts, so the cover has to go away by itself.
  at('cover', '/', [away(31), expect(1), { snap: 'covered' }, cover(true), wait(5000), cover(false), tab('습관'), tab('집중')]),
  at('refused', '/', [{ measure: (page) => page.evaluate(() => { window.previewUpdate.refuse = true; }) }, away(31), expect(1), cover(false), tab('습관'),
    away(31), expect(1), cover(false)]),
  at('tabs', '/', [tab('습관'), tab('집중'), away(31), expect(1)]),
  at('short', '/', [away(5), expect(0), away(5), expect(0), away(31), expect(1)]),
  at('touched', '/', [away(31, (page) => page.keyboard.press('ArrowDown')), expect(0, 'used'), away(31), expect(1)]),
  at('left-again', '/', [away(31, show('hidden')), expect(0)]),
  at('link', '/', [{ measure: (page) => page.evaluate(() => { window.previewUpdate.link = 'dayframe:///upcoming'; }) }, away(31), expect(0, 'openedByLink'),
    { measure: (page) => page.evaluate(() => { window.previewUpdate.link = 'dayframe:///'; }) }, away(31), expect(1)]),
  at('unsent', '/', [{ noSettle: true, measure: (page) => page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    window.dispatchEvent(new Event('offline'));
  }) }, { click: { label: '우유랑 계란 사기 완료' }, noSettle: true }, wait(8000), away(31), expect(0, 'unsent')]),
  held('settings', '/settings', [], 'onTab'),
  held('note', '/note', [], 'onTab'),
  held('drawer', '/', [click('메뉴 열기')], 'somethingOpen'),
  held('quick-add', '/', [click('할 일 빠른 추가')], 'somethingOpen'),
  held('palette', '/', [{ press: 'Control+k' }], 'somethingOpen'),
  held('selection', '/inbox', [{ drag: { text: '휴대폰 사진 백업', hold: 800, steps: 0, release: true } }], 'somethingOpen'),
  held('sheet', '/diary?section=thought', [{ measure: (page) => page.getByLabel(/더 보기|메뉴/).filter({ visible: true }).last().click() }], 'sheetOpen'),
  held('field', '/diary?section=mistake', [{ fill: { label: '실수 입력', value: '우산을 두고 나왔다' } }], 'fieldFocused'),
  at('kept-text', '/diary?section=mistake', [{ fill: { label: '실수 입력', value: '우산을 두고 나왔다' } },
    blur, away(31), expect(1)]),
  held('skin-draft', '/', [tab('습관'), { click: { text: '피부' } }, click('직접 작성'), wait(500),
    { fill: { label: '전체 제목', value: '겨울 루틴' } }, tab('집중')], 'somethingOpen'),
  at('wish-draft', '/diary?section=bucket', [{ fill: { label: '버킷리스트 입력', value: '별똥별 세기' } }, click('겨울 바다에서 해돋이 보기 제목 수정'), wait(300),
    click('수정 취소'), blur, away(31), { snap: 'back' }, expect(0, 'somethingOpen')], { storage: wishes }),
  held('focus', '/focus', [{ measure: (page) => page.getByRole('button', { name: /시작/ }).filter({ visible: true }).last().click() }, wait(500)], 'focusRunning'),
  at('workout', '/', [tab('운동'), click('새벽별 A 시작'), wait(500), tab('습관'), away(31), expect(0, 'workout')],
    { storage: { ['local/workout-v1/' + USER_ID + '/dayframe-workout-v1']: JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows: [plan] } }) } }),
  held('routine-editor', '/', [tab('운동'), click('새 루틴'), wait(500), tab('습관')], 'somethingOpen'),
];
