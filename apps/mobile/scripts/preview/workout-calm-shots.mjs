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

// The tab itself. Nothing on it is under a ⋯, and each named row says how it stands.
const names = page => page.locator('[role="button"]:visible, [role="tab"]:visible, [role="radio"]:visible').evaluateAll(list => list.map(node => node.getAttribute('aria-label')));
const offers = (...labels) => check(async page => {
  const all = await names(page);
  for (const label of labels) assert.equal(all.filter(name => name === label).length, 1, label + ' in ' + all.join(' | '));
  assert.ok(!all.some(name => name?.endsWith(' 메뉴')), all.join(' | '));
});
const see = text => check(page => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 3000 }));
const bottom = { scroll: 3000, noSettle: true };
const closeSheet = { press: 'Escape', noSettle: true };
const last = label => check(page => page.getByLabel(label, { exact: true }).filter({ visible: true }).last().click({ timeout: 3000 }));
const NAMED = ['자유 운동 시작', '새 루틴', '루틴 순서 바꾸기', '루틴 · 프로그램 바꾸기', '1회 최고 무게 기록'];
shot('tab', [wait(), snap('top'), offers('상체 A 별빛 수정', '상체 A 별빛 시작', '하체 A 노을 수정', '하체 A 노을 시작', ...NAMED), bottom, wait()], all);
shot('tab-ways', [wait(), tap('루틴 순서 바꾸기'), wait(), see('루틴 순서'), tap('순서 바꾸기 완료'), wait(),
  tap('1회 최고 무게 기록'), wait(), see('1회 최고 무게 기록'), closeSheet, wait(), tap('루틴 · 프로그램 바꾸기'), wait(), see('루틴으로 운동하기')]);
shot('tab-program', [wait(), snap('top'), offers('운동 시작', '전체 루틴', '자유 운동 시작', '루틴 · 프로그램 바꾸기', '1회 최고 무게 기록'), tap('전체 루틴'), wait(),
  offers('전체 루틴', '새 루틴', '루틴 · 프로그램 바꾸기'), check(async page => assert.ok((await page.getByLabel('운동 시작', { exact: true }).boundingBox()).y > 0))], all, planned);
shot('tab-empty', [wait(), offers('새 루틴', '자유 운동 시작', '루틴 · 프로그램 바꾸기', '1회 최고 무게 기록')], ['360', '320L'],
  { ...base, storage: Object.fromEntries(Object.entries(base.storage).filter(([key]) => !key.startsWith('local/'))) });

// 복제 and 삭제 stand at the end of the routine they are about. 삭제 asks, and can still be taken back.
const text = async page => (await page.locator('body').innerText());
shot('routine', [wait(), tap('하체 A 노을 수정'), wait(), bottom, wait(), snap('end'), check(async page => {
  const [copy, remove] = await Promise.all(['루틴 복제', '루틴 삭제'].map(name => page.getByLabel(name, { exact: true }).boundingBox()));
  assert.ok(Math.abs(copy.width - remove.width) < 1 && copy.height === remove.height && copy.y === remove.y, JSON.stringify([copy, remove]));
}), tap('루틴 삭제'), wait(), see('하체 A 노을 루틴을 삭제할까요?')], ['360', '320L', '412']);
shot('routine-delete', [wait(), tap('하체 A 노을 수정'), wait(), tap('루틴 삭제'), wait(), last('취소'), wait(), see('루틴'), tap('루틴 삭제'), wait(), last('삭제'), wait(700),
  snap('gone'), check(async page => assert.equal(await page.getByLabel('하체 A 노을 수정', { exact: true }).count(), 0)), last('실행 취소'), wait(),
  offers('하체 A 노을 수정')]);
// With changes pending it is the saved routine that is copied, and the changes wait where they were.
shot('routine-copy', [wait(), tap('하체 A 노을 수정'), wait(), { fill: { label: '루틴 이름', value: '하체 A 새벽' }, noSettle: true }, bottom, wait(), snap('end'),
  tap('저장된 루틴 복제'), wait(700), snap('done'), offers('하체 A 노을 수정', '하체 A 노을 복사본 수정'), tap('하체 A 노을 수정'), wait(),
  check(async page => assert.equal(await page.getByLabel('루틴 이름', { exact: true }).inputValue(), '하체 A 새벽'))], ['360', '320L']);
// A draft that waits while a workout changes its routine: the question says that it is the changed one that goes.
shot('routine-newer', [wait(), tap('하체 A 노을 수정'), wait(), { fill: { label: '루틴 이름', value: '하체 A 새벽' }, noSettle: true }, wait(), tap('취소'), wait(),
  tap('하체 A 노을 시작'), wait(700), check(page => page.getByLabel(/^1세트 완료하기/).first().click()), wait(), tap('유리구슬 밀기 세트 추가'), wait(),
  check(page => page.getByLabel('마치기', { exact: true }).first().click()), wait(550), tap('루틴에도 반영'), wait(900), tap('하체 A 노을 수정'), wait(), bottom, wait(), tap('루틴 삭제'), wait(),
  see('저장된 내용이 삭제돼요. 수정을 시작한 뒤 바뀌어 지금 화면과 달라요.')], ['360', '320L']);
shot('record', [wait(), tap('기록'), wait(), snap('list'), tap('상체 A 별빛 기록 열기'), wait(), bottom, wait(), snap('end'),
  check(async page => assert.equal(await page.getByLabel('루틴 복제', { exact: true }).count(), 0)),
  tap('기록 삭제'), wait(), snap('ask'),
  check(async page => assert.match(await text(page), /(어제|그제|일 \(.\)) (오전|오후) \d+:\d\d 상체 A 별빛 기록을 삭제할까요\?/)), last('삭제'), wait(700), check(async page => assert.ok((await text(page)).includes('운동 기록을 삭제했어요.'))),
  last('실행 취소'), wait(), offers('상체 A 별빛 기록 열기')], ['360', '320L']);
export default shots;
