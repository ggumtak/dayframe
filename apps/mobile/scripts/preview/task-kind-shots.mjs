import { listKindSteps } from './quick-add-shots.mjs';
import assert from 'node:assert/strict';
import { CHECK_ONLY_TAG } from '../../../../packages/shared/taskKind.ts';
import { unsentCopy } from '../../src/features/settings/signOutCheck.ts';
import { kindCopy } from '../../src/features/tasks/taskKindCopy.ts';
import { unclaimedCopy } from '../../src/features/widget/unclaimedCopy.ts';
import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';
import { instrument } from './task-run-shots.mjs';

const now = MORNING;
const base = { now, path: '/', storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
  initScript: rpc + releases, viewport: { width: 360, height: 780 } };
const tap = label => ({ click: { label } });
const start = tap('차례로 시작');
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
    due_at: new Date(now + seconds * 1000).toISOString() });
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
/** The button says how many it takes where the title counts fewer. Read aloud, it also says how many are 간단 체크. */
const moveAll = (checks, text) => ({ measure: page =>
  page.getByLabel(kindCopy.moveAll(4, checks), { exact: true }).getByText(text, { exact: true }).first().waitFor({ timeout: 3000 }) });
// Yesterday's rows: the first `checks` of them 간단 체크.
const overdue = checks => db => {
  setup()(db);
  db.tasks.forEach(task => Object.assign(task, { due_at: new Date(now - 864e5).toISOString(), all_day: true, parent_task_id: null }));
  db.taskTags = db.tasks.slice(0, checks).map(t => ({ user_id: USER_ID, tag_id: tag, task_id: t.id }));
};
const open = path => ({ measure: page => page.evaluate(to => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); }, path) });
const left = (waiting, rejected, unreadable = false) => ({ waiting: Array(waiting).fill('w'), rejected: Array(rejected).fill('r'), unreadable });
const signOut = left => [{ click: { label: '로그아웃', position: { x: 40, y: 10 } } }, { measure: page => page.getByRole('button', { name: '로그아웃', exact: true }).last().click() },
  { measure: page => page.getByText(unsentCopy.title(left)).waitFor({ timeout: 12000 }) },
  { measure: async page => assert.ok((await page.locator('body').innerText()).includes(unsentCopy.message(left).split('\n')[0])) }];
const mine = [{ ...old[0], owner: USER_ID }, old[1], { ...old[0], id: 'c', owner: USER_ID, created: true }];
const cases = [
  { name: 'overdue-mixed', prepare: overdue(2), steps: [moveAll(2, '4개 모두 오늘로')] },
  { name: 'overdue-checks', prepare: overdue(4), steps: [moveAll(4, '모두 오늘로')] },
  { name: 'signout-widget', path: '/settings/account', storage: { ...base.storage, [queueKey]: JSON.stringify(mine) },
    steps: signOut(left(1, 0)) },
  // Lines the server refuses, then a sign-out in the same visit.
  { name: 'signout-rejected', steps: [
    { measure: page => page.route(url => url.pathname.endsWith('/tasks'), route => route.request().method() !== 'POST' ? route.fallback()
      : route.fulfill({ status: 400, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: { code: 'INVALID_INPUT', message: '' } } })) },
    tap('할 일 빠른 추가'), { fill: { label: '할 일 입력', value: '치약 사기\n비누 사기' } }, tap('할 일 추가'), { wait: 1500 },
    open('/settings/account'), { wait: 800 },
    ...signOut(left(0, 2))] },
  // Typed while the second sheet is open: asked again.
  { name: 'signout-grown', path: '/settings/account', storage: { ...base.storage, [queueKey]: JSON.stringify(mine) },
    steps: [...signOut(left(1, 0)),
      { measure: page => page.evaluate(([key, items]) => localStorage.setItem(key, items), [queueKey, JSON.stringify([...mine, { ...mine[0], id: 'd' }])]) },
      { click: { text: unsentCopy.confirm } },
      { measure: page => page.getByText(unsentCopy.title(left(2, 0))).waitFor({ timeout: 5000 }) }] },
  // The longest sheet: something waiting and a queue that cannot be read. The write gets no answer.
  { name: 'signout-both', path: '/', storage: { ...base.storage, [queueKey]: '[{"id":"cut' }, steps: [
    { measure: page => page.route(url => url.pathname.endsWith('/tasks'), route => route.request().method() === 'POST' ? undefined : route.fallback()) },
    ...[tap('할 일 빠른 추가'), { fill: { label: '할 일 입력', value: '치약 사기' } }, tap('할 일 추가'), { wait: 500 }, open('/settings/account'), { wait: 800 },
      ...signOut(left(1, 0, true)), { wait: 800 }].map(step => ({ ...step, noSettle: true }))] },
  // Looking at the first sheet keeps the undo. Confirming it ends the undo, so the delete is sent (no answer here) and counted.
  { name: 'signout-delete', path: '/task/' + fixture[3].id, steps: [
    { measure: page => page.route(url => url.pathname.includes('/tasks/'), route => route.request().method() === 'DELETE' ? undefined : route.fallback()) },
    ...[tap('더 보기'), { wait: 300 }, { click: { text: '할 일 삭제' } }, { wait: 200 }, open('/settings/account'), { wait: 500 },
      // At 320 dp with large text the page scrolls, and the undo covers the lower half of its last button.
      { measure: page => page.getByLabel('로그아웃').last().click({ position: { x: 40, y: 10 }, timeout: 3000 }) }, { wait: 300 },
      // Outside the sheet: the undo covers its cancel button.
      { measure: page => page.mouse.click(20, 60) }, { wait: 300 },
      { measure: page => page.getByText('실행 취소').waitFor({ timeout: 1000 }) },
      ...signOut(left(1, 0)), { wait: 500 }].map(step => ({ ...step, noSettle: true }))] },
  // Leaving the screen while a write is still being sent, or opening another on top of it, keeps the account signed in.
  ...[['left', open('/')], ['covered', { press: '/' }]].map(([name, leave]) => ({ name: 'signout-' + name, steps: [
    { measure: page => page.route(url => url.pathname.endsWith('/tasks'), route => route.request().method() === 'POST' ? undefined : route.fallback()) },
    ...[tap('할 일 빠른 추가'), { fill: { label: '할 일 입력', value: '치약 사기' } }, tap('할 일 추가'), { wait: 500 }, open('/settings/account'), { wait: 800 },
      tap('로그아웃'), { measure: page => page.getByRole('button', { name: '로그아웃', exact: true }).last().click() }, { wait: 800 }, leave,
      { measure: async page => {
        await page.getByText(unsentCopy.stayed).waitFor({ timeout: 12000 });
        assert.equal(await page.evaluate(() => localStorage.getItem('dayframe-account')), USER_ID);
      } }].map(step => ({ ...step, noSettle: true }))] })),
  { name: 'signout-unreadable', path: '/settings/account', storage: { ...base.storage, [queueKey]: '[{"id":"cut' },
    steps: signOut(left(0, 0, true)) },
  { name: 'unclaimed', storage: unclaimed, steps: [asked, { rejectText: '비밀' }, { snap: 'row' },
    { click: { text: unclaimedCopy.open } }, { expectText: unclaimedCopy.title }, { rejectText: '비밀' }, { snap: 'sheet' },
    { measure: page => page.getByRole('button', { name: unclaimedCopy.add, exact: true }).click() }, { rejectText: unclaimedCopy.left(2) },
    queue(items => assert.deepEqual(items, old.map(item => ({ ...item, owner: USER_ID }))))] },
  { name: 'unclaimed-discard', storage: unclaimed, steps: [{ click: { text: unclaimedCopy.open } },
    { measure: page => page.getByRole('button', { name: unclaimedCopy.discard, exact: true }).last().click({ timeout: 5000 }) }, queue(items => assert.deepEqual(items, [])),
    { click: { text: unclaimedCopy.undo } }, asked, queue(items => assert.deepEqual(items, old))] },
  { name: 'list-override', storage: { ...base.storage, ...listKindSteps.storage }, steps: listKindSteps.steps },
  { name: 'mixed', steps: [{ expectText: '약속 · 간단 체크' }, verify(2)] },
  { name: 'checks', prepare: setup(true), steps: [verify(0), { rejectText: '차례로 시작' }] },
  { name: 'detail', path: '/task/' + fixture[0].id, steps: [{ expectText: '간단 체크' }, { rejectText: '집중 시작' }] },
  { name: 'quick', steps: [tap('할 일 빠른 추가'), { fill: { label: '할 일 입력', value: '오늘 저녁 7시 치과 예약' } }, tap('더 많은 설정'),
    { measure: async page => assert.equal(await page.getByRole('radio', { name: '간단 체크' }).getAttribute('aria-checked'), 'true') }] },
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
    tap('완료'), tap(kindCopy.resume), { expectText: '일시정지' }, { rejectText: '약속 시간이에요' },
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
      await page.getByLabel('연속 집중 끝내기', { exact: true }).click();
      await page.waitForTimeout(1200);
      const stopped = await read();
      console.log('after stop', stopped);
      assert.equal(stopped[2], 0);
    } }] },
];
