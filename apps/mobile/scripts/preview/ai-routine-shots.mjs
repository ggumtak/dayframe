// 에일리: break ideas, own run lengths and an app for one subject, applied and undone.
import assert from 'node:assert/strict';
import { ids, USER_ID } from './fixtures.mjs';
import { saveKey } from './ai-shots.mjs';
import { rpc } from './record-preview.mjs';

const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  'dayframe-break-ideas-v1': JSON.stringify([{ id: 'water', text: '물 한 잔' }]), 'dayframe-routine-durations-v1': JSON.stringify([90]),
  'dayframe-habit-meta-v1': JSON.stringify({ [ids.detailHabit]: { app: 'com.example.books', appLabel: '책방' } }),
};
const state = (page) => page.evaluate(() => {
  const read = (key) => JSON.parse(localStorage.getItem(key) ?? '[]');
  return { ideas: read('dayframe-break-ideas-v1').map((item) => item.text), lengths: read('dayframe-routine-durations-v1'),
    apps: read('dayframe-pomodoro-rotations-v1').flatMap((group) => group.items.map((item) => item.app ?? '')) };
});
const shot = (name, viewport) => ({ name, path: '/assistant', viewport, storage, initScript: rpc, steps: [
  ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '쉬는 시간이랑 루틴 시간, 앱 연결 정리해 줘' } },
  { click: { label: '자유 부탁' } }, { wait: 800 }, { expectText: '모든 습관에서 선택 가능' }, { snap: 'preview' }, { measure: async (page) => assert.match(await page.locator('body').innerText(), /단어 외우기 책방 연결/) },
  { click: { label: '선택한 5개 확인 후 적용' } }, { wait: 500 }, { snap: 'confirm' }, { click: { label: '삭제하고 적용' } }, { expectText: '5개 반영했습니다.' }, { snap: 'applied' },
  { measure: async (page) => assert.deepEqual(await state(page), { ideas: ['창밖 보기'], lengths: [40], apps: ['com.example.books', ''] }) },
  { click: { text: '실행 취소' } }, { wait: 800 },
  { measure: async (page) => assert.deepEqual(await state(page), { ideas: ['물 한 잔'], lengths: [90], apps: [] }) },
] });

export default [shot('ai-routine-360', { width: 360, height: 780 }), shot('ai-routine-320', { width: 320, height: 720 })];
