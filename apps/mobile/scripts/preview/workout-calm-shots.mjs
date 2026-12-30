// 운동 made calmer: how much each screen offers at rest, and that everything which left it is still reached by name.
//   node scripts/preview/run.mjs --shots scripts/preview/workout-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';
import { largeText } from './record-preview.mjs';
import ui from './workout-ui-shots.mjs';

const base = ui.find(s => s.name === 'wui-360-home'), planned = ui.find(s => s.name === 'wui-360-program');
const plain = base.initScript, FIRST = '하이 인클라인 별빛 모아 올리기 (느린 버전)', PAIR = '은하수 접기';
const check = measure => ({ measure, noSettle: true });
const tap = label => ({ click: { label }, noSettle: true });
const wait = (ms = 450) => ({ wait: ms, noSettle: true });
const snap = snap => ({ snap });
const shots = [];
const SIZES = { 360: [360, 780], 320: [320, 690], '320L': [320, 690, true], 412: [412, 892], tablet: [1024, 768], land: [780, 360] };
const shot = (name, steps, sizes = ['360'], source = base) => { for (const size of sizes) {
  const [width, height, large] = SIZES[size];
  shots.push({ ...source, name: 'wcalm-' + name + '-' + size, viewport: { width, height }, initScript: plain + (large ? largeText : ''), steps });
} };
const all = Object.keys(SIZES);

const menu = page => page.getByRole('menu', { name: '운동 메뉴', exact: true });
const rows = async page => {
  const list = await menu(page).getByRole('menuitem').all();
  const view = page.viewportSize();
  for (const row of list) {
    const box = await row.boundingBox();
    assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= view.width, JSON.stringify(box));
  }
  return Promise.all(list.map(row => row.getAttribute('aria-label')));
};
/** The menu at rest, then each of its pages by the arrow at the end of a row. */
const holds = (root, pages) => check(async page => {
  assert.deepEqual(await rows(page), root);
  for (const [name, inside] of Object.entries(pages)) {
    await menu(page).getByLabel(name, { exact: true }).click();
    await page.waitForTimeout(400);
    assert.deepEqual(await rows(page), [name + ', 뒤로', ...inside]);
    await menu(page).getByLabel(name + ', 뒤로', { exact: true }).click();
    await page.waitForTimeout(400);
  }
  assert.deepEqual(await rows(page), root);
});
const RECORDS = '흐름 · 메모 · 팁', SETS = '세트 정리', GROUP = '묶음 운동';
const records = { [RECORDS]: ['4주 흐름', '지난 메모', '팁 추가'] }, sets = { [SETS]: ['세트 순서', '세트 삭제'] };
const start = [tap('상체 A 별빛 시작'), wait()];

shot('menu', [...start, snap('live'), tap(FIRST + ' 메뉴'), wait(), snap('root'),
  holds(['운동 바꾸기', '휴식 타이머, 120초', '모두 완료', RECORDS, SETS, '묶음 운동 만들기', '운동 삭제'], { ...records, ...sets }),
  tap(SETS), wait()], all);
shot('menu-pair', [...start, tap(PAIR + ' 펼치기'), wait(), tap(PAIR + ' 메뉴'), wait(), snap('root'),
  holds(['운동 바꾸기', '휴식 타이머, 90초', RECORDS, SETS, GROUP, '운동 삭제'],
    { ...records, ...sets, [GROUP]: ['묶음 운동에 추가', '묶음 운동 순서', '이 운동만 빼기'] }), tap(GROUP), wait()], ['360', '320L']);
shot('menu-program', [wait(), tap('운동 시작'), wait(), snap('live'), tap('성운 접기 메뉴'), wait(), snap('root'),
  holds(['운동 바꾸기', '휴식 타이머, 90초', '모두 완료', '흐름 · 메모', SETS, '묶음 운동 만들기', '운동 삭제'],
    { '흐름 · 메모': ['4주 흐름', '지난 메모'], ...sets })], ['360', '320L'], planned);

// The second press of a double tap finds other rows under it, and takes none of them.
shot('menu-double', [...start, tap(PAIR + ' 펼치기'), wait(), tap(PAIR + ' 메뉴'), wait(), check(async page => {
  for (const name of [SETS, GROUP]) {
    const box = await menu(page).getByLabel(name, { exact: true }).boundingBox();
    await page.mouse.dblclick(box.x + 60, box.y + box.height / 2);
    await page.waitForTimeout(450);
    assert.equal((await rows(page))[0], name + ', 뒤로');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    assert.equal((await rows(page))[0], '운동 바꾸기');
  }
  await page.keyboard.press('Escape');
  await menu(page).waitFor({ state: 'detached', timeout: 2000 });
})]);
// An open exercise has two keys of one size, a folded one only opens.
shot('card', [...start, check(async page => {
  const [add, recent] = await Promise.all([' 세트 추가', ' 최근 기록 펼치기'].map(name => page.getByLabel(FIRST + name, { exact: true }).boundingBox()));
  assert.ok(Math.abs(add.width - recent.width) < 1 && add.height === recent.height && add.y === recent.y, JSON.stringify([add, recent]));
  assert.equal(await page.getByLabel(PAIR + ' 메뉴', { exact: true }).count(), 0);
})], ['360', '320L', '412']);
export default shots;
