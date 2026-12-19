// Invented routines. Exercise the in-screen pad as well as hardware text entry.
import { USER_ID } from './fixtures.mjs';
import { largeText, rpc } from './record-preview.mjs';

const prefix = 'local/workout-v1/' + USER_ID + '/';
const key = 'dayframe-workout-v1';
const cue = '기구 없으면 덤벨로';
const plan = { id: 'two', name: '후면 A', start: 0, end: 0, blocks: [
  [['벤치프레스\n비고\u2063 · ' + cue, [['32.5', '10', 60, false], ['35', '8', 75, false], ['35', '8', 90, false]]],
    ['시티드 로우\n비고\u2063 · 어깨 힘 빼기', [['25', '12', 90, false], ['27.5', '10', 90, false]]]],
  [['푸시업', [['', '10', 45, false]]]],
  ...['스쿼트', '랫 풀다운', '덤벨 컬', '런지', '레그 컬'].map(name =>
    [[name, Array.from({ length: 3 }, () => ['10', '12', 80, false])]]),
] };
const first = { ...plan, id: 'one', name: '전면 A', blocks: [[plan.blocks[0][0]], plan.blocks[1]] };
const prior = { ...first, id: 'prior/routine/one', start: Date.UTC(2026, 4, 8, 6), end: Date.UTC(2026, 4, 8, 6, 38),
  blocks: first.blocks.map(g => g.map(([n, sets]) => [n.split('\n')[0], sets.map(([kg, reps, sec]) => [kg, reps, sec, true])])) };
const page = rows => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows } });
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  [prefix + key]: page([first, plan,
    { ...plan, id: 'three', name: '전면 B', blocks: [[['스쿼트', [['20', '8', 60, false]]]], plan.blocks[1]] },
    { ...plan, id: 'four', name: '후면 B', blocks: [[plan.blocks[0][1]]] }]),
  [prefix + key + '-2026-05']: page([prior]),
};
const tap = label => ({ click: { label } });
const snap = snap => ({ snap });
// Keep even the unrelated app update check local.
const releases = `(() => {
  const original = window.fetch.bind(window);
  window.fetch = (url, options) => String(url).startsWith('https://api.github.com/')
    ? Promise.resolve(Response.json({ tag_name: 'v1.0.0', assets: [] })) : original(url, options);
})();`;
const shots = [];
for (const width of [320, 360, 412]) for (const large of [false, true]) {
  const viewport = { width, height: width === 412 ? 890 : 780 };
  function shot(name, steps, init = '') {
    shots.push({ name: 'workout-' + width + (large ? '-large-' : '-') + name, path: '/workout', viewport, steps,
      deviceScaleFactor: 1, storage: name === 'empty' ? {} : storage, initScript: rpc + releases + (large ? largeText : '') + init });
  }
  shot('empty', []);
  shot('history', [snap('split-list'), tap('후면 A 편집'), snap('collapsed'),
    tap('벤치프레스 펼치기'), { expectText: '지난번 32.5 kg × 10회' }, snap('editor'), tap('벤치프레스 메뉴'), snap('menu'), tap('닫기'), tap('취소'), tap('운동 기록')]);
  shot('keyboard', [tap('후면 A 시작'), { expectText: '32.5 kg × 10회' }, snap('active'), tap('벤치프레스 접기'), snap('collapsed'),
    tap('벤치프레스 펼치기'), tap('다음 세트 기록'), snap('partner'), tap('다음 세트 기록'),
    snap('rest'), tap('운동 순서'), snap('reorder'), tap('순서 변경 완료'),
    tap('벤치프레스 2세트 무게 kg'), tap('3'), tap('7'), tap('소수점'), tap('5')]);
  const live = { id: 'local', name: plan.name, source: plan, selected: null, undo: null,
    blocks: plan.blocks.map((g, i) => g.map(([name, sets], j) => ({ id: 'e' + i + j, name,
      sets: sets.map(([kg, reps, seconds], k) => ({ id: 's' + i + j + k, kg, reps, seconds, done: !i && !k, last: { kg, reps } })) }))) };
  for (const timed of [true, false]) shot(timed ? 'overtime' : 'untimed', timed ? [] : [
    snap('elapsed'), tap('휴식 15초 늘리기'),
  ], `(() => {
    const now = Date.now(), live = ${JSON.stringify(live)};
    live.start = now - 1260000; live.lastAction = now - 117000;
    if (!${timed}) live.blocks[0][1].sets[0].seconds = 0;
    live.rest = {from:'s010',start:live.lastAction,end:${timed} ? live.lastAction+90000 : null};
    localStorage.setItem('${prefix}.active',JSON.stringify({version:1,revision:0,pending:{version:1,live}}));
  })();`);
}

const fill = (label, value) => ({ fill: { label, value } });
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
      tap('별빛 코스 편집'), fill('달빛 모으기 대체 운동 이름', '반달 그리기'), tap('달빛 모으기 대체 운동 추가'),
      tap('은하수 건너기 대체 운동 삭제'), snap('chips'),
      tap('달빛 모으기 대체 운동 선택'), tap('별빛 감기'), tap('기본 운동 변경'), snap('editor-default'),
      tap('별빛 감기 대체 운동 선택'), tap('달빛 모으기'), tap('기본 운동 변경'), tap('저장'), tap('별빛 코스 시작'),
      tap('달빛 모으기 대체 운동 선택'), snap('sheet'), tap('구름 펴기'), tap('이번 운동에만 적용'),
      { expectText: '21 kg × 8회' }, { expectText: '지난번 22 kg × 6회' }, snap('performed'),
      tap('구름 펴기 대체 운동 선택'), snap('current'), tap('기본으로 저장'), tap('실행 취소'),
      tap('구름 펴기 대체 운동 선택'), tap('달빛 모으기, 기본'), tap('이번 운동에만 적용'),
      { expectText: '세 번씩 천천히' },
    ],
  });
}
const blankPlan = { ...first, blocks: [[['푸시업', Array.from({ length: 4 }, () => ['', '', 60, false])]]] };
for (const width of [320, 360]) {
  const name = '덤벨 인클라인 벤치프레스 (천천히 내리기)';
  const long = { ...blankPlan, name: '상체 근력 운동 · 가슴과 어깨 집중하는 날', blocks: [[[name, blankPlan.blocks[0][0][1]]]] };
  shots.push({
    name: 'workout-' + width + '-bulk', path: '/workout', viewport: { width, height: 780 }, deviceScaleFactor: 1,
    initScript: rpc + releases + (width === 320 ? largeText : ''), storage: { ...storage, [prefix + key]: page([long]) },
    steps: [tap(long.name + ' 시작'), snap('long'), tap(name + ' 1세트 무게 kg'), tap('2'), tap('0'),
      tap('다음 입력칸'), tap('1'), tap('0'), snap('pad'), tap('숫자판 닫기'),
      tap('모두'), tap('모두 완료'), { expectText: '모든 세트 완료' }, snap('done'), tap('모두 완료 취소')],
  });
}
shots.push({
  name: 'workout-pad-next', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('후면 A 시작'), tap('벤치프레스 1세트 무게 kg'), tap('4'), tap('0'), tap('다음 입력칸'), tap('9'),
    tap('다음 입력칸'), tap('2'), tap('5'), snap('partner'), tap('다음 입력칸'), tap('다음 입력칸'),
    tap('숫자판 닫기'), tap('벤치프레스 메뉴'), tap('휴식, 1분 ~ 1분 30초'), tap('휴식 초'), tap('6'), tap('0'),
  ],
});
const partial = { ...prior, blocks: [[['푸시업\n비고\u2063 · 천천히', [
  ['20', '10', 60, true], ['15', '8', 60, false], ['', '12', 60, true],
]]]] };
shots.push({
  name: 'workout-previous', path: '/workout', viewport: { width: 320, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage: { ...storage, [prefix + key]: page([blankPlan]), [prefix + key + '-2026-05']: page([partial]) },
  steps: [
    tap('전면 A 편집'), snap('before'), tap('푸시업 1세트 지난번 20 kg × 10회 적용'), snap('routine'),
    tap('취소'), tap('전면 A 시작'), { expectText: '지난번 맨몸 × 12회' },
    fill('푸시업 1세트 무게 kg', '15'), tap('푸시업 1세트 최근 사용 20 kg × 10회 적용'),
  ],
});
shots.push({
  name: 'workout-carry', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, steps: [
    tap('자유 운동 시작'), tap('운동 추가'), tap('스쿼트'),
    tap('스쿼트 세트 추가'), tap('스쿼트 세트 추가'), tap('스쿼트 세트 추가'),
    tap('스쿼트 1세트 무게 kg'), { press: '2', noSettle: true }, { press: '0' },
    tap('다음 입력칸'), tap('1'), tap('00'), tap('한 자리 지우기'), snap('live'),
    fill('스쿼트 3세트 횟수', '8'), fill('스쿼트 1세트 횟수', '12'),
  ],
});
shots.push({
  name: 'workout-cards', path: '/workout', viewport: { width: 320, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('후면 A 편집'), tap('운동 추가'), tap('풀업'), snap('added'), tap('풀업 세트 추가'),
    tap('풀업 메뉴'), tap('교체'), tap('딥스'), tap('딥스 메뉴'), tap('세트 삭제'), tap('2세트, 맨몸 · –회'),
    tap('삭제'), tap('저장'), tap('후면 A 시작'), tap('런지 펼치기'), tap('런지 2세트 선택'),
    tap('다음 세트 기록'), tap('완료 취소'), fill('런지 2세트 횟수', '9'),
  ],
});
shots.push({
  name: 'workout-swap', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, storage, steps: [
    tap('전면 B 시작'), tap('다음 세트 기록'), tap('다음 세트 기록'), tap('마치기'), tap('기록만 저장'),
    snap('next'), tap('후면 B 바로 시작'), { expectText: '어깨 힘 빼기' },
  ],
});
shots.push({
  name: 'workout-flow', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, steps: [
    tap('새 루틴'), fill('루틴 이름', '달빛'), tap('운동 추가'), tap('스쿼트'), fill('스쿼트 비고', '천천히'), tap('스쿼트 세트 추가'),
    fill('스쿼트 1세트 무게 kg', '32.5'), fill('스쿼트 1세트 횟수', '8'), snap('routine'), tap('스쿼트 메뉴'),
    tap('휴식, 1분 30초'), fill('휴식 초', '45'), tap('모두 적용'),
    tap('스쿼트 메뉴'), tap('휴식, 45초'), tap('1세트, 45초'), fill('휴식 초', '60'), tap('적용'),
    tap('스쿼트 메뉴'), tap('휴식, 45초 ~ 1분'), snap('override'), tap('닫기'), tap('닫기'), tap('운동 추가'), fill('운동 이름', '별걸음'), tap('추가'),
    tap('별걸음 메뉴'), tap('슈퍼세트로 묶기'), tap('스쿼트'), tap('저장'),
    tap('달빛 시작'), { expectText: '천천히' }, tap('다음 세트 기록'), tap('다음 세트 기록'), tap('휴식 15초 늘리기'), tap('완료 취소'),
    tap('다음 세트 기록'), tap('건너뛰기'), tap('스쿼트 메뉴'), tap('세트 순서'),
    tap('2세트 · 32.5 kg · 8회 · 45초 위로'), tap('순서 변경 완료'), fill('스쿼트 1세트 무게 kg', '35'), tap('숫자판 닫기'),
    tap('다음 세트 기록'), tap('종료'), tap('루틴에도 반영'), tap('운동 기록'), tap('달빛 기록 열기'),
    fill('스쿼트 1세트 횟수', '7'), tap('저장'), tap('루틴'), tap('달빛 편집'),
  ],
});

// Intermediate taps target controls that Playwright waits for. Settle before
// captures, text entry and the final check, including after a screen change.
for (const { steps } of shots) {
  steps.forEach((step, i) => {
    if (steps[i + 1]?.click && !step.snap) step.noSettle = true;
  });
}
export default shots;
