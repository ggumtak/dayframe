// 상위 할 일로 분리 and 그룹으로 묶기 while the other device writes in the note: before the copy, and before the original is deleted.
// One that got a subtask there meanwhile stays beside its copy.
//   node scripts/preview/run.mjs --shots scripts/preview/copy-note-shots.mjs --out <dir>
import assert from 'node:assert/strict';

import { saveKey } from './ai-shots.mjs';
import { ids, USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const old = '00000000-0000-4000-8004-0000000000aa';
let db;
export default [{
  name: 'copy-note', path: '/task/' + old, initScript: rpc + releases,
  prepare: store => {
    db = store;
    Object.assign(db.tasks.find(task => task.parent_task_id === ids.detailTask && !task.completed_at), { id: old, notes: '우유' });
  },
  steps: [{ measure: async page => {
    const original = db.tasks.find(task => task.id === old), known = new Set(db.tasks.map(task => task.id));
    assert.equal(await page.getByLabel('메모', { exact: true }).inputValue(), '우유');
    const other = notes => Object.assign(original, { notes, updated_at: new Date(Date.now() + 1000).toISOString() });
    other('우유\n달걀');
    await page.getByLabel('메모', { exact: true }).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' 두 개', { delay: 20 });
    await page.getByText('상위 할 일로 분리', { exact: true }).filter({ visible: true }).first().click();
    await page.waitForTimeout(1500);
    const copy = () => db.tasks.find(task => !known.has(task.id));
    assert.deepEqual([copy()?.notes, copy()?.title, copy()?.parent_task_id], ['우유 두 개\n달걀', original.title, null]);
    assert.ok(db.tasks.includes(original), 'the original waits for the toast');
    other('우유 두 개\n달걀\n소금');
  } }, { measure: async page => {
    await page.waitForFunction(() => !document.body.innerText.includes('실행 취소'), undefined, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    assert.ok(!db.tasks.some(task => task.id === old), 'the original is gone');
    assert.equal(db.tasks.find(task => task.notes?.includes('소금'))?.notes, '우유 두 개\n달걀\n소금');
  } }],
}, {
  name: 'copy-kept', path: '/task/' + ids.detailTask, initScript: rpc + releases,
  prepare: store => {
    db = store;
    Object.assign(db.tasks.find(task => task.parent_task_id === ids.detailTask && !task.completed_at),
      { id: old, title: '장보기', due_at: new Date(Date.now() + 864e5).toISOString(), all_day: false });
  },
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, 'dayframe-reminder-overrides': JSON.stringify({ tasks: { [old]: 10 }, habits: {} }) },
  steps: [{ click: { label: '장보기 하위 작업 메뉴' } }, { wait: 500 }, { measure: async page => {
    const known = new Set(db.tasks.map(task => task.id));
    await page.getByText('상위 할 일로 분리', { exact: true }).filter({ visible: true }).first().click();
    await page.waitForTimeout(1500);
    const copy = db.tasks.find(task => !known.has(task.id));
    assert.equal(copy?.title, '장보기');
    assert.equal(await page.getByText('장보기', { exact: true }).filter({ visible: true }).count(), 0, 'hidden while the toast stands');
    db.tasks.push({ ...copy, id: old.replace('aa', 'ab'), title: '우유', parent_task_id: old });
    await page.waitForFunction(() => !document.body.innerText.includes('실행 취소'), undefined, { timeout: 20_000 });
    await page.waitForTimeout(2000);
    assert.ok(db.tasks.some(task => task.id === old), 'the original stays');
    assert.ok(db.tasks.includes(copy));
    await page.getByText('장보기', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
    await page.getByText('원래 항목이 다른 기기에서 바뀌어 함께 남겨 뒀어요.').waitFor({ timeout: 5000 });
    // Only the original rings, with the setting it had.
    const alerts = () => page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-reminder-overrides')).tasks);
    await page.waitForTimeout(1500);
    const now = await alerts();
    assert.deepEqual([now?.[old], now?.[copy.id]], [10, 'off']);
    // Once it is finished the copy takes over, with the same setting.
    await page.getByRole('checkbox', { name: '장보기 완료' }).filter({ visible: true }).first().click();
    await page.waitForTimeout(1500);
    assert.equal((await alerts())[copy.id], 10);
  } }],
}, {
  // Renamed, a subtask finished and split in one answer: the copy has all of it, and the original goes.
  name: 'copy-assistant', path: '/assistant', initScript: rpc + releases,
  prepare: store => {
    db = store;
    const task = db.tasks.find(item => item.parent_task_id === ids.detailTask && !item.completed_at);
    Object.assign(task, { id: old, title: '별사탕' });
    for (const [i, title] of ['구슬', '종이배'].entries()) db.tasks.push({ ...task, id: old.replace('aa', 'b' + i), title, parent_task_id: old, position: i });
  },
  steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '하위 별사탕 이름 바꾸고 구슬 끝내고 떼어 내 줘' } },
    { click: { label: '자유 부탁' } }, { wait: 600 }, { click: { label: '선택한 3개 적용' } }, { wait: 1500 },
    { measure: async page => {
      const copy = db.tasks.find(task => task.title === '주말 별사탕' && task.id !== old);
      assert.equal(copy?.parent_task_id, null);
      assert.deepEqual(db.tasks.filter(task => task.parent_task_id === copy.id).map(task => task.title), ['종이배']);
      await page.waitForFunction(() => !document.body.innerText.includes('실행 취소'), undefined, { timeout: 20_000 });
      await page.waitForTimeout(1500);
      assert.ok(!db.tasks.some(task => task.id === old), 'the original is gone');
    } },
  ],
}, {
  name: 'group-note', path: '/', initScript: rpc + releases,
  prepare: store => { db = store; db.tasks.find(task => task.id === ids.detailTask).notes = '우유'; },
  steps: [
    { drag: { text: '디자인 리뷰 피드백 정리', hold: 800, steps: 0, release: true } }, { expectText: '1개 선택됨' },
    { click: { label: '더 많은 작업' } }, { wait: 500 }, { click: { label: '그룹으로 묶기' } }, { wait: 500 },
    { fill: { label: '새 상위 할 일 이름', value: '새 묶음' } },
    { measure: async page => {
      const original = db.tasks.find(task => task.id === ids.detailTask), known = new Set(db.tasks.map(task => task.id));
      original.notes = '우유\n달걀';
      await page.getByRole('button', { name: '묶기', exact: true }).filter({ visible: true }).first().click();
      await page.waitForTimeout(2000);
      const made = db.tasks.filter(task => !known.has(task.id)), parent = made.find(task => task.title === '새 묶음');
      assert.equal(made.find(task => task.parent_task_id === parent?.id)?.notes, '우유\n달걀');
      original.notes += '\n소금';
    } },
    { measure: async page => {
      await page.waitForFunction(() => !document.body.innerText.includes('실행 취소'), undefined, { timeout: 20_000 });
      await page.waitForTimeout(1500);
      assert.ok(!db.tasks.some(task => task.id === ids.detailTask), 'the original is gone');
      assert.ok(db.tasks.some(task => task.notes === '우유\n달걀\n소금'));
    } },
  ],
}];
