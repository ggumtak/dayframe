// 에일리: one focus record, one workout record, the workout routines and the skincare routine, applied and undone.
import assert from 'node:assert/strict';
import { saveKey } from './ai-shots.mjs';
import { USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const account = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
const row = (base) => JSON.stringify({ version: 1, revision: 1, base });
const paper = { id: 'paper', name: '종이행성', start: 0, end: 0, blocks: [[['종이별 돌리기', [['10', '10', 60, false], ['10', '8', 60, false]]]]] };
const gym = 'local/workout-v1/' + USER_ID + '/dayframe-workout-v1', month = gym + '-' + new Date().toISOString().slice(0, 7);
const at = Date.now() - 3_600_000;
const document = { title: '구름섬의 하루', week: Array(7).fill(['a', 'c']), routines: [
  { id: 'a', title: '🌤 구름섬', blocks: [{ steps: [{ id: 's1', text: '솜별 워터' }, { id: 's2', text: '구름콩 젤' }] }, { bullets: ['다 쓴 통은 바구니로'] }] },
  { id: 'c', title: '🌷 꽃구름', blocks: [{ steps: [{ id: 's3', text: '솜별 워터' }, { id: 's4', text: '꽃구름 밤' }] }] },
], exercise: { title: '운동하는 날', before: [{ steps: [{ id: 's5', text: '폼' }] }], after: [{ steps: [{ id: 's6', text: '폼' }] }] } };
const skin = 'local/skin-v1/' + USER_ID + '/dayframe-skin-v1';
const stored = (key) => (page) => page.evaluate((k) => { const row = JSON.parse(localStorage.getItem(k)); return row.pending ?? row.base; }, key);
const views = [[360, 780], [320, 720]];

const start = (area) => [...saveKey(), { click: { label: '자유 부탁' } }, ...(area ? [{ click: { label: '자료' } }, { click: { label: area } }] : []),
  { fill: { label: '자유 부탁 메시지', value: '기록이랑 루틴 고쳐 줘' } }, { click: { label: '보내기' } }, { wait: 900 }];
const undo = [{ click: { text: '실행 취소' } }, { wait: 800 }];

export default views.flatMap(([width, height]) => [
  { name: 'ai-focus-delete-' + width, path: '/assistant', viewport: { width, height }, steps: [...start(), { expectText: '삭제하면 완전히 지워져 되돌릴 수 없고, 이 시간도 그날과 그 주의 집중 합계에서 빠져요. 할 일과 습관 기록은 그대로 남아요.' }, { snap: 'card' },
    { click: { label: '선택한 1개 삭제 확인' } }, { wait: 500 }, { snap: 'confirm' }, { click: { label: '삭제' } }, { wait: 700 }, { rejectText: '실행 취소' }, { snap: 'done' }] },
  { name: 'ai-skin-edit-' + width, path: '/assistant', viewport: { width, height }, initScript: rpc + releases,
    storage: { ...account, [skin]: row({ version: 1, document, copies: [] }) }, steps: [...start('피부'), { snap: 'card' },
      { click: { label: '선택한 6개 적용' } }, { wait: 700 }, { snap: 'done' },
      { measure: async (page) => { const { document: d } = await stored(skin)(page); assert.deepEqual(d.week[2], ['c', 'c']); assert.equal(d.routines[1].blocks[0].steps.length, 1); } },
      ...undo, { measure: async (page) => assert.deepEqual((await stored(skin)(page)).document, document) }, { snap: 'undone' }] },
  { name: 'ai-workout-edit-' + width, path: '/assistant', viewport: { width, height }, initScript: rpc + releases,
    storage: { ...account, [gym]: row({ version: 1, rows: [paper] }), [month]: row({ version: 1, rows: [{ ...paper, id: 'log', start: at, end: at + 60_000 }] }) },
    steps: [...start('운동'), { snap: 'card' }, { click: { label: '선택한 3개 확인 후 적용' } }, { wait: 500 }, { snap: 'confirm' },
      { click: { label: '삭제하고 적용' } }, { wait: 700 }, { snap: 'done' },
      { measure: async (page) => assert.deepEqual((await stored(month)(page)).rows, [{ id: 'log', deleted: true }]) }, ...undo,
      { measure: async (page) => { assert.equal((await stored(month)(page)).rows[0].name, '종이행성'); assert.deepEqual((await stored(gym)(page)).rows[0], paper); } }, { snap: 'undone' }] },
]);
