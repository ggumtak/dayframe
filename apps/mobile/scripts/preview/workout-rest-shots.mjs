// The rest in a running workout, and the question about finished sets that have no weight. Everything in it is invented.
import assert from 'node:assert/strict';
import { androidBack } from './back-exit-shots.mjs';
import { USER_ID } from './fixtures.mjs';
import { largeText, offline, record, releases, rpc } from './record-preview.mjs';
import program from './workout-program-shots.mjs';
import ui from './workout-ui-shots.mjs';

const split = ui[0].storage, planned = program.find(s => s.name === 'program-live').storage;
const first = '하이 인클라인 별빛 모아 올리기 (느린 버전)', lift = '성운 접기';
const prefix = 'local/workout-v1/' + USER_ID + '/';
const seed = rows => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows } });
const wait = (ms = 420) => ({ wait: ms, noSettle: true });
const tap = label => ({ click: { label }, noSettle: true });
const snap = snap => ({ snap });
const check = measure => ({ measure, noSettle: true });
const see = expectText => ({ expectText, noSettle: true });
const gone = rejectText => ({ rejectText, noSettle: true });
const live = page => page.evaluate(key => JSON.parse(localStorage[key]).pending.live, prefix + '.active');
const saved = page => page.evaluate(prefix => Object.entries(localStorage).filter(([key]) => /workout-v1-\d/.test(key) && key.startsWith(prefix))
  .flatMap(([, raw]) => { const row = JSON.parse(raw); return (row.pending ?? row.base).rows; }).filter(row => row.end > Date.now() - 600000), prefix);
const tabs = shown => check(async page => {
  await page.waitForTimeout(150);
  assert.equal(await page.getByRole('tab', { name: '집중', exact: true }).filter({ visible: true }).count() > 0, shown, '아래 탭');
});
const clock = page => page.locator('[aria-label^="휴식 "][aria-label*=":"]:visible').first();
/** What a rest shows, and what it does not. */
const calm = check(async page => {
  await clock(page).waitFor({ timeout: 3000 });
  assert.equal(await page.getByLabel(/^체감 강도 \d/).filter({ visible: true }).count(), 0, 'RPE');
  assert.equal(await page.getByText('오늘 컨디션', { exact: true }).filter({ visible: true }).count(), 0, '컨디션');
  assert.equal(await page.getByRole('tab', { name: '집중', exact: true }).filter({ visible: true }).count(), 0, '아래 탭');
  const text = await page.locator('body').innerText();
  assert.ok(!/[2-5]주차:/.test(text), '주차 글');
  const { width } = page.viewportSize();
  for (const name of [/휴식 5초 줄이기/, /휴식 5초 늘리기/, /^건너뛰기$/, /세트 완료하기|^마치기$/]) {
    const shown = page.getByLabel(name).filter({ visible: true });
    // 마치기 stands at the top too: the big one is the last.
    const box = await (name.test('마치기') ? shown.last() : shown.first()).boundingBox();
    assert.ok(box.width >= 48 && box.height >= 48 && box.x >= 0 && box.x + box.width <= width + 0.5, name + ' ' + JSON.stringify(box));
  }
});
const shots = [];
const shot = (name, steps, { width = 412, height = 892, large, storage = split, back } = {}) => shots.push({ name: 'rest-' + name, path: '/workout',
  viewport: { width, height }, deviceScaleFactor: 2, storage, initScript: offline + rpc + releases + (back ? androidBack : '') + (large ? largeText : ''), steps });
const start = [tap('상체 A 별빛 시작'), wait()];

for (const [name, size] of Object.entries({ 412: {}, 360: { width: 360, height: 780 }, 320: { width: 320, height: 640 },
  '360L': { width: 360, height: 780, large: true }, '320L': { width: 320, height: 690, large: true },
  tablet: { width: 834, height: 1112 }, wide: { width: 1180, height: 820 }, land: { width: 780, height: 360 } })) {
  shot('routine-' + name, [...start, tabs(false), snap('start'), record, wait(), calm, snap('rest'), tap('건너뛰기'), wait()], size);
  shot('program-' + name, [wait(), tap('운동 시작'), wait(), see('오늘 컨디션'), snap('start'), tap('워밍업 건너뛰기'), record, wait(), calm], { ...size, storage: planned });
}
shot('free', [tap('자유 운동 시작'), wait(), tap('운동 추가'), wait(), { fill: { label: '운동 이름', value: '종이비행기 접기' }, noSettle: true }, wait(),
  tap('추가'), wait(), tap('닫기'), wait(), { fill: { label: '종이비행기 접기 1세트 횟수', value: '12' }, noSettle: true }, tap('숫자판 닫기'), tabs(false), record, wait(), calm, snap('rest'),
  // A new exercise has no last time to go by, so an empty weight is asked about once.
  tap('마치기'), wait(700), see('무게를 비워 둔 세트는 맨몸인가요?')], { width: 360, height: 780 });

// Every text is one press from its name, and folds again with the next rest.
shot('texts', [...start, record, wait(), calm, check(async page => {
  const named = page.getByLabel(first + ' 루틴 메모 펼치기', { exact: true }).or(page.getByLabel(/메모.*펼치기$/)).filter({ visible: true }).first();
  await named.click();
  await page.getByText(/4주차/).filter({ visible: true }).first().waitFor({ timeout: 2000 });
}), wait(), snap('open'), record, wait(), calm], { width: 360, height: 780 });

// RPE: press the finished set, then the number, then 저장.
shot('rpe', [wait(), tap('운동 시작'), wait(), tap('워밍업 건너뛰기'), record, wait(), calm, check(async page => {
  const row = page.getByLabel(lift + ' 2세트 횟수', { exact: true }).first();
  const box = await row.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}), wait(), snap('detail'), check(async page => {
  await page.getByLabel('체감 강도 8', { exact: true }).last().click();
  await page.getByLabel('저장', { exact: true }).last().click();
}), wait(), see('@8'), calm,
  // 오늘 컨디션 waits in 운동 마치기.
  tap('마치기'), wait(700), snap('finish'), check(page => page.getByLabel('오늘 컨디션 기록', { exact: true }).last().click()), wait(700), snap('condition'),
  check(async page => {
    await page.getByLabel('수면 늘리기', { exact: true }).last().click();
    await page.getByLabel('저장', { exact: true }).last().click();
  }), wait(700), check(async page => {
    await page.getByLabel('오늘 컨디션 수정', { exact: true }).last().waitFor({ timeout: 3000 });
  })], { width: 360, height: 780, storage: planned });

// Out of the workout and back in: the arrow, Android's Back, and a fresh start.
const press = check(page => page.evaluate(() => window.previewBack.press()));
const tab = name => check(page => page.getByRole('tab', { name, exact: true }).last().click());
const still = check(async page => {
  assert.equal(await page.evaluate(() => window.previewBack.closed), 0);
  await clock(page).waitFor({ timeout: 3000 });
});
const reload = check(async page => {
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'load' });
  await page.getByLabel('마치기', { exact: true }).first().waitFor({ timeout: 8000 });
});
shot('leave', [tab('습관'), tab('운동'), wait(), tabs(true), ...start, tabs(false), record, wait(), tap('뒤로'), wait(), tabs(true), snap('away'),
  tab('운동'), wait(), tabs(false), still, press, wait(), tabs(true), check(page => assert.equal(new URL(page.url()).pathname, '/habits')),
  tab('기록'), wait(), tabs(true), tab('운동'), wait(), still, tabs(false), reload, wait(), still, tabs(false), press, wait(), tabs(true)],
  { width: 360, height: 780, back: true });
// The dot on 운동 tells the truth after a fresh start on another tab, and goes with the workout.
const dot = shown => check(async page => {
  await page.waitForTimeout(400);
  assert.equal(await page.getByTestId('workout-running').filter({ visible: true }).count(), shown ? 1 : 0, '진행 중 점');
});
const again = check(async page => {
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('tab', { name: '집중', exact: true }).first().waitFor({ timeout: 8000 });
});
for (const [name, storage, begin] of [['routine', split, start], ['program', planned, [wait(), tap('운동 시작'), wait()]]])
  shot('dot-' + name, [tab('습관'), dot(false), tab('운동'), wait(), ...begin, record, press, wait(), dot(true), again, wait(1200), dot(true), snap('fresh'),
    tab('운동'), wait(), still, tap('마치기'), wait(700), tap('이대로 저장'), wait(900), dot(false), tab('습관'), dot(false)], { width: 360, height: 780, back: true, storage });
// Nothing but a running workout takes the tabs away.
shot('tabs-stay', [tabs(true), tap('상체 A 별빛 수정'), wait(), tabs(true), tap('취소'), wait(), tabs(true), ...start, tabs(false),
  tap('마치기'), wait(700), tap('기록 없이 끝내기'), wait(700), check(page => page.getByLabel(/^기록 없이 끝내기$/).last().click()), wait(700), tabs(true)],
  { width: 360, height: 780 });

// The question. Last time all of these had a weight, except the third exercise.
const names = ['종이학 날리기', '물결 말기', '구름 당기기'];
const rows = (kg, n, done) => Array.from({ length: n }, () => [kg, '10', 5, done]);
const plan = { id: 'q', name: '짧은 저녁', start: 0, end: 0, blocks: names.map((name, i) => [[name, rows('', i ? 1 : 2, false)]]) };
const day = Date.now() - 3 * 86400000, month = new Date(day + 9 * 3600000).toISOString().slice(0, 7);
const doubt = { ...split, [prefix + 'dayframe-workout-v1']: seed([plan]), [prefix + 'dayframe-workout-v1-' + month]: seed([
  { id: 'before/routine/q', name: plan.name, start: day, end: day + 3600000, blocks: names.map((name, i) => [[name, rows(i === 2 ? '' : '20', i ? 1 : 2, true)]]) }]) };
const empty = async (page, name, set) => {
  await page.getByLabel(name + ' ' + set + '세트 무게 kg', { exact: true }).fill('');
  await page.getByLabel('숫자판 닫기', { exact: true }).click();
};
/** Finishes every set with the weight taken out. */
const blank = check(async page => {
  for (let i = 0; i < 4; i++) {
    const { blocks } = await live(page);
    const next = blocks.flat().flatMap(ex => ex.sets.map((s, k) => [ex, s, k])).find(([, s]) => !s.done);
    if (next[1].kg) await empty(page, next[0].name, next[2] + 1);
    await record.measure(page);
  }
  await page.waitForTimeout(200);
  const left = (await live(page)).blocks.flat().flatMap(ex => ex.sets);
  assert.ok(left.every(s => s.done && !s.kg), JSON.stringify(left));
});
const ask = '무게를 비워 둔 세트는 맨몸인가요?', yes = '다 맨몸 맞아요', fill = '무게 적을게요';
const open = [tap('짧은 저녁 시작'), wait(), blank, tap('마치기'), wait(700), see(ask)];
const only = check(async page => {
  assert.equal(await page.getByLabel('종이학 날리기, 2세트', { exact: true }).count(), 1);
  assert.equal(await page.getByLabel('물결 말기, 1세트', { exact: true }).count(), 1);
  assert.equal(await page.getByLabel(/^구름 당기기, 1세트$/).count(), 0);
});
const weights = expected => check(async page => {
  await page.waitForTimeout(500);
  const logs = await saved(page);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].blocks.flat().map(([, sets]) => sets.map(s => s[0])), expected);
});
const none = [['', ''], [''], ['']];
for (const [name, size] of Object.entries({ 360: { width: 360, height: 780 }, 320: { width: 320, height: 640 }, '320L': { width: 320, height: 690, large: true },
  tablet: { width: 834, height: 1112 }, land: { width: 780, height: 360 } }))
  shot('ask-' + name, [...open, only], { ...size, storage: doubt });
const small = { width: 360, height: 780, storage: doubt };
// Two fast presses on the answer take the question away and touch nothing behind it.
shot('ask-yes', [...open, check(async page => {
  const box = await page.getByLabel(yes, { exact: true }).boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
}), wait(700), gone(ask), check(page => page.getByLabel('기록만 저장', { exact: true }).waitFor({ timeout: 2000 })), snap('answered'),
  check(page => page.getByLabel('기록만 저장', { exact: true }).dblclick()), weights(none), tabs(true)], small);
// One press on 기록만 저장 is enough, however soon after the answer: the button is where it was, and nothing is saved twice.
const soon = twice => check(async page => {
  const button = name => page.getByLabel(name, { exact: true }).last(), middle = b => [b.x + b.width / 2, b.y + b.height / 2];
  const before = await button('이대로 저장').boundingBox(), answer = await button(yes).boundingBox();
  await page.mouse.click(...middle(answer));
  await button('기록만 저장').waitFor({ timeout: 2000 });
  const after = await button('기록만 저장').boundingBox();
  assert.ok(Math.abs(before.y - after.y) < 1 && Math.abs(before.height - after.height) < 1, JSON.stringify({ before, after }));
  assert.ok(answer.y + answer.height <= after.y, 'the answer stood on the button');
  await page.mouse.click(...middle(before), { clickCount: twice ? 2 : 1 });
});
for (const [name, size] of Object.entries({ 360: { width: 360, height: 780 }, 320: { width: 320, height: 640 }, '320L': { width: 320, height: 690, large: true },
  '360L': { width: 360, height: 780, large: true }, tablet: { width: 834, height: 1112 }, land: { width: 780, height: 360 } }))
  shot('ask-soon-' + name, [...open, soon(), weights(none), tabs(true)], { ...size, storage: doubt });
shot('ask-soon-twice', [...open, soon(true), weights(none), tabs(true)], small);
shot('ask-fill', [...open, tap(fill), wait(700), check(async page => {
  const kg = n => page.getByLabel('종이학 날리기 ' + n + '세트 무게 kg', { exact: true });
  await kg(1).fill('22.5');
  assert.deepEqual((await live(page)).blocks[0][0].sets.map(s => [s.kg, s.done]), [['22.5', true], ['', true]]);
}), snap('pad'), tap('마치기'), wait(700), see(ask), check(async page => assert.equal(await page.getByLabel('종이학 날리기, 1세트', { exact: true }).count(), 1)),
  tap('물결 말기, 1세트'), wait(700), check(page => page.getByLabel('물결 말기 1세트 무게 kg', { exact: true }).fill('7')), tap('마치기'), wait(700),
  tap('이대로 저장'), weights([['22.5', ''], ['7'], ['']])], small);
shot('ask-skip', [...open, tap('이대로 저장'), weights(none), tabs(true)], small);
shot('ask-routine', [...open, tap('루틴에도 반영'), weights(none), tabs(true)], small);
// The page is loaded anew over the sheet: no record is lost and the question is there again.
shot('ask-kill', [...open, reload, wait(), tap('마치기'), wait(700), see(ask), only, tap('이대로 저장'), weights(none)], small);
// The five seconds of rest run out behind the sheet.
shot('ask-rest-ends', [tap('짧은 저녁 시작'), wait(), check(page => empty(page, '종이학 날리기', 1)), record, wait(),
  tap('마치기'), wait(6500), see(ask), snap('over'), tap('돌아가서 채우기'), wait(700),
  check(async page => assert.match(await clock(page).getAttribute('aria-label'), /\+/)), snap('back'), tap('건너뛰기'), wait()], small);
export default shots;
