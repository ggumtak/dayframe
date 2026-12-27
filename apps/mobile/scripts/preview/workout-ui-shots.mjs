// Invented routines the size of a real split: long names, and notes that hold every week of a plan.
import assert from 'node:assert/strict';
import { exerciseLabel } from '../../../../packages/shared/workout.ts';
import { USER_ID } from './fixtures.mjs';
import { largeText, offline, record, releases, rpc } from './record-preview.mjs';
import program, { rate } from './workout-program-shots.mjs';

const prefix = 'local/workout-v1/' + USER_ID + '/dayframe-workout-v1';
const seed = rows => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows } });
const weeks = (sets, reps) => [1, 2, 3, 4].map(n => n + '주차: ' + sets + '세트 × ' + (reps - n + 1) + '회 @' + (6 + n / 2)).join('\n') +
  '\n5주차: 가볍게 2세트\n마지막 세트에서 두 박자 멈추기';
const sets = (n, kg, reps, rest = 120) => Array.from({ length: n }, () => [kg, reps, rest, false]);
const long = '하이 인클라인 별빛 모아 올리기 (느린 버전)', second = '바람개비 넓게 당기기', memoOf = '달무리 걷기';
const exercises = [
  [[exerciseLabel(long, weeks(4, 10)), sets(4, '', '10')]],
  [[exerciseLabel(second, weeks(4, 12) + '\n대체: 구름 당기기, 노을 당기기'), sets(4, '42.5', '12')]],
  [[exerciseLabel('유리구슬 밀기', weeks(3, 15)), sets(3, '', '')]],
  [['은하수 접기', sets(3, '20', '12', 90)], ['물결 말기', sets(3, '15', '15', 90)]],
  [[exerciseLabel(memoOf, weeks(4, 9)), sets(4, '', '9')]],
  [['종이배 띄우기', sets(4, '10', '15', 60)]],
  [['별자리 잇기', sets(4, '', '20', 60)]],
  [['모래시계 버티기', sets(4, '', '45', 60)]],
  [['꼬마전구 들기', sets(3, '7.5', '12', 60)]],
];
const routine = (id, name, blocks) => ({ id, name, start: 0, end: 0, blocks });
const plans = [
  routine('a', '상체 A 별빛', exercises), routine('b', '하체 A 노을', exercises.slice(2, 7)),
  routine('c', '상체 B 구름', exercises.slice(1, 6)), routine('d', '하체 B 바다', exercises.slice(4)),
  routine('e', '짧은 날', exercises.slice(7)),
];
const done = (id, day, plan, kg, note) => {
  const start = Date.UTC(2026, 4, day, 8);
  return { id: 'log' + id + '/routine/' + plan.id, name: plan.name, start, end: start + 4320000,
    blocks: plan.blocks.map((group, i) => group.map(([label, rows], j) => [
      exerciseLabel(label.split('\n')[0], undefined, i || j ? undefined : note),
      rows.map(([, reps, rest], k) => [String(kg + i * 2.5), String(Math.max(6, (+reps || 12) - k)), rest, !(i === 2 && k === 2)]),
    ])) };
};
const logs = [
  done('4', 28, plans[4], 5, ''), done('3', 26, plans[3], 30, '바닥이 덜 미끄러웠다.'),
  done('2', 23, plans[1], 40, ''), done('1', 21, plans[0], 32.5, '두 번째 세트부터 손목을 폈더니 편했다.'),
];
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  [prefix]: seed(plans), [prefix + '-2026-05']: seed(logs),
};
const tap = label => ({ click: { label }, noSettle: true });
const wait = (ms = 420) => ({ wait: ms, noSettle: true });
// Only a note too long for the card has something to unfold.
const unfold = { measure: async page => {
  const more = page.getByLabel('루틴 메모 펼치기', { exact: true }).first();
  if (await more.count()) await more.click();
}, noSettle: true };
const snap = snap => ({ snap });
const start = [tap('상체 A 별빛 시작'), wait()];
const shots = [];
for (const [width, height] of [[320, 690], [360, 780], [412, 892]]) for (const large of [false, true]) {
  const shot = (name, steps, data = storage) => shots.push({ name: ['wui', width + (large ? 'L' : ''), name].join('-'), path: '/workout',
    viewport: { width, height }, deviceScaleFactor: 2, storage: data, steps,
    initScript: offline + rpc + releases + (large ? largeText : '') });
  shot('home', [wait(), snap('top'), tap('하체 A 노을 메뉴'), wait(), snap('menu'), { scroll: 1600, noSettle: true }, wait()]);
  shot('live', [...start, snap('start'), record, wait(), snap('rest'),
    tap(long + ' 2세트 횟수'), wait(), snap('pad'), tap('숫자판 닫기'), tap('건너뛰기'), wait(), snap('second'),
    { scroll: 420, noSettle: true }, wait(), snap('below'), { scroll: 5000, noSettle: true }, wait()]);
  shot('more', [...start, tap(long + ' 메뉴'), wait(), snap('menu'), { click: { label: '메뉴 닫기', position: { x: 4, y: 4 } } }, unfold, wait(), snap('note'),
    tap(long + ' 접기'), wait(), snap('folded'), tap(second + ' 펼치기'), wait(), snap('next'),
    { scroll: -3000, noSettle: true }, tap('마치기'), wait(700)]);
  shot('routine', [tap('상체 A 별빛 수정'), wait(), snap('folded'), tap(second + ' 펼치기'), wait()]);
  shot('history', [tap('기록'), wait(), snap('list'), tap('상체 A 별빛 기록 열기'), wait(), snap('entry'), tap(long + ' 펼치기'), wait()]);
  const planned = program.find(s => s.name === 'program-live').storage;
  shot('program', [wait(), snap('home'), tap('운동 시작'), wait(), snap('start'), record, wait(), snap('rest'),
    ...rate('성운 접기 2세트', '8'), record, wait()], planned);
}

// The free workout, and one that is over.
shots.push({ ...shots[0], name: 'wui-free', viewport: { width: 360, height: 780 }, steps: [
  tap('자유 운동 시작'), wait(), snap('empty'), tap('운동 추가'), wait(), snap('add')] });

// Weeks that share a plan, and two free workouts told apart by their exercises.
const shared = '1·4주 4~7회@8 + 9~11회@8 / 2주 3×9~11회@7 / 3·5주 5회@9';
const free = (id, day, names) => ({ id: 'log' + id, name: '자유 운동', start: Date.UTC(2026, 4, day, 8), end: Date.UTC(2026, 4, day, 9),
  blocks: names.map(name => [[name, [['20', '10', 90, true], ['20', '9', 90, true]]]]) });
const grouped = { ...storage, [prefix]: seed([routine('a', '상체 A 별빛', [
  [[exerciseLabel(long, shared), sets(1, '20', '10')]],
  [[exerciseLabel(second, '1,2주차 4x8 / 3,4주차 4x6\n무릎이 아프면 4주차부터\n' + weeks(4, 12)), sets(3, '42.5', '12')]],
])]), [prefix + '-2026-05']: seed([done('1', 21, plans[0], 32.5, ''), free('8', 24, ['종이학 날리기', '물결 말기', '별자리 잇기', '달무리 걷기']), free('9', 25, ['구름 당기기'])]) };
for (const [width, large] of [[320, false], [320, true], [360, false], [412, false]]) shots.push({ ...shots[0],
  name: 'wui-weeks-' + width + (large ? 'L' : ''), viewport: { width, height: 780 }, storage: grouped,
  initScript: offline + rpc + releases + (large ? largeText : ''), steps: [
    tap('기록'), wait(), snap('free'), tap('운동'), wait(), ...start, { expectText: '1·4주', noSettle: true }, { expectText: '3·5주', noSettle: true },
    snap('shared'), record, wait(), { measure: page => page.getByLabel(long + ' 한 줄 메모', { exact: true }).waitFor({ timeout: 3000 }), noSettle: true },
    snap('folded'), { scroll: 200, noSettle: true }, unfold, wait()] });

// 완료 lands on a target well over the 48dp minimum, a second press takes it back, and nothing else is written.
const live = page => page.evaluate(key => JSON.parse(localStorage[key]).pending.live, 'local/workout-v1/' + USER_ID + '/.active');
for (const width of [320, 412]) shots.push({ ...shots[0], name: 'wui-check-' + width, viewport: { width, height: 780 }, steps: [
  ...start, { measure: async page => {
    const box = page.getByRole('checkbox', { name: long + ' 1세트 완료', exact: true });
    const { width: w, height: h } = await box.boundingBox();
    assert.ok(w >= 60 && h >= 48, '완료 ' + w + 'x' + h);
    const before = (await live(page)).blocks;
    await box.click();
    await page.waitForTimeout(200);
    const after = (await live(page)).blocks;
    assert.equal(after[0][0].sets[0].done, true);
    await box.click();
    await page.waitForTimeout(200);
    assert.deepEqual((await live(page)).blocks, before);
  }, noSettle: true }, wait()] });

// One press of the big key is one set, however fast it repeats, and 지난번 is one press to take back.
const key = page => page.locator('[aria-label*="세트 완료하기"]:visible');
const count = async page => (await live(page)).blocks.flat().flatMap(ex => ex.sets).filter(s => s.done).length;
for (const [width, least] of [[320, 230], [360, 270], [412, 320]]) shots.push({ ...shots[0], name: 'wui-key-' + width,
  viewport: { width, height: 780 }, steps: [...start, { measure: async page => {
    const box = await key(page).boundingBox();
    console.log('big key at ' + width + ': ' + Math.round(box.width) + 'x' + Math.round(box.height));
    assert.ok(box.width >= least && box.height >= 72, box.width + 'x' + box.height);
    await key(page).evaluate(node => { node.click(); setTimeout(() => node.click(), 120); });
    await page.waitForTimeout(500);
    assert.equal(await count(page), 1);
    await key(page).click();
    await page.waitForTimeout(250);
    assert.equal(await count(page), 2);
    const typed = page.getByLabel(long + ' 3세트 무게 kg', { exact: true });
    await typed.fill('77');
    await page.waitForTimeout(200);
    const before = (await live(page)).blocks;
    await page.locator('[aria-label^="' + long + ' 3세트 지난번"]').click();
    await page.waitForTimeout(300);
    assert.notDeepEqual((await live(page)).blocks, before);
    await page.getByLabel('되돌리기, 지난 기록 적용 취소', { exact: true }).click();
    await page.waitForTimeout(300);
    assert.deepEqual((await live(page)).blocks, before);
    assert.equal(await typed.inputValue(), '77');
  }, noSettle: true }, wait()] });
export default shots;
