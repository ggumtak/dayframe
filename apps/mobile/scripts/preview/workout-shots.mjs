// Invented routines. The keyboard shot focuses the real field and reserves IME space
// by shrinking the viewport. Chromium has no Android number keyboard.
import { USER_ID } from './fixtures.mjs';
import { largeText, rpc } from './record-preview.mjs';

const prefix = 'local/workout-v1/' + USER_ID + '/';
const key = 'dayframe-workout-v1';
const plan = { id: 'one', name: '월요일 상체', start: 0, end: 0, blocks: [
  [['벤치프레스', [['32.5', '10', 60, false], ['35', '8', 75, false], ['35', '8', 90, false]]],
    ['시티드 로우', [['25', '12', 90, false], ['27.5', '10', 90, false]]]],
  [['푸시업', [['', '10', 45, false]]]],
] };
const prior = { ...plan, id: 'prior', start: Date.UTC(2026, 4, 8, 6), end: Date.UTC(2026, 4, 8, 6, 38),
  blocks: plan.blocks.map(g => g.map(([n, sets]) => [n, sets.map(([kg, reps, sec]) => [kg, reps, sec, true])])) };
const page = rows => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows } });
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  [prefix + key]: page([plan, { ...plan, id: 'two', name: '가벼운 날', blocks: plan.blocks.slice(1) }]),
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
  shot('history', [snap('list'), tap('월요일 상체 편집'), snap('editor'), tap('취소'), tap('운동 기록')]);
  shot('keyboard', [tap('월요일 상체 시작'), snap('active'), tap('세트 완료'), snap('partner'), tap('세트 완료'),
    snap('rest'), tap('운동 순서'), snap('reorder'), tap('순서 변경 완료'),
    { viewport: { width, height: 480 } }, { fill: { label: '무게 kg', value: '37.5' } }]);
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
shots.push({
  name: 'workout-flow', path: '/workout', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
  initScript: rpc + releases, steps: [
    tap('새 루틴'), fill('루틴 이름', '달빛'), tap('운동 추가'), tap('스쿼트'), tap('스쿼트 세트 추가'),
    tap('스쿼트 1세트 수정'), fill('무게 kg', '32.5'), fill('횟수', '8'), fill('휴식 초', '45'),
    tap('모든 세트에 휴식 적용'), tap('운동 추가'), fill('운동 이름', '별걸음'), tap('추가'),
    tap('별걸음 메뉴'), tap('슈퍼세트로 묶기'), tap('스쿼트'), tap('저장'),
    tap('달빛 시작'), tap('세트 완료'), tap('세트 완료'), tap('휴식 15초 늘리기'), tap('완료 취소'),
    tap('세트 완료'), tap('건너뛰기'), tap('스쿼트 메뉴'), tap('세트 순서'),
    tap('2세트 · 맨몸 · –회 · 45초 위로'), tap('순서 변경 완료'), fill('무게 kg', '35'),
    tap('세트 완료'), tap('마치기'), tap('루틴에도 반영'), tap('달빛 기록 열기'),
    tap('스쿼트 1세트 수정'), fill('횟수', '7'), tap('완료'), tap('저장'), tap('루틴'), tap('달빛 편집'),
  ],
});

export default shots;
