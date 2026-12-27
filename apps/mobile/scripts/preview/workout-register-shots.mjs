// 운동 추가: name, sets and rest in one place, five in a row, and the default rest. Invented names. Light and --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/workout-register-shots.mjs --out scripts/preview/out/register/light [--dark]
import assert from 'node:assert/strict';

import { androidBack } from './back-exit-shots.mjs';
import { USER_ID } from './fixtures.mjs';
import { largeText, offline, record, releases, rpc } from './record-preview.mjs';

const prefix = 'local/workout-v1/' + USER_ID + '/';
const key = prefix + 'dayframe-workout-v1', drafts = 'dayframe-routine-drafts-v1', standard = 'dayframe-workout-rest';
const seed = rows => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows } });
const sets = (n, kg, reps, rest, done) => Array.from({ length: n }, () => [kg, reps, rest, done]);
const plan = { id: 'one', name: '새벽별 A', start: 0, end: 0,
  blocks: [[['별 접기', sets(3, '20', '10', 60, false)]], [['노을 감기', sets(3, '15', '12', 60, false)]]] };
// 달 굴리기 was done with four sets and two minutes.
const log = { id: 'log', name: '자유 운동', start: Date.UTC(2026, 4, 8, 6), end: Date.UTC(2026, 4, 8, 7), blocks: [[['달 굴리기', sets(4, '30', '8', 120, true)]]] };
const storage = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, [key]: seed([plan]), [key + '-2026-05']: seed([log]) };

const tap = label => ({ click: { label }, noSettle: true });
const wait = (ms = 450) => ({ wait: ms, noSettle: true });
const snap = snap => ({ snap });
const run = measure => ({ measure, noSettle: true });
const at = (page, label) => page.locator(`[aria-label="${label}"]:visible`).first();
const read = (page, name) => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null'), name);
const NAME = '운동 이름', REST = '새 운동 휴식 시간(초)', five = ['별 접기', '구름 말기', '꽃비 받기', '달 굴리기', '물결 말기'];
const shape = blocks => blocks.map(([[name, rows]]) => [name, rows.length, rows[0][2]]);

const shots = [];
const shot = (name, steps, { width = 360, height = 780, large = false, data = storage, init = '' } = {}) => shots.push({
  name: 'workout-register-' + name, path: '/workout', viewport: { width, height }, deviceScaleFactor: 2, storage: data, steps,
  initScript: offline + rpc + releases + (large ? largeText : '') + init,
});
/** Nothing sticks out sideways, and every control of the place is a full target. */
const fits = run(async page => {
  for (const label of ['세트 수 줄이기', '세트 수 늘리기', '새 운동 휴식 5초 줄이기', '새 운동 휴식 5초 늘리기', '추가', '닫기', NAME, REST]) {
    const box = await at(page, label).boundingBox(), { width } = page.viewportSize();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width + 0.5, label + ' is off the side');
    assert.ok(box.height >= 44 && box.width >= 44, label + ' ' + box.width + 'x' + box.height);
  }
});

const holds = (label, value) => run(async page => {
  await page.waitForFunction(([l, v]) => [...document.querySelectorAll('[aria-label="' + l + '"]')].some(e => e.value === v), [label, value], { timeout: 3000 });
});
const shows = label => run(page => at(page, label).waitFor({ timeout: 3000 }));
const hides = label => run(async page => assert.equal(await page.locator(`[aria-label="${label}"]:visible`).count(), 0, label));
/** The routine as it was saved, wherever the phone keeps it. */
const saved = (name, expected) => run(async page => {
  await page.waitForTimeout(400);
  const blocks = await page.evaluate(([k, wanted]) => {
    const find = value => {
      if (!value || typeof value !== 'object') return;
      if (value.name === wanted && Array.isArray(value.blocks)) return value.blocks;
      for (const child of Object.values(value)) { const hit = find(child); if (hit) return hit; }
    };
    const { base, pending } = JSON.parse(localStorage.getItem(k));
    return find(pending) ?? find(base);
  }, [key, name]);
  assert.deepEqual(shape(blocks), expected);
});
/** Typed without pressing the field first: it has to be focused already. */
const typed = (label, text) => run(async page => {
  await page.waitForFunction(l => document.activeElement?.getAttribute('aria-label') === l, label, { timeout: 3000 });
  await page.keyboard.type(text);
});
const presses = steps => steps.filter(step => step.click).length;

// A new routine of five: nine presses, all of them here.
const routineOfFive = [tap('새 루틴'), typed('루틴 이름', '저녁별'), tap('운동 추가'),
  ...five.flatMap((name, i) => [typed(NAME, name), ...(i === 4 ? [snap('fifth')] : []), tap('추가'), holds(NAME, '')]), snap('added'), tap('닫기'), wait(), snap('list'), tap('저장')];
assert.equal(presses(routineOfFive), 9);
const result = [['별 접기', 3, 60], ['구름 말기', 3, 90], ['꽃비 받기', 3, 90], ['달 굴리기', 4, 120], ['물결 말기', 3, 90]];
shot('five', [wait(), ...routineOfFive, saved('저녁별', result), wait()]);
// The same with the keyboard alone, and a default of 75 seconds set on the way.
shot('default', [wait(), tap('새 루틴'), typed('루틴 이름', '저녁별'), tap('운동 추가'), snap('open'), typed(NAME, '구름 말기'),
  tap(REST), wait(), snap('pad'), tap('7'), tap('5'), wait(), run(async page => {
    // Two fast presses: the second lands where 추가 has moved to, and adds nothing.
    const box = await at(page, '기본 휴식, 75초를 기본으로 저장').boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  }), wait(450), holds(NAME, '구름 말기'), hides('기본 휴식, 75초를 기본으로 저장'), snap('set'), tap('추가'),
  ...['꽃비 받기', '달 굴리기'].flatMap(name => [typed(NAME, name), { press: 'Enter', noSettle: true }, holds(NAME, '')]),
  tap('닫기'), tap('저장'), saved('저녁별', [['구름 말기', 3, 75], ['꽃비 받기', 3, 75], ['달 굴리기', 4, 120]]),
  saved('새벽별 A', [['별 접기', 3, 60], ['노을 감기', 3, 60]]), run(async page => {
    assert.equal(await page.evaluate(k => localStorage.getItem(k), standard), '75');
    await page.reload();
  }), wait(1500), tap('새벽별 A 수정'), tap('운동 추가'), holds(REST, '75')]);

// An existing routine: two presses that come together, a choice, and taking it back.
shot('edit', [wait(), tap('새벽별 A 수정'), wait(), snap('before'), tap('운동 추가'), typed(NAME, '구름 말기'), run(async page => {
  await at(page, '추가').evaluate(node => { node.click(); node.click(); });
  await page.waitForTimeout(500);
  await at(page, '달 굴리기').evaluate(node => { node.click(); node.click(); });
}), wait(), snap('choices'), tap('달 굴리기 추가 되돌리기'), shows('구름 말기 추가 되돌리기'), tap('닫기'), wait(), tap('저장'),
saved('새벽별 A', [['별 접기', 3, 60], ['노을 감기', 3, 60], ['구름 말기', 3, 90]])]);

// A double press where 되돌리기 used to appear: at the end of the first choice, and on 추가 with a rest of its own.
const twice = label => run(async page => {
  const box = await at(page, label).boundingBox();
  await page.mouse.dblclick(box.x + box.width - 30, box.y + box.height / 2);
  await page.waitForTimeout(500);
});
shot('twice', [wait(), tap('새벽별 A 수정'), wait(), tap('운동 추가'), wait(), twice('달 굴리기'), shows('달 굴리기 추가 되돌리기'), typed(NAME, '구름 말기'), ...Array(3).fill(tap('새 운동 휴식 5초 늘리기')),
  shows('기본 휴식, 105초를 기본으로 저장'), twice('추가'), shows('구름 말기 추가 되돌리기'), holds(REST, '90'), snap('kept'), tap('닫기'), wait(), tap('저장'),
  saved('새벽별 A', [['별 접기', 3, 60], ['노을 감기', 3, 60], ['달 굴리기', 4, 120], ['구름 말기', 3, 105]])]);

// Killed while the name is half typed.
shot('kill', [wait(), tap('새 루틴'), typed('루틴 이름', '저녁별'), tap('운동 추가'), typed(NAME, '구름'), tap('세트 수 늘리기'), tap('새 운동 휴식 5초 줄이기'), wait(1200),
  run(async page => { assert.equal((await read(page, drafts)).drafts.new.adding.name, '구름'); await page.reload(); }), wait(1500),
  tap('새 루틴'), holds(NAME, '구름'), holds(REST, '85'), shows('4세트'), snap('back'), tap('닫기'), wait(), tap('운동 추가 · 구름'), wait()]);

// A running workout keeps its rest and its set.
const running = page => read(page, prefix + '.active').then(value => value.pending.live);
let before;
shot('live', [wait(), tap('새벽별 A 시작'), wait(), record, wait(), snap('rest'), run(async page => { before = await running(page); }),
  run(async page => { await page.locator('[aria-label="운동 추가"]').first().scrollIntoViewIfNeeded(); }), tap('운동 추가'), wait(200), typed(NAME, '달 굴리기'), snap('open'),
  tap('추가'), typed(NAME, '구름 말기'), tap('추가'), wait(), snap('added'), tap('닫기'), wait(), run(async page => {
    const after = await running(page);
    assert.deepEqual(after.rest, before.rest);
    assert.deepEqual(after.undo, before.undo);
    assert.equal(after.selected, before.selected);
    assert.deepEqual(after.blocks.slice(0, 2), before.blocks);
    assert.deepEqual(after.blocks.slice(2).map(([e]) => [e.name, e.sets.length, e.sets[0].seconds]), [['달 굴리기', 4, 120], ['구름 말기', 3, 90]]);
  })]);

// The same during a rest, on every size a phone can leave for it. The rest is one row there, and nothing of the tabs is left.
const resting = [wait(), tap('새벽별 A 시작'), wait(), record, wait(), run(page => page.locator('[aria-label="운동 추가"]').first().scrollIntoViewIfNeeded()),
  tap('운동 추가'), wait(), typed(NAME, '구름 말기'), wait(200)];
const roomy = run(async page => {
  const { width: across, height: tall } = page.viewportSize();
  if (across === 360) {
    const add = await at(page, '추가').boundingBox();
    assert.ok(add.y + add.height <= tall, '추가 ' + JSON.stringify(add));
  }
  assert.equal(await page.getByRole('tab', { name: '집중', exact: true }).filter({ visible: true }).count(), 0, '아래 탭');
  const rest = await page.locator('[aria-label^="휴식 "][aria-label*=":"]:visible').first().boundingBox();
  const name = await at(page, NAME).boundingBox(), { height } = page.viewportSize();
  assert.ok(rest.height <= 40 && rest.y < name.y, 'rest ' + JSON.stringify(rest));
  assert.ok(name.y + name.height <= height, 'name ' + JSON.stringify(name));
});
for (const [name, size] of Object.entries({ 360: {}, '360-keyboard': { height: 440 }, '320-keyboard': { width: 320, height: 330 }, '320-large': { width: 320, height: 640, large: true },
  land: { width: 780, height: 360 }, 'land-keyboard': { width: 780, height: 190 }, tablet: { width: 834, height: 1112 } })) shot('rest-' + name, [...resting, fits, roomy, snap('typed'),
  { press: 'Enter', noSettle: true }, holds(NAME, ''), run(page => at(page, '구름 말기 추가 되돌리기').waitFor({ timeout: 3000 })), wait(), snap('added'), tap('닫기'), wait()], size);

// Finished with the weight left empty: a new exercise and one that had a weight last time are both asked about.
const empty = name => run(async page => {
  const kg = at(page, name + ' 1세트 무게 kg'), reps = at(page, name + ' 1세트 횟수');
  if (!await kg.count()) await at(page, name + ' 펼치기').click();
  await kg.fill('');
  await reps.fill('10');
  await at(page, '숫자판 닫기').click();
  await page.waitForTimeout(200);
  await at(page, name + ' 1세트 완료').click();
  await page.waitForTimeout(500);
});
shot('finish', [wait(), tap('자유 운동 시작'), wait(), tap('운동 추가'), ...['달 굴리기', '구름 말기'].flatMap(name => [typed(NAME, name), tap('추가'), holds(NAME, '')]),
  tap('닫기'), wait(), snap('first'), empty('달 굴리기'), snap('rest'), empty('구름 말기'), tap('마치기'), wait(700), { expectText: '무게를 비워 둔 세트는 맨몸인가요?', noSettle: true },
  shows('달 굴리기, 1세트'), shows('구름 말기, 1세트')]);

// Out in the middle of a name and back: Back closes the place first, then leaves, and the name waits on its key.
const back = run(page => page.evaluate(() => window.previewBack.press()));
const tab = name => run(page => page.getByRole('tab', { name, exact: true }).last().click());
shot('leave', [wait(), tab('습관'), tab('운동'), ...resting, back, wait(), shows('운동 추가 · 구름 말기'), run(async page => { before = await running(page); }), back, wait(), snap('away'),
  tab('운동'), wait(), run(async page => assert.deepEqual((await running(page)).rest, before.rest)), snap('again'), tap('운동 추가 · 구름 말기'), holds(NAME, '구름 말기'), tap('추가'), tap('닫기'), wait()], { init: androidBack });

// Sizes: a small phone, the height left by its keyboard, double text, and a tablet both ways.
const open = [wait(), tap('새벽별 A 수정'), tap('운동 추가'), wait(), typed(NAME, '달'), wait(), fits];
const added = [snap('typed'), run(page => at(page, '추가').scrollIntoViewIfNeeded()), tap('추가'), wait()];
for (const [name, size] of Object.entries({
  '320': { width: 320, height: 640 }, '320-keyboard': { width: 320, height: 360 }, '360-keyboard': { width: 360, height: 470 },
  '320-large': { width: 320, height: 640, large: true }, '360-large': { width: 360, height: 780, large: true }, '412': { width: 412, height: 892 },
  tablet: { width: 800, height: 1200 }, 'tablet-wide': { width: 1200, height: 800 },
})) shot(name, [...open, ...added], size);

export default shots;
