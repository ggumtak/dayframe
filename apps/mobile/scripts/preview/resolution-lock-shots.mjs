// 설정 > 잠금화면 다짐, with a stand-in for the native module: every state of the screen, and what it tells Android.
//   node scripts/preview/run.mjs --shots scripts/preview/resolution-lock-shots.mjs --out scripts/preview/out/resolution-lock/light [--dark]
import assert from 'node:assert/strict';

import { USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const createdAt = '2026-12-10T02:00:00.000Z';
const TEXT = '오늘 할 일은 오늘. 나머지는 내일로.';
const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-insights-v1': JSON.stringify([{ id: 'r1', kind: 'resolve', text: TEXT, createdAt }]),
};
const chosen = { ['account-sync/local/' + USER_ID + '/dayframe-active-resolution-v1']: JSON.stringify({ id: 'r1', at: createdAt }) };

const native = (state, shared = []) => `(() => {
  const state = ${JSON.stringify({ supported: true, on: false, photo: false, hasPhoto: false, ours: false, replaced: false, ...state })};
  const shared = ${JSON.stringify(shared)}, calls = window.nativeCalls = [];
  const said = (name, change) => async (...args) => { calls.push([name, ...args]); return change?.(...args); };
  const picture = (text, photo) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="540" height="1170"><rect width="540" height="1170" fill="'
    + (photo ? '#54606b' : '#d2ccc4') + '"/><text x="270" y="585" text-anchor="middle" font-size="30" fill="' + (photo ? '#faf6ee' : '#2b2a28') + '">' + (text ?? '') + '</text></svg>');
  window.ExpoDomWebView = { expoModulesProxy: { DayframeResolution: {
    lockScreen: () => ({ ...state }), show: said('show'),
    turnOn: said('turnOn', () => { Object.assign(state, { on: true, ours: true, replaced: false }); return true; }),
    turnOff: said('turnOff', () => { state.on = false; }), pickPhoto: said('pickPhoto', () => { state.hasPhoto = true; return true; }),
    usePhoto: said('usePhoto', (on) => { state.photo = on; }), preview: async (text, photo) => picture(text, photo),
    clearPicture: said('clearPicture', () => { state.ours = false; return true; }), forget: said('forget', () => true), openWallpapers: said('openWallpapers'),
    setTurns: said('setTurns'), dropShared: said('dropShared'),
    waitingShared: async () => shared.map((text, i) => ({ id: 'id' + i, text })), addListener: () => ({ remove() {} }),
  } } };
})();`;
const button = (page, label) => page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).last();
const calls = (page) => page.evaluate(() => window.nativeCalls);

const cases = [
  { name: 'off', state: {}, measure: async (page) => {
    assert.ok((await calls(page)).some(([name, text]) => name === 'show' && text === TEXT), 'the app names the text at its start');
  } },
  { name: 'on', state: {}, measure: async (page) => {
    const before = (await calls(page)).length;
    await button(page, '잠금화면에 적용하기').click();
    await button(page, '그만 쓰기').waitFor({ timeout: 4000 });
    assert.deepEqual((await calls(page)).slice(before), [['show', TEXT, 0, 21], ['usePhoto', false], ['turnOn']]);
  } },
  { name: 'photo', state: { on: true, ours: true }, measure: async (page) => {
    await page.getByText('내 사진', { exact: true }).filter({ visible: true }).last().click();
    await button(page, '사진 바꾸기').waitFor({ timeout: 4000 });
    assert.deepEqual((await calls(page)).slice(-2), [['pickPhoto'], ['usePhoto', true]]);
  } },
  { name: 'stopped', state: { on: true, ours: true }, measure: async (page) => {
    await button(page, '그만 쓰기').click();
    await page.getByText('홈 화면 배경으로 맞추기').filter({ visible: true }).last().scrollIntoViewIfNeeded();
  } },
  { name: 'replaced', state: { on: true, replaced: true } },
  { name: 'none', state: {}, bare: true },
  { name: 'none-on', state: { on: true, ours: true }, bare: true, measure: async (page) => {
    await button(page, '그만 쓰기').click();
    await button(page, '그만 쓰기').waitFor({ state: 'detached', timeout: 4000 });
    assert.deepEqual((await calls(page)).at(-1), ['turnOff']);
  } },
  { name: 'unsupported', state: { supported: false } },
  { name: 'unsupported-on', state: { supported: false, on: true, replaced: true }, measure: (page) => button(page, '그만 쓰기').waitFor({ timeout: 4000 }) },
];
const base = (width) => ({ viewport: { width, height: 780 } });
export default [
  ...[360, 320].flatMap((width) => cases.map(({ name, state, bare, measure }) => ({
    ...base(width), name: `resolution-lock-${name}-${width}`, path: '/resolution/lock-screen', storage: bare ? storage : { ...storage, ...chosen },
    initScript: rpc + releases + native(state) + (width === 320 ? largeText : ''), steps: [{ wait: 800 }, ...(measure ? [{ measure }, { wait: 300 }] : [])],
  }))),
  { ...base(360), name: 'resolution-shared', path: '/', storage: { ...storage, ...chosen }, initScript: rpc + releases + native({}, ['첫 문장', '둘째 & 문장']),
    steps: [{ wait: 1200 }, { measure: async (page) => {
      await page.waitForURL(/\/resolution\/capture/, { timeout: 4000 });
      assert.ok(!decodeURIComponent(page.url()).includes('문장'), 'the address holds none of the text');
      const box = page.getByLabel('마음에 남은 말', { exact: true }).filter({ visible: true }).last();
      await box.waitFor({ timeout: 4000 });
      await page.waitForTimeout(600);
      assert.equal(await box.inputValue(), '첫 문장\n\n둘째 & 문장');
    } }] },
];
