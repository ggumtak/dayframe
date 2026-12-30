// Invented routines. Exercise the in-screen pad as well as hardware text entry.
import { USER_ID } from './fixtures.mjs';
import { largeText, record as press, releases, rpc } from './record-preview.mjs';
import { exerciseLabel } from '../../../../packages/shared/workout.ts';
import { setTip } from '../../../../packages/shared/workoutWriting.ts';

const prefix = 'local/workout-v1/' + USER_ID + '/';
const key = 'dayframe-workout-v1';
const cue = '노란 별은 두 번씩';
const plan = { id: 'two', name: '저녁별 A', start: 0, end: 0, blocks: [
  [['별 접기\n비고\u2063 · ' + cue, [['32.5', '10', 60, false], ['35', '8', 75, false], ['35', '8', 90, false]]],
    ['노을 감기\n비고\u2063 · 파란 별부터', [['25', '12', 90, false], ['27.5', '10', 90, false]]]],
  [['꽃별 쌓기', [['', '10', 45, false]]]],
  ...['달 굴리기', '별잎 펴기', '여름달 걷기', '구름 말기', '꽃비 받기'].map(name =>
    [[name, Array.from({ length: 3 }, () => ['10', '12', 80, false])]]),
] };
const first = { ...plan, id: 'one', name: '새벽별 A', blocks: [[plan.blocks[0][0]], plan.blocks[1]] };
const prior = { ...first, id: 'prior/routine/one', start: Date.UTC(2026, 4, 8, 6), end: Date.UTC(2026, 4, 8, 6, 38),
  blocks: first.blocks.map(g => g.map(([n, sets]) => [n.split('\n')[0], sets.map(([kg, reps, sec]) => [kg, reps, sec, true])])) };
const page = rows => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows } });
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  [prefix + key]: page([first, plan,
    { ...plan, id: 'three', name: '새벽별 B', blocks: [[['달 굴리기', [['20', '8', 60, false]]]], plan.blocks[1]] },
    { ...plan, id: 'four', name: '저녁별 B', blocks: [[plan.blocks[0][1]]] }]),
  [prefix + key + '-2026-05']: page([prior]),
};
const tap = label => ({ click: { label } });
const record = { ...press, noSettle: false };
const labelled = name => ({ measure: page => page.getByLabel(name, { exact: true }).first().waitFor({ timeout: 3000 }) });
const outside = { click: { label: '메뉴 닫기', position: { x: 4, y: 4 } } };
const snap = snap => ({ snap });
const shots = [];
for (const width of [320, 360, 412]) for (const large of [false, true]) {
  const viewport = { width, height: width === 412 ? 890 : 780 };
  function shot(name, steps, init = '') {
    shots.push({ name: 'workout-' + width + (large ? '-large-' : '-') + name, path: '/workout', viewport, steps,
      deviceScaleFactor: 1, storage: name === 'empty' ? {} : storage, initScript: rpc + releases + (large ? largeText : '') + init });
  }
  shot('empty', []);
  // The numbers in the fields are last time's, so no press offers to fill them in again.
  shot('history', [snap('split-list'), tap('저녁별 A 수정'), snap('collapsed'),
    tap('별 접기 펼치기'), { rejectText: '32.5 kg × 10회 적용' }, snap('editor'), tap('별 접기 메뉴'), snap('menu'), outside, tap('취소'), tap('기록')]);
  shot('keyboard', [tap('저녁별 A 시작'), { rejectText: '32.5 kg × 10회 적용' }, snap('active'), tap('별 접기 접기'), snap('collapsed'),
    tap('별 접기 펼치기'), record, snap('partner'), record,
    snap('rest'), tap('운동 순서'), snap('reorder'), tap('순서 바꾸기 완료'),
    tap('별 접기 2세트 무게 kg'), tap('3'), tap('7'), tap('소수점'), tap('5')]);
  const live = { id: 'local', name: plan.name, source: plan, selected: null, undo: null,
    blocks: plan.blocks.map((g, i) => g.map(([name, sets], j) => ({ id: 'e' + i + j, name,
      sets: sets.map(([kg, reps, seconds], k) => ({ id: 's' + i + j + k, kg, reps, seconds, done: !i && !k, last: { kg, reps } })) }))) };
  for (const timed of [true, false]) shot(timed ? 'overtime' : 'untimed', timed ? [] : [
    snap('elapsed'), tap('휴식 5초 늘리기'),
  ], `(() => {
    const now = Date.now(), live = ${JSON.stringify(live)};
    live.start = now - 1260000; live.lastAction = now - 117000;
    if (!${timed}) live.blocks[0][1].sets[0].seconds = 0;
    live.rest = {from:'s010',start:live.lastAction,end:${timed} ? live.lastAction+90000 : null};
    localStorage.setItem('${prefix}.active',JSON.stringify({version:1,revision:0,pending:{version:1,live}}));
  })();`);
}

const fill = (label, value) => ({ fill: { label, value } });
shots.push({
  name: 'workout-routine-draft', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('새벽별 A 수정'), fill('루틴 이름', '새벽별 B'), fill('별 접기 루틴 메모', '세 번씩 천천히'),
    tap('취소'), tap('새벽별 A 수정'), { expectText: '작성 중이던 루틴 초안을 불러왔어요.' }, snap('resumed'),
    tap('삭제'), snap('confirm'), { measure: page => page.getByLabel('삭제', { exact: true }).filter({ visible: true }).last().click({ timeout: 5000 }) }, tap('새벽별 A 수정'), { rejectText: '작성 중이던 루틴 초안을 불러왔어요.' },
  ],
});
const moon = { id: 'moon', name: '별빛 코스', start: 0, end: 0, blocks: [[
  ['달빛 모으기\n비고\u2063 · 세 번씩 천천히\n대체: 구름 펴기, 별빛 감기, 은하수 건너기',
    [['12', '9', 60, false], ['14', '7', 60, false]]],
  ['초승달 접기', [['', '6', 60, false]]],
]] };
const sample = { ...moon, id: 'sample/routine/moon', start: prior.start, end: prior.end, blocks: [[
  ['구름 펴기', [['21', '8', 60, true], ['22', '6', 60, true]]],
]] };
for (const width of [320, 360]) {
  shots.push({
    name: 'workout-choices-' + width, path: '/workout', viewport: { width, height: 780 }, deviceScaleFactor: 1,
    initScript: rpc + releases, storage: { ...storage, [prefix + key]: page([moon]), [prefix + key + '-2026-05']: page([sample]) },
    steps: [
      tap('별빛 코스 수정'), fill('달빛 모으기 대체 운동 이름', '반달 그리기'), tap('달빛 모으기 대체 운동 추가'),
      tap('은하수 건너기 대체 운동 삭제'), snap('chips'),
      tap('달빛 모으기 메뉴'), tap('운동 바꾸기'), tap('별빛 감기'), tap('기본 운동 바꾸기'), snap('editor-default'),
      tap('별빛 감기 메뉴'), tap('운동 바꾸기'), tap('달빛 모으기'), tap('기본 운동 바꾸기'), tap('저장'), tap('별빛 코스 시작'),
      tap('달빛 모으기 메뉴'), tap('운동 바꾸기'), snap('sheet'), tap('구름 펴기'), tap('이번 운동에만 적용'),
      labelled('구름 펴기 1세트 지난번 21 kg × 8회 적용'), labelled('구름 펴기 2세트 지난번 22 kg × 6회 적용'), snap('performed'),
      tap('구름 펴기 메뉴'), tap('운동 바꾸기'), snap('current'), tap('기본으로 저장'), tap('실행 취소'),
      tap('구름 펴기 메뉴'), tap('운동 바꾸기'), tap('달빛 모으기, 기본'), tap('이번 운동에만 적용'),
      { expectText: '세 번씩 천천히' },
    ],
  });
}
const blankPlan = { ...first, blocks: [[['꽃별 쌓기', Array.from({ length: 4 }, () => ['', '', 60, false])]]] };
for (const width of [320, 360]) {
  const name = '별가루를 모아 반달 그리기 (천천히 두 바퀴)';
  const long = { ...blankPlan, name: '노을빛 산책 · 구름 속을 천천히 걷는 날', blocks: [[[name, blankPlan.blocks[0][0][1]]]] };
  shots.push({
    name: 'workout-' + width + '-bulk', path: '/workout', viewport: { width, height: 780 }, deviceScaleFactor: 1,
    initScript: rpc + releases + (width === 320 ? largeText : ''), storage: { ...storage, [prefix + key]: page([long]) },
    steps: [tap(long.name + ' 시작'), snap('long'), tap(name + ' 1세트 무게 kg'), tap('2'), tap('0'),
      tap('다음 입력칸'), tap('1'), tap('0'), snap('pad'), tap('숫자판 닫기'),
      tap(name + ' 메뉴'), tap('모두 완료'), tap('모두 완료'), { expectText: '모든 세트 완료' }, snap('done'), tap('되돌리기, 모두 완료 취소')],
  });
}
shots.push({
  name: 'workout-pad-next', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('저녁별 A 시작'), tap('별 접기 1세트 무게 kg'), tap('4'), tap('0'), tap('다음 입력칸'), tap('9'),
    snap('last-field'), tap('세트 완료'), snap('recorded'),
    tap('노을 감기 1세트 횟수'), tap('한 자리 지우기'), tap('숫자판 닫기'), tap('별 접기 펼치기'), tap('별 접기 메뉴'), tap('휴식 타이머, 60–90초'), tap('휴식 시간(초)'), tap('6'), tap('0'),
  ],
});
const partial = { ...prior, blocks: [[['꽃별 쌓기\n비고\u2063 · 천천히', [
  ['20', '10', 60, true], ['15', '8', 60, false], ['', '12', 60, true],
]]]] };
shots.push({
  name: 'workout-previous', path: '/workout', viewport: { width: 320, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage: { ...storage, [prefix + key]: page([blankPlan]), [prefix + key + '-2026-05']: page([partial]) },
  steps: [
    tap('새벽별 A 수정'), snap('before'), tap('꽃별 쌓기 1세트 지난번 20 kg × 10회 적용'), snap('routine'),
    tap('취소'), tap('새벽별 A 시작'), labelled('지난번 맨몸 × 12회'), { rejectText: '맨몸 × 12회 적용' }, { rejectText: '15 kg × 8회' },
    fill('꽃별 쌓기 1세트 무게 kg', '15'), tap('꽃별 쌓기 1세트 지난번 20 kg × 10회 적용'),
  ],
});
shots.push({
  name: 'workout-carry', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, steps: [
    tap('자유 운동 시작'), tap('운동 추가'), fill('운동 이름', '달 굴리기'), tap('추가'), tap('닫기'),
    tap('달 굴리기 세트 추가'),
    tap('달 굴리기 1세트 무게 kg'), { press: '2', noSettle: true }, { press: '0' },
    tap('다음 입력칸'), tap('1'), tap('00'), tap('한 자리 지우기'), snap('live'),
    fill('달 굴리기 3세트 횟수', '8'), fill('달 굴리기 1세트 횟수', '12'),
  ],
});
shots.push({
  name: 'workout-cards', path: '/workout', viewport: { width: 320, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('저녁별 A 수정'), tap('운동 추가'), fill('운동 이름', '새벽 접기'), tap('추가'), tap('닫기'), snap('added'), tap('새벽 접기 세트 추가'),
    tap('새벽 접기 메뉴'), tap('운동 바꾸기'), tap('다른 운동 찾기'), fill('운동 이름', '무지개 넘기'), tap('운동 바꾸기'), tap('무지개 넘기 메뉴'), tap('세트 정리'), tap('세트 삭제'), tap('2세트, 맨몸 · –회'),
    tap('삭제'), tap('저장'), tap('저녁별 A 시작'), tap('구름 말기 펼치기'), tap('구름 말기 2세트 선택'),
    record, tap('되돌리기, 완료 취소'), fill('구름 말기 2세트 횟수', '9'),
  ],
});
shots.push({
  name: 'workout-swap', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('새벽별 B 시작'), record, record, { wait: 420 }, tap('마치기'), tap('기록만 저장'),
    snap('next'), tap('저녁별 B 시작'), { expectText: '파란 별부터' },
  ],
});
shots.push({
  name: 'workout-flow', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, steps: [
    tap('새 루틴'), fill('루틴 이름', '달빛'), tap('운동 추가'), fill('운동 이름', '달 굴리기'), tap('세트 수 줄이기'), tap('추가'), tap('닫기'), fill('달 굴리기 루틴 메모', '천천히'),
    fill('달 굴리기 1세트 무게 kg', '32.5'), fill('달 굴리기 1세트 횟수', '8'), snap('routine'), tap('달 굴리기 메뉴'),
    tap('휴식 타이머, 90초'), fill('휴식 시간(초)', '45'), tap('모두 적용'),
    tap('달 굴리기 메뉴'), tap('휴식 타이머, 45초'), tap('1세트, 45초'), fill('휴식 시간(초)', '60'), tap('적용'),
    tap('달 굴리기 메뉴'), tap('휴식 타이머, 45–60초'), snap('override'), tap('닫기'), tap('운동 추가'), fill('운동 이름', '별걸음'), tap('세트 수 줄이기'), tap('세트 수 줄이기'), tap('추가'), tap('닫기'),
    tap('별걸음 메뉴'), tap('묶음 운동 만들기'), tap('달 굴리기'), tap('저장'),
    tap('달빛 시작'), { expectText: '천천히' }, record, record, tap('휴식 5초 늘리기'), tap('되돌리기, 완료 취소'),
    record, tap('건너뛰기'), tap('달 굴리기 메뉴'), tap('세트 정리'), tap('세트 순서'),
    tap('2세트 · 32.5 kg · 8회 · 45초 위로'), tap('순서 바꾸기 완료'), fill('달 굴리기 1세트 무게 kg', '35'), tap('숫자판 닫기'),
    record, tap('마치기'), tap('루틴에도 반영'), tap('기록'), tap('달빛 기록 열기'),
    fill('달 굴리기 1세트 횟수', '7'), tap('저장'), tap('운동'), tap('달빛 수정'),
  ],
});

// The same four flows run in light and dark (--dark). Include real line
// breaks, hidden choice metadata and a superset below the fold.
const mist = '물안개 걷기', tail = '유성 엮기';
const notes = '물결이 잦아들 때까지 둥근 빛을 천천히 모아요.\n두 번째는 작은 원을 그려요.\n마지막에는 잠시 멈춰요.';
const label = mist + '\n비고\u2063 · ' + notes + '\n대체: 초승별 돌리기, 은빛 접기, 서리꽃 열기';
const pair = name => [name, [['', '6', 90, false], ['', '6', 90, false]]];
const dawn = { ...moon, name: '새벽 산책', blocks: [
  [[label, blankPlan.blocks[0][0][1]]],
  [pair('유리별 모으기'), pair('눈꽃 말기')],
  [pair('바람 엮기')], [pair('하늘 그리기')], [pair(tail)],
] };
const log = { ...sample, name: dawn.name, blocks: [[[label, [['', '7', 60, false]]]]] };
const clean = { rejectText: '대체:' };
for (const width of [360, 320]) for (const large of [false, true]) {
  const name = 'workout-read-' + width + (large ? '-large' : '');
  shots.push({ name, path: '/workout', viewport: { width, height: 780 }, deviceScaleFactor: 1,
    storage: { ...storage, [prefix + key]: page([dawn]), [prefix + key + '-2026-05']: page([log]) },
    initScript: rpc + releases + (large ? largeText : ''), steps: [
      tap(dawn.name + ' 시작'), clean, { expectText: '마지막에는 잠시 멈춰요.' }, clean, snap('empty'),
      tap(mist + ' 2세트 무게 kg'), tap('2'), tap('5'), tap('다음 입력칸'), tap('8'), tap('숫자판 닫기'),
      { scroll: -600 }, snap('values'), tap(mist + ' 메뉴'), snap('top'), outside,
      tap(mist + ' 메뉴'), tap('운동 바꾸기'), snap('picker'), tap('초승별 돌리기'), tap('이번 운동에만 적용'), clean,
      tap('초승별 돌리기 접기'), clean, snap('folded'), tap('유리별 모으기 펼치기'), snap('superset'),
      tap(tail + ' 펼치기'), tap(tail + ' 메뉴'), snap('bottom'), tap('운동 바꾸기'), snap('add'),
      fill(tail + ' 대체 운동 이름', '이슬 그리기'), tap(tail + ' 대체 운동 추가'), tap('이번 운동에만 적용'),
      tap('이슬 그리기 메뉴'), tap('운동 바꾸기'), tap(tail + ', 기본'), tap('이번 운동에만 적용'), clean, tap(tail + ' 접기'),
    ],
  });
}
shots.push({ name: 'workout-read-editor', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  storage: { ...storage, [prefix + key]: page([dawn]), [prefix + key + '-2026-05']: page([log]) },
  initScript: rpc + releases, steps: [
    clean, tap(dawn.name + ' 수정'), clean, snap('folded'), tap(mist + ' 펼치기'), clean, snap('edit'),
    tap(mist + ' 메뉴'), snap('menu'), outside, tap('취소'), tap('기록'), clean, snap('history'),
    tap(dawn.name + ' 기록 열기'), clean,
  ],
});

const cueName = '구름 접기', swapName = '물결 접기';
const cueNote = '종이 구름 세 장을 차례로 포개요.\n대체: ' + swapName;
const cueTip = '접힌 선을 따라 천천히 펼쳐요.';
const lines = [
  '마지막 구름은 작게 접으니 모양이 더 또렷했다.',
  '두 번째부터 파란 가장자리가 잘 맞았다.',
  '은빛 점을 먼저 찾으니 편했다.',
  '바람이 멈출 때까지 기다려 봤다.',
  '한 장씩 가볍게 포갰다.',
  '노란색 종이가 가장 부드러웠다.',
  '작은 구름부터 시작해 봤다.',
];
const flight = { ...first, id: 'paper', name: '종이 하늘', blocks: [
  [[exerciseLabel(cueName, cueNote), [['12', '8', 60, false], ['14', '6', 60, false], ['14', '6', 60, false]]]],
  [pair('노을 엮기')],
] };
const stories = lines.map((line, i) => {
  const start = Date.UTC(2026, 4, 26 - i * 3, 6);
  return { ...flight, id: 'cloud' + i, start, end: start + 1800000,
    blocks: [[[exerciseLabel(cueName, undefined, line), [['12', '8', 60, true], ['14', '6', 60, true]]]]] };
});
const writingStorage = { ...storage, [prefix + key]: JSON.stringify({ version: 1, revision: 1,
  base: setTip(setTip({ version: 1, rows: [flight] }, cueName, cueTip), swapName, '가느다란 물결부터 펼쳐요.') }),
  [prefix + key + '-2026-05']: page(stories) };
for (const width of [360, 320]) for (const large of [false, true]) {
  const viewport = { width, height: 780 };
  const field = cueName + ' 한 줄 메모';
  shots.push({ name: 'workout-memo-' + width + (large ? '-large' : ''), path: '/workout', viewport, deviceScaleFactor: 1,
    storage: writingStorage, initScript: rpc + releases + (large ? largeText : ''), steps: [
      tap(flight.name + ' 시작'), clean, { expectText: '지난번: ' + lines[0] }, snap('card'),
      tap(field), fill(field, '은빛 끝부터'), { rejectText: '숫자판 닫기' },
      snap('typing'), { viewport: { width, height: 510 } }, snap('keyboard'), { viewport },
      large ? tap('메모 입력 완료') : { press: 'Enter' },
      tap(cueName + ' 메뉴'), snap('menu'), tap('흐름 · 메모 · 팁'), tap('지난 메모'), { expectText: lines[0] }, snap('history'), tap('닫기'),
      tap(cueName + ' 메뉴'), tap('흐름 · 메모 · 팁'), tap('팁 수정'), fill(cueName + ' 팁', '가운데 선을 먼저 맞추고 양쪽 끝을 가볍게 펴요.'), snap('tip'),
      tap('팁 저장'), { expectText: '은빛 끝부터' }, clean,
    ] });
}
shots.push({ name: 'workout-memo-flow', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  storage: writingStorage, initScript: rpc + releases, steps: [
    tap(flight.name + ' 수정'), tap(cueName + ' 팁 수정'), fill(cueName + ' 팁', '빛나는 선부터'), tap('팁 저장'),
    tap('저장'), tap(flight.name + ' 시작'), { expectText: '팁: 빛나는 선부터' },
    tap(cueName + ' 메뉴'), tap('운동 바꾸기'), tap(swapName), tap('이번 운동에만 적용'), { expectText: '팁: 가느다란 물결부터 펼쳐요.' },
    { rejectText: lines[0] }, tap(swapName + ' 1세트 무게 kg'), tap(swapName + ' 한 줄 메모'),
    fill(swapName + ' 한 줄 메모', '세 번째 물결이 밝았다.'), { rejectText: '숫자판 닫기' },
    tap('마치기'), tap('루틴에도 반영'), tap('기록'), tap(flight.name + ' 기록 열기'),
    { expectText: '세 번째 물결이 밝았다.' }, tap(swapName + ' 한 줄 메모'), fill(swapName + ' 한 줄 메모', '네 번째 물결이 밝았다.'),
    tap('저장'), tap(flight.name + ' 기록 열기'), { expectText: '네 번째 물결이 밝았다.' }, tap('취소'),
    tap('운동'), tap(flight.name + ' 시작'), tap(cueName + ' 메뉴'), tap('운동 바꾸기'), tap(swapName), tap('이번 운동에만 적용'),
    { expectText: '지난번: 네 번째 물결이 밝았다.' }, clean,
  ] });

// Intermediate taps target controls that Playwright waits for. Settle before
// captures, text entry and the final check, including after a screen change.
for (const { steps } of shots) {
  steps.forEach((step, i) => {
    if ((steps[i + 1]?.click || step.rejectText) && !step.snap) step.noSettle = true;
  });
}
export default shots;
