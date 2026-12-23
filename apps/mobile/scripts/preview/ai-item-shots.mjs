// 에일리: order of lists and sections, a copied task and a new template, applied and undone.
import assert from 'node:assert/strict';
import { saveKey } from './ai-shots.mjs';

const state = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-checklist-templates') ?? '[]').map((item) => item.title));
const ask = [
  ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '목록이랑 섹션 순서 바꾸고 복제도 해 줘' } },
  { click: { label: '자유 부탁' } }, { wait: 800 }, { expectText: '개인 → 건강 → 나머지 1개 그대로' }, { expectText: '백로그 → 이번 주' },
  { snap: 'preview' },
];
const shot = (name, viewport) => ({ name, path: '/assistant', viewport, steps: [
  ...ask, { click: { label: '선택한 4개 적용' } }, { expectText: '4개 반영했습니다.' }, { snap: 'applied' },
  { measure: async (page) => assert.deepEqual(await state(page), ['주말 청소']) },
  { click: { text: '실행 취소' } }, { wait: 800 },
  { measure: async (page) => assert.deepEqual(await state(page), []) },
] });

export default [shot('ai-items-360', { width: 360, height: 780 }), shot('ai-items-320', { width: 320, height: 720 })];
