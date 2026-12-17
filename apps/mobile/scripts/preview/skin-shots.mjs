// Fictional products in a synthetic account only.
import { USER_ID } from './fixtures.mjs';
import { largeText, rpc } from './record-preview.mjs';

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
      { bullets: ['보라색 병부터'] }, steps('별사탕 폼', '달그늘 로션', '밤하늘 크림'), { paragraph: '뚜껑 확인' },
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
const am = tap('아침');
const pm = tap('저녁');
const snap = snap => ({ snap });
const screens = [
  ['empty', []],
  ['exercise', [am, snap('morning'), tap('오늘 운동'), tap('운동 전 1. 바람꽃 미스트'), snap('top'),
    tap('운동 후 1. 숲별 에센스'), tap('아침 루틴 1. 솜별 워터')]],
  ['week', [pm, tap('1. 별사탕 폼'), snap('evening'), tap('일주일')]],
  ['grid', [am, tap('구름섬 목록'), { scroll: 10000 }]],
  ['table', [am, tap('바구니 목록'), { scroll: 10000 }]],
  ['edit', [tap('루틴 편집'), snap('top'), { scroll: 540 }]],
];
export default [360, 320].flatMap(width => [false, true].flatMap(large => screens.map(([name, steps]) => ({
  name: 'skin-' + width + (large ? '-large-' : '-') + name, path: '/skin', viewport: { width, height: 780 },
  storage: name === 'empty' ? {} : storage, steps, deviceScaleFactor: 1, initScript: rpc + (large ? largeText : ''),
}))));
