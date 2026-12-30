// Invented cards and text only. Drive the real editor, local save and resume.
import assert from 'node:assert/strict';
import { exerciseLabel } from '../../../../packages/shared/workout.ts';
import { setTip } from '../../../../packages/shared/workoutWriting.ts';
import { USER_ID } from './fixtures.mjs';
import { largeText, offline, record, releases, rpc } from './record-preview.mjs';

const first = '은별 접기', choice = '달빛 굴리기', partner = '바람 묶기';
const prefix = 'local/workout-v1/' + USER_ID + '/dayframe-workout-v1';
const seed = payload => JSON.stringify({ version: 1, revision: 1, base: payload });
const label = exerciseLabel(first, '모서리를 맞춰요.\n대체: ' + choice + ', 보랏빛 모으기');
const plan = { id: 'sky', name: '새벽빛', start: 0, end: 0, blocks: [
  [[label, [['18', '8', 90, false], ['18', '8', 90, false], ['16', '10', 90, false]]],
    [partner, [['', '6', 120, false], ['', '6', 120, false]]]],
  [['구름 엮기', [['10', '8', 60, false], ['10', '8', 60, false]]]],
] };
const past = (day, other, line, sets) => {
  const start = Date.UTC(2026, 4, day, 8);
  return { id: 'log' + day + '/routine/' + (other ? 'dusk' : 'sky'), start, end: start + 2700000,
    name: other ? '저녁빛' : plan.name, blocks: [[[exerciseLabel(first, undefined, line), sets]],
      [[choice, [['12.5', '9', 60, true], ['11', '8', 60, true]]]]] };
};
const pastLogs = [
  past(28, true, '작은 점 두 개가 보였다.', [['14', '9', 90, true], ['12', '10', 90, true]]),
  past(24, false, '세 번째 별이 가장 밝았다.', [['18', '8', 90, true], ['18', '8', 90, true], ['16', '10', 90, true]]),
  past(15, false, '왼쪽부터 반짝였다.', [['17.5', '8', 90, true], ['15', '9', 90, false], ['', '12', 90, true]]),
  past(8, true, '가장 오래된 별', [['8', '6', 90, true]]),
];
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  [prefix]: seed(setTip({ version: 1, rows: [plan] }, first, '빛이 번지면 천천히 펴요.')),
  [prefix + '-2026-05']: seed({ version: 1, rows: pastLogs }),
};
const tap = label => ({ click: { label }, noSettle: true });
const wait = (ms = 380) => ({ wait: ms, noSettle: true });
const shot = snap => ({ snap });
const fill = (label, value) => ({ fill: { label, value }, noSettle: true });
const checkField = (label, focused = true) => ({ measure: async page => {
  const field = page.getByLabel(label, { exact: true }).first();
  const visible = await field.evaluate((el, focused) => {
    const rect = el.getBoundingClientRect();
    const at = y => document.elementFromPoint(rect.left + rect.width / 2, y) === el;
    return (!focused || document.activeElement === el) && at(rect.top + 3) && at(rect.bottom - 3);
  }, focused);
  assert.ok(visible, label + ' must be fully visible' + (focused ? ' and focused' : ''));
}, noSettle: true });
const input = choice + ' 1세트 무게 kg', memo = choice + ' 한 줄 메모';
const adjust = [tap('휴식 5초 늘리기'), tap('휴식 5초 줄이기')];
const steps = (width, height) => [
  tap(plan.name + ' 시작'), wait(), shot('card'),
  { measure: async page => {
    assert.equal(await page.getByText('지난번: 작은 점 두 개가 보였다.', { exact: true }).count(), 1);
    const row = page.getByLabel(first + ' 1세트 무게 kg', { exact: true }).first();
    assert.ok((await row.boundingBox()).y < 550, 'First set must stay on screen');
  }, noSettle: true },
  tap(first + ' 최근 기록 펼치기'), wait(), { rejectText: '가장 오래된 별', noSettle: true }, shot('recent'),
  tap(first + ' 최근 기록 접기'), tap(first + ' 한 줄 메모'), fill(first + ' 한 줄 메모', '별빛이 둥글게 번졌다.'),
  tap('메모 입력 완료'), record, record, wait(),
  tap(first + ' 메뉴'), tap('운동 바꾸기'), tap(choice), wait(), shot('swap'),
  tap('지난 기록 사용'), tap('이번 운동에만 적용'), wait(550), checkField(input, false),
  { scroll: -2000, noSettle: true }, wait(), shot('split'),
  { expectText: '별빛이 둥글게 번졌다.', noSettle: true }, tap(input), tap('2'), tap('1'), ...adjust,
  wait(), checkField(input), shot('pad'),
  tap(memo), fill(memo, '파란 점 두 개.'), { viewport: { width, height: 500 }, noSettle: true }, wait(),
  ...adjust, wait(), checkField(memo), shot('memo'), tap('건너뛰기'), wait(), checkField(memo),
  tap('메모 입력 완료'), { viewport: { width, height }, noSettle: true }, wait(),
  tap(choice + ' 1세트 횟수'), tap('한 자리 지우기'), tap('숫자판 닫기'),
  record, tap('마치기'), wait(550), shot('finish'),
  tap('돌아가서 채우기'), wait(600), checkField(choice + ' 1세트 횟수'), shot('jump'),
  tap('7'), tap('숫자판 닫기'), tap('마치기'), tap('이대로 저장'), tap('기록'), tap(plan.name + ' 기록 열기'),
  { expectText: first, noSettle: true }, { expectText: choice, noSettle: true },
  { measure: async page => {
    const pageData = await page.evaluate(key => Object.entries(localStorage)
      .filter(([k]) => k.startsWith(key + '-') && !k.endsWith('2026-05'))
      .map(([, raw]) => JSON.parse(raw)), prefix);
    const row = pageData.flatMap(p => (p.pending ?? p.base).rows).find(r => r.id.endsWith('/routine/sky'));
    assert.deepEqual(row.blocks[0][0][1], [['18', '8', 90, true]]);
    assert.ok(row.blocks[0][0][0].includes('별빛이 둥글게 번졌다.'));
    assert.deepEqual(row.blocks[1][0][1], [['21', '7', 90, true], ['11', '8', 90, false]]);
    assert.ok(row.blocks[1][0][0].includes('파란 점 두 개.'));
    assert.equal(row.blocks[1][1][0], partner);
  } },
];

const shots = [];
for (const width of [360, 320]) for (const large of [false, true]) {
  const height = 780;
  shots.push({ name: 'batch1-' + width + (large ? '-large' : ''), path: '/workout',
    viewport: { width, height }, deviceScaleFactor: 1, storage,
    initScript: offline + rpc + releases + (large ? largeText : ''), steps: steps(width, height) });
}

// A checked omission deep in a closed, virtualized list. Keep the timer and
// all checks through the correction. Intentionally leave the final row blank.
const long = { id: 'long', name: '작은 우주', start: Date.now() - 700000, lastAction: Date.now() - 8000,
  rest: { start: Date.now() - 8000, end: Date.now() + 120000, from: 's59' },
  undo: null, selected: null, source: null, blocks: Array.from({ length: 60 }, (_, i) => [{
    id: 'e' + i, name: '별잎 모으기 ' + (i + 1),
    sets: [{ id: 's' + i, kg: '', reps: [37, 59].includes(i) ? '' : '6', done: true, last: null, seconds: 90 }],
  }]) };
const activeKey = 'local/workout-v1/' + USER_ID + '/.active';
const active = page => page.evaluate(key => JSON.parse(localStorage[key]).pending.live, activeKey);
shots.push({ ...shots[3], name: 'batch1-long', viewport: { width: 320, height: 568 },
  storage: { ...storage, [activeKey]: JSON.stringify({ version: 1, revision: 0, pending: { version: 1, live: long } }) },
  steps: [tap('마치기'), wait(), shot('review'), tap('돌아가서 채우기'), wait(1200),
    shot('target'), checkField('별잎 모으기 38 1세트 횟수'), tap('0'), tap('숫자판 닫기'), wait(),
    { measure: async page => {
      const saved = await active(page);
      assert.deepEqual(saved.rest, long.rest);
      assert.equal(saved.blocks[37][0].sets[0].reps, '0');
      assert.equal(saved.blocks[37][0].sets[0].done, true);
    } },
    // A second sheet must focus the next omission after restoring its opener.
    tap('마치기'), tap('돌아가서 채우기'), wait(1000), checkField('별잎 모으기 60 1세트 횟수'),
    tap('숫자판 닫기'), tap('마치기'), tap('이대로 저장'), tap('기록'), { expectText: long.name },
  ] });

shots.push({ ...shots[0], name: 'batch1-resume', steps: [
  tap(plan.name + ' 시작'), tap(first + ' 한 줄 메모'), fill(first + ' 한 줄 메모', '이슬 한 방울'),
  tap('메모 입력 완료'), record, tap(first + ' 펼치기'), tap(first + ' 메뉴'), tap('운동 바꾸기'), tap(choice),
  tap('기본으로 저장'), wait(), { expectText: '이슬 한 방울', noSettle: true }, tap('실행 취소'), wait(),
  { measure: async page => {
    const saved = await active(page);
    assert.equal(saved.source.blocks[0][0][0], label);
    assert.equal(saved.blocks[0][0].sets[0].kg, '18');
    assert.equal(saved.blocks[0][1].sets[0].kg, '');
    assert.equal(saved.blocks[0][1].sets[0].last.kg, '12.5');
    await page.reload({ waitUntil: 'load' });
  } },
  { expectText: '이슬 한 방울', noSettle: true }, record, { measure: page => page.getByLabel(choice + ' 1세트 지난번 12.5 kg × 9회 적용', { exact: true }).waitFor({ timeout: 3000 }), noSettle: true },
  tap(choice + ' 메뉴'), tap('운동 바꾸기'), tap('다른 운동 찾기'), fill('운동 이름', '꽃빛 세기'), tap('운동 바꾸기'), wait(),
  tap('꽃빛 세기 메뉴'), tap('운동 바꾸기'), wait(), tap('다른 운동 찾기'), fill('운동 이름', choice), tap('지난 기록 사용'), tap('운동 바꾸기'), wait(),
  tap(choice + ' 메뉴'), tap('모두 완료'), tap('모두 완료'), tap('되돌리기, 모두 완료 취소'), tap('마치기'), tap('이대로 저장'), tap('기록'),
  tap(plan.name + ' 기록 열기'), tap(first + ' 펼치기'), { expectText: '이슬 한 방울' },
] });

// Jump away from a manual selection, then target another issue directly.
// Prefilled but unchecked sets should stay unchecked with their values intact.
const checkSelected = (label, group) => [wait(650), checkField(label + ' 1세트 무게 kg', false),
  { measure: async page => {
    const draft = await active(page);
    const set = draft.blocks[group][0].sets[0];
    assert.equal(draft.selected, set.id);
    assert.equal(set.done, false);
    assert.equal(set.reps, '8');
  }, noSettle: true }];
shots.push({ ...shots[3], name: 'batch1-unfinished', steps: [
  tap(plan.name + ' 시작'), tap('구름 엮기 펼치기'), tap('구름 엮기 2세트 선택'), wait(),
  tap('마치기'), tap('돌아가서 채우기'), ...checkSelected(first, 0),
  tap('마치기'), tap('구름 엮기, 미완료 2개'), ...checkSelected('구름 엮기', 1),
  tap('마치기'), tap('이대로 저장'), tap('기록'), { expectText: plan.name },
] });

shots.push({ ...shots[0], name: 'batch1-complete', steps: [
  tap(plan.name + ' 시작'), ...Array.from({ length: 7 }, () => record),
  tap(first + ' 펼치기'), tap(first + ' 메뉴'), tap('운동 바꾸기'), tap(choice), { rejectText: '이번 운동만', noSettle: true },
  tap('기본으로 저장'), wait(550), { measure: async page => {
    const draft = await active(page);
    assert.equal(draft.blocks[0].length, 2);
    assert.ok(draft.blocks[0][0].name.startsWith(first));
    assert.ok(draft.source.blocks[0][0][0].startsWith(choice));
  }, noSettle: true },
  tap('마치기'),
  { rejectText: '돌아가서 채우기', noSettle: true }, tap('다 맨몸 맞아요'), wait(), tap('기록만 저장'),
  tap('기록'), tap(plan.name + ' 기록 열기'), { expectText: first },
] });
export default shots;
