import { listKindSteps } from './quick-add-shots.mjs';
import assert from 'node:assert/strict';
import { CHECK_ONLY_TAG } from '../../../../packages/shared/taskKind.ts';
import { unclaimedCopy } from '../../src/features/widget/unclaimedCopy.ts';
import { createFixtures, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';
import { instrument } from './task-run-shots.mjs';

const base = { path: '/', storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
  initScript: rpc + releases, viewport: { width: 360, height: 780 } };
const tap = label => ({ click: { label } });
const start = tap('위에서부터 시작');
const fixture = createFixtures().tasks.slice(2, 6);
const tag = '00000000-0000-4000-8006-000000000097';
const setup = (all = false, seconds = 600) => db => {
  db.habits = [];
  db.focusSessions = [];
  db.tasks = db.tasks.slice(2, 6);
  db.tags.push({ ...db.tags[0], id: tag, name: CHECK_ONLY_TAG });
  db.taskTags = db.tasks.filter((_, i) => all || i === 0 || i === 2)
    .map(t => ({ user_id: USER_ID, tag_id: tag, task_id: t.id }));
  const [meeting, focus, errand, second] = db.tasks;
  Object.assign(meeting, { title: '치과 예약', duration_minutes: null, recurrence_rule: null,
    due_at: new Date(Date.now() + seconds * 1000).toISOString() });
  Object.assign(focus, { title: '발표 준비', recurrence_rule: null });
  errand.title = '치약 사기';
  Object.assign(second, { title: '독서', parent_task_id: null, due_at: errand.due_at, all_day: true });
};
const verify = count => ({ measure: async page => {
  assert.equal(await page.locator('[aria-label$=" 집중 시작"]').count(), count);
  assert.ok(!(await page.locator('body').innerText()).includes(CHECK_ONLY_TAG));
} });
// Two adds saved by app 3.6.0, without an owner.
const queueKey = 'dayframe-widget-pending-adds';
const old = ['a', 'b'].map(id => ({ id, text: '비밀 ' + id, defaultDate: 'today', priority: null, at: '2026-12-20T01:00:00.000Z' }));
const queue = check => ({ measure: async page => check(JSON.parse(await page.evaluate(key => localStorage.getItem(key), queueKey) ?? '[]')) });
const asked = { measure: page => page.getByText(unclaimedCopy.left(2)).waitFor({ timeout: 3000 }) }; // the action shares the line
const unclaimed = { ...base.storage, [queueKey]: JSON.stringify(old) };
const cases = [
  { name: 'unclaimed', storage: unclaimed, steps: [asked, { rejectText: '비밀' }, { snap: 'row' },
    { click: { text: unclaimedCopy.open } }, { expectText: unclaimedCopy.title }, { rejectText: '비밀' }, { snap: 'sheet' },
    { measure: page => page.getByRole('button', { name: unclaimedCopy.add, exact: true }).click() }, { rejectText: unclaimedCopy.left(2) },
    queue(items => assert.deepEqual(items, old.map(item => ({ ...item, owner: USER_ID }))))] },
  { name: 'unclaimed-discard', storage: unclaimed, steps: [{ click: { text: unclaimedCopy.open } },
    { click: { text: unclaimedCopy.discard } }, queue(items => assert.deepEqual(items, [])),
    { click: { text: unclaimedCopy.undo } }, asked, queue(items => assert.deepEqual(items, old))] },
  { name: 'list-override', storage: { ...base.storage, ...listKindSteps.storage }, steps: listKindSteps.steps },
  { name: 'mixed', steps: [{ expectText: '약속 · 체크' }, verify(2)] },
  { name: 'checks', prepare: setup(true), steps: [verify(0), { rejectText: '위에서부터 시작' }] },
  { name: 'detail', path: '/task/' + fixture[0].id, steps: [{ expectText: '체크만' }, { rejectText: '집중 시작' }] },
  { name: 'quick', steps: [tap('할 일 빠른 추가'), { fill: { label: '할 일 입력', value: '오늘 저녁 7시 치과 예약' } },
    { measure: async page => assert.equal(await page.getByRole('radio', { name: '체크만' }).getAttribute('aria-checked'), 'true') }] },
  { name: 'strip', steps: [start, { expectText: '건너뛰기' }] },
  { name: 'pause', prepare: setup(false, 8), steps: [start, { measure: async page => {
    await page.getByText('약속 시간이에요', { exact: true }).waitFor({ timeout: 12000 });
    const run = await page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-task-run-v1')));
    const visible = await page.locator('[aria-label$=" 집중 시작"]').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('aria-label').replace(/ 집중 시작$/, '')));
    const titles = new Map([[fixture[1].id, '발표 준비'], [fixture[3].id, '독서']]);
    assert.deepEqual(run.steps.map(step => titles.get(step.id)), visible);
    assert.equal(run.steps.length, 2);
    assert.equal(run.pausedAlerts.length, 1);
  } }] },
  { name: 'selection', steps: [{ hold: { text: '치약 사기' } }] },
];
export default [
  ...[360, 320].flatMap(width => cases.map(shot => ({ ...base, prepare: setup(), ...shot,
    name: 'kind-' + shot.name + '-' + width, viewport: { width, height: 780 },
    initScript: base.initScript + (width === 320 ? largeText : '') }))),
  { ...base, name: 'kind-resumed', prepare: setup(false, 8), steps: [
    start, { measure: page => page.getByText('약속 시간이에요', { exact: true }).waitFor({ timeout: 12000 }) },
    tap('완료'), tap('이어서 시작'), { expectText: '일시정지' }, { rejectText: '약속 시간이에요' },
  ] },
  { ...base, name: 'kind-render', prepare: setup(), initScript: base.initScript + ';(' + instrument.toString() + ')();',
    steps: [start, { measure: async page => {
      const read = () => page.evaluate(() => window.probe());
      const before = await read();
      await page.waitForTimeout(10000);
      const after = await read();
      console.log('TaskRow, TaskRunProvider, deadlines, 1s intervals, queue builds', before, after);
      assert.ok(before[0] >= 4 && before[1] > 0);
      assert.equal(after[0], before[0]);
      assert.ok(before[4] > 0);
      assert.equal(after[4], before[4]);
      assert.equal(after[2], 1);
      assert.equal(after[3], 0);
      await page.getByLabel('연속 집중 종료', { exact: true }).click();
      await page.waitForTimeout(1200);
      const stopped = await read();
      console.log('after stop', stopped);
      assert.equal(stopped[2], 0);
    } }] },
];
