// Fictional products in a synthetic account only.
import { USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

let id = 0;
const steps = (...lines) => ({ steps: lines.map(text => ({ id: 'step-' + ++id, text })) });
const document = {
  title: '구름섬의 하루', subtitle: '여름 편', intro: [{ bullets: ['별 모양 병은 작은 서랍에'] }],
  routines: [
    { id: 'a', title: '🌤 구름섬', subtitle: '파란 바구니', blocks: [
      steps('솜별 워터', '구름콩 젤'), { paragraph: '초록 별 스티커 쪽은 제외' },
      steps('달토끼 무스'), { bullets: ['다 쓴 통은 바구니로'] },
    ] },
    { id: 'b', title: '🌙 달의 정원', blocks: [
      { bullets: ['보라색 병부터'] }, steps('별사탕 폼\n둥근 거품으로', '달그늘 로션', '밤하늘 크림'), { paragraph: '뚜껑 확인' },
    ] },
    { id: 'c', title: '🌷 꽃구름', blocks: [steps('솜별 워터', '꽃구름 밤')] },
  ],
  week: Array.from({ length: 7 }, (_, i) => [i === 6 ? 'c' : 'a', 'b']),
  exercise: { title: '🌿 운동하는 날', before: [steps('바람꽃 미스트')], after: [steps('숲별 에센스'), { paragraph: '파우치에 담기' }] },
  alternative: { id: 'order', title: '다른 순서', blocks: [{ table: [['순서', '낮', '밤'], ['1', '구름콩', '달그늘']] }] },
  references: [{ id: 'grid', title: '구름섬 목록', blocks: [{ table: [
    ['이름', '모양', '색상', '위치', '표시'],
    ['바람꽃', '세모', '보라색', '바구니', '별'],
    ['구름콩', '동그라미', '하늘색', '선반', '달'],
    ['달토끼', '네모', '초록색', '서랍', '해'],
    ['솜별', '세모', '파란색', '파우치', '구름'],
    ['숲별', '네모', '노란색', '선반', '꽃'],
    ['별사탕', '동그라미', '흰색', '서랍', '새'],
    ['해무리', '세모', '보라색', '바구니', '달'],
    ['달그늘', '네모', '회색', '파우치', '별'],
    ['꽃구름', '세모', '노란색', '서랍', '구름'],
    ['은하수', '동그라미', '흰색', '선반', '달'],
  ] }] }, { id: 'table', title: '바구니 목록', blocks: [{ table: [
    ['이름', '모양', '보관 위치', '메모'],
    ['별사탕 폼', '둥근 보라색 병', '파란 바구니 오른쪽', '별 그림이 있는 흰 뚜껑'],
    ['바람꽃 미스트', '길쭉한 병', '문 옆 선반', '여행 파우치에 쏙 들어가는 작은 크기'],
    ['솜별 워터', '하늘색 통', '두 번째 칸', '달토끼 그림'],
  ] }] }],
  closing: '오늘도 구름섬에서 ☁️',
};
const storage = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  ['local/skin-v1/' + USER_ID + '/dayframe-skin-v1']: JSON.stringify({ version: 1, revision: 1, base: { version: 1, document, copies: [] } }) };
const tap = label => ({ click: { label } });
const section = name => ({ measure: page => page.getByRole('tab', { name, exact: true }).first().click({ timeout: 4000 }) });
const text = text => ({ click: { text } });
const snap = snap => ({ snap });
const simple = [{ expectText: '솜별 워터', noSettle: true }, { expectText: '별사탕 폼', noSettle: true },
  { rejectText: '둥근 거품으로', noSettle: true }, { rejectText: '보라색 병부터', noSettle: true }];
const bottomTab = name => ({ measure: page => page.getByRole('tab', { name, exact: true }).last().click({ timeout: 4000 }) });
const verifyReturn = { measure: async page => {
  const filter = page.getByLabel('출근하는 날 습관 보기', { exact: true });
  // React Native Web omits aria-selected on the chip's button role.
  if (await filter.evaluate(el => el.style.backgroundColor === 'transparent')) throw Error('Day filter reset');
  if (!await page.evaluate(() => window.habitList?.isConnected && window.habitList.scrollTop === window.habitOffset)) {
    throw Error('Habit scroll position changed');
  }
} };
const roundTrip = [
  tap('출근하는 날 습관 보기'), { scroll: 160 }, { measure: async page => {
    await page.evaluate(() => {
      window.habitList = [...document.querySelectorAll('*')].find(el => el.scrollTop > 0);
      if (!window.habitList) throw Error('Expected a scrolled list');
      window.habitOffset = window.habitList.scrollTop;
    });
  } },
  section('피부'), ...simple, { press: 'n' }, { press: 'g' }, { press: 'Shift+n' },
  { measure: page => page.getByRole('tab', { name: '피부', selected: true }).waitFor({ timeout: 3000 }) },
  section('습관'), verifyReturn, { rejectText: '별사탕 폼' },
  section('피부'), bottomTab('집중'), bottomTab('습관'), { rejectText: '별사탕 폼' }, verifyReturn,
];
const scrollReader = { measure: page => page.getByText('자세히', { exact: true }).or(page.getByText('간단히', { exact: true })).first().evaluate(el => {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
      node.scrollTop = node.scrollHeight;
      return;
    }
  }
}) };
const screens = [
  ['draft', '/skin', [
    tap('루틴 편집'), { fill: { label: '전체 제목', value: '달빛 정원' } },
    bottomTab('습관'), { rejectText: '달빛 정원' }, section('피부'),
    { measure: async page => {
      if (await page.getByLabel('전체 제목').inputValue({ timeout: 3000 }) !== '달빛 정원') throw Error('Draft lost');
    } },
  ]],
  ['selection', '/habits', [
    { press: 'v' }, text('물 8잔 마시기'), { expectText: '1개 선택됨' },
    { press: ']' }, ...simple, { press: 'Control+a' }, { measure: page => page.evaluate(() => window.getSelection()?.removeAllRanges()) }, { press: '[' }, { expectText: '1개 선택됨' },
    { press: 'Tab' }, ...simple, { press: 'Tab' }, { expectText: '1개 선택됨' },
  ]],
  ['return', '/habits', roundTrip],
  ['legacy', '/skin', [...simple, bottomTab('집중'), bottomTab('습관'), { rejectText: '별사탕 폼' }]],
  ['readonly', '/habits?section=skin', [{ measure: page => page.getByRole('tab', { name: /^[월화수목금토일]요일$/ }).first().click({ timeout: 4000 }) },
    { expectText: '읽기 전용' }, { measure: async page => {
      if (await page.getByRole('checkbox').count()) throw Error('Another weekday was checkable');
    } }]],
  ['habits', '/habits', [{ expectText: '피부' }, { rejectText: '별사탕 폼' }]],
  ['products', '/habits', [section('피부'), ...simple]],
  ['empty', '/habits?section=skin', [{ expectText: '직접 작성' }]],
  ['protected', '/habits?section=skin', [{ expectText: '다시 시도' }, text('다시 시도'), { rejectText: '직접 작성' }]],
  ['details', '/skin', [...simple, text('자세히'), { expectText: '보라색 병부터' }]],
  ['exercise', '/habits?section=skin', [tap('오늘 운동'), tap('운동 전 1. 바람꽃 미스트'), snap('top'),
    tap('운동 후 1. 숲별 에센스'), tap('아침 루틴 1. 솜별 워터')]],
  ['week', '/habits?section=skin', [tap('저녁 1. 별사탕 폼'), snap('evening'), text('일주일')]],
  ['grid', '/skin', [text('자세히'), tap('구름섬 목록'), scrollReader]],
  ['table', '/skin', [text('자세히'), tap('바구니 목록'), scrollReader]],
  ['edit', '/skin', [tap('루틴 편집'), snap('top'), { scroll: 540 }]],
];
const broken = { ...storage, ['local/skin-v1/' + USER_ID + '/dayframe-skin-v1']: '{' };
const views = [360, 320].flatMap(width => [false, true].flatMap(large => screens.filter(([name]) =>
  (width === 360 && !large) || !['draft', 'selection', 'return', 'legacy'].includes(name)
).map(([name, path, steps]) => ({
  name: 'skin-' + width + (large ? '-large-' : '-') + name, path, viewport: { width, height: 780 },
  storage: name === 'empty' ? {} : name === 'protected' ? broken : storage, steps, deviceScaleFactor: 1,
  initScript: rpc + releases + (large ? largeText : ''),
}))));

// A stock bar would mask accidental normalization. Keep the old slot in a custom position.
const order = ['focus', 'skin', 'diary', 'growth', 'habits', 'upcoming', 'inbox', 'workout'];
function startup(name, startupTab, hidden) {
  return {
    name: 'skin-360-' + name, path: '/', viewport: { width: 360, height: 780 }, deviceScaleFactor: 1,
    initScript: rpc + releases,
    storage: { ...storage,
      'dayframe-personal-prefs-v1': JSON.stringify({ startupTab }),
      'dayframe-last-tab-v1': 'skin',
      'dayframe-tab-bar-v1': JSON.stringify({ order, hidden, skinHidden: hidden.includes('skin') }),
    },
    steps: [{ measure: async page => {
      const expected = hidden.includes('habits') ? '/' : '/habits';
      await page.waitForURL(url => url.pathname === expected, { timeout: 5000 });
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-tab-bar-v1')));
      if (stored?.order.join() !== order.join() || stored.hidden.join() !== hidden.join()
        || stored.skinHidden !== hidden.includes('skin')) throw Error('Reading changed legacy preferences');
    } }, { rejectText: '별사탕 폼' }],
  };
}
export default [...views, startup('startup', 'skin', ['skin']), startup('last', 'last', []), startup('fallback', 'last', ['habits'])];
