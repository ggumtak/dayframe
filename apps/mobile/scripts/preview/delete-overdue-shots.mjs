// 지난 할 일: 모두 삭제 at one tap, 선택 삭제 in a sheet, their undo, and the size of every touch area. Run light and dark:
//   node scripts/preview/run.mjs --shots scripts/preview/delete-overdue-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { overdueDeleteCopy as copy } from '../../src/features/tasks/overdueDeleteCopy.ts';
import { saveKey } from './ai-shots.mjs';
import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const base = {
  path: '/', now: MORNING, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const day = 86_400_000;
const [REPORT, DENTIST] = createFixtures().tasks.map(task => task.title);
const VITAMIN = '비타민 사 두기', PLANT = '화분 물 주기', ENDED = '끝난 강의 복습', NOTES = '회의록 정리';
const ARRIVED = '새로 온 할 일';
let live;
const row = (db, id, title, extra) => ({ ...db.tasks[0], id: '00000000-0000-4000-8099-00000000000' + id, title, notes: null, priority: 4,
  project_id: null, section_id: null, due_at: new Date(MORNING - 2 * day).toISOString(), ...extra });
const repeats = { recurrence_rule: 'FREQ=DAILY', recurrence_anchor_at: new Date(MORNING - 9 * day).toISOString() };
/** Two one-offs, one of them with two subtasks (one finished), and a repeating one. */
const mixed = db => db.tasks.push(
  row(db, 1, NOTES), row(db, 2, '녹음 듣기', { parent_task_id: '00000000-0000-4000-8099-000000000001', due_at: null }),
  row(db, 3, '참석자 적기', { parent_task_id: '00000000-0000-4000-8099-000000000001', due_at: null, completed_at: new Date(MORNING - day).toISOString() }),
  row(db, 4, PLANT, repeats),
);
const ended = db => row(db, 5, ENDED, { ...repeats, recurrence_rule: 'FREQ=DAILY;UNTIL=20200101T000000Z' });

const named = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const says = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
const shows = async (page, title, there) => assert.equal(
  await page.getByLabel(title + ' 완료', { exact: true }).filter({ visible: true }).count() > 0, there, title + (there ? ' is gone' : ' is still there'));
const run = (...steps) => steps.map(measure => ({ measure }));
const unfold = count => ({ click: { label: `기한 지난 할 일 ${count}개 펼치기` } });
const undo = page => page.getByText('실행 취소', { exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
const box = (page, title) => page.getByRole('checkbox', { name: title }).filter({ visible: true }).last();
const later = (page, ms) => page.waitForTimeout(Math.max(0, page.tapped + ms - Date.now()));
/** What went to the server, kept from before the first tap. */
const watch = page => { page.sent = []; page.on('request', r => { if (!['GET', 'OPTIONS'].includes(r.method()) && r.url().includes('/tasks')) page.sent.push(r.method()); }); };
const deletes = page => page.sent.filter(method => method === 'DELETE').length;

// PILL_HIT in OverdueBar.tsx: hit slop is not part of the page, so it is added here. 모두 삭제 has none.
const HIT = { top: 10, bottom: 4, left: 4, right: 4 };
/** The touch areas of the four, the space between them, and whether a label is cut or leaves the screen. */
const touch = (moveLabel, spreadLabel, large, sheet = false) => async page => {
  const areas = {};
  for (const [name, label] of [['모두 오늘로', moveLabel], ['일정 분산', spreadLabel], ['선택 삭제', copy.pickLabel], ['모두 삭제', /^지난 할 일 \d+개 모두 삭제$/]]) {
    if (!label) continue;
    const target = page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
    const { r, cut } = await target.evaluate(el => {
      const b = el.getBoundingClientRect();
      return { r: { x: b.x, y: b.y, w: b.width, h: b.height },
        cut: [el, ...el.querySelectorAll('*')].some(e => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) };
    });
    const slop = name === '모두 삭제' || (sheet && name === '모두 오늘로') ? { top: 0, bottom: 0, left: 0, right: 0 } : HIT;
    areas[name] = { l: r.x - slop.left, t: r.y - slop.top, r: r.x + r.w + slop.right, b: r.y + r.h + slop.bottom };
    assert.equal(cut, false, name + ' is cut');
    assert.ok(r.x >= 0 && r.x + r.w <= page.viewportSize().width, name + ' leaves the screen');
  }
  const size = a => [Math.round(a.r - a.l), Math.round(a.b - a.t)];
  const gap = (a, b) => Math.round(Math.max(a.l - b.r, b.l - a.r, a.t - b.b, b.t - a.b));
  const all = areas['모두 삭제'], names = Object.keys(areas);
  console.log('\n  touch', page.viewportSize().width + (large ? ' large' : ''), names.map(n => n + ' ' + size(areas[n]).join('x')).join(', '),
    '| gap to 모두 삭제:', names.slice(0, -1).map(n => n + ' ' + gap(areas[n], all)).join(', '));
  assert.ok(size(all)[1] >= 48, 'height');
  for (const name of names.slice(0, -1)) {
    assert.ok(size(all)[0] * size(all)[1] > size(areas[name])[0] * size(areas[name])[1], name + ' is larger');
    assert.ok(gap(areas[name], all) >= (name === '선택 삭제' ? 8 : 12), name + ' is too close: ' + gap(areas[name], all));
    for (const other of names) if (other !== name) assert.ok(gap(areas[name], areas[other]) >= 0, name + ' overlaps ' + other);
  }
};
const listTouch = (count, large) => touch(`${count}개 모두 오늘로 옮기기`, '여러 날에 나누어 배정하기', large);

const list = [
  // One tap: gone at once, nothing sent until the toast closes ten seconds later.
  { name: 'od-all', steps: [...run(watch), unfold(2), { wait: 500 }, { snap: 'bar' }, ...run(
    page => { page.tapped = Date.now(); return press(page, copy.allLabel(2)); }, page => says(page, copy.doneAll(2)),
    page => shows(page, REPORT, false), page => shows(page, DENTIST, false),
  ), { snap: 'toast' }, ...run(
    async page => { await later(page, 8500); await says(page, copy.doneAll(2)); assert.equal(deletes(page), 0); },
    async page => { await later(page, 12_500); assert.equal(deletes(page), 2); },
  )] },
  { name: 'od-all-undo', steps: [...run(watch), unfold(2), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(2)), undo, page => page.waitForTimeout(600),
    page => shows(page, REPORT, true), page => shows(page, DENTIST, true),
    async page => { await page.waitForTimeout(700); assert.equal(deletes(page), 0); },
  )] },
  // The app closed with the toast still up: the deletes are finished on the next start.
  { name: 'od-all-kill', steps: [...run(watch), unfold(2), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(2)),
    async page => { assert.equal(deletes(page), 0); await page.reload(); await page.waitForTimeout(3000); assert.equal(deletes(page), 2); },
    page => shows(page, REPORT, false),
  )] },
  // Whatever moves under the finger, the second tap does nothing.
  { name: 'od-all-double', steps: [...run(watch), unfold(2), { wait: 400 }, ...run(
    async page => {
      const { x, y, width, height } = await named(page, copy.allLabel(2)).boundingBox();
      const at = [x + width / 2, y + height / 2];
      await page.mouse.click(...at);
      await page.waitForTimeout(150);
      await page.mouse.click(...at);
      await page.waitForTimeout(400);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.equal(await page.getByRole('dialog').filter({ visible: true }).count(), 0);
    },
    page => says(page, copy.doneAll(2)),
    async page => assert.deepEqual(page.sent, []),
  )] },
  { name: 'od-all-mixed', prepare: mixed, steps: [...run(watch), unfold(4), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(4)), page => says(page, copy.done(3, 1)), page => shows(page, NOTES, false),
  ), { snap: 'toast' }, ...run(undo, page => page.waitForTimeout(700),
    async page => { for (const title of [REPORT, DENTIST, NOTES, PLANT]) await shows(page, title, true); },
    async page => assert.equal(deletes(page), 0))] },
  // The longest message, on the narrowest screen: what was left is not cut off.
  { name: 'od-all-left', viewport: { width: 320, height: 800 }, prepare: db => { mixed(db); db.tasks.push(ended(db)); }, steps: [unfold(5), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(5)), page => says(page, copy.done(3, 1) + ' · ' + copy.kept(1)), page => shows(page, ENDED, true),
    async page => assert.ok(await page.getByText(copy.kept(1), { exact: false }).filter({ visible: true }).last().evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'the toast is cut'),
  )] },
  { name: 'od-all-undatable', prepare: db => { db.tasks = [...db.tasks.slice(2), ended(db)]; }, steps: [unfold(1), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(1)), page => says(page, copy.kept(1)), page => shows(page, ENDED, true),
  )] },
  { name: 'od-pick', prepare: db => { mixed(db); db.tasks.push(ended(db)); }, steps: [...run(watch), unfold(5), { wait: 400 }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(4)),
    async page => {
      assert.equal(await box(page, PLANT).getAttribute('aria-checked'), 'true');
      assert.equal(await box(page, ENDED).getAttribute('aria-checked'), 'false');
      assert.equal(await box(page, ENDED).getAttribute('aria-disabled'), 'true');
      await box(page, ENDED).getByText(copy.keptRow, { exact: true }).waitFor({ timeout: 2000 });
      await box(page, NOTES + ', ').getByText(new RegExp(copy.subtasks(2))).waitFor({ timeout: 2000 });
    },
  ), { snap: 'open' }, ...run(
    page => box(page, DENTIST).click(), page => says(page, copy.confirm(3)),
  ), { snap: 'unticked' }, ...run(
    page => page.getByText(copy.selectAll, { exact: true }).last().click(), page => says(page, copy.confirm(4)),
    page => page.getByText(copy.selectNone, { exact: true }).last().click(), page => says(page, copy.confirm(0)),
  ), { snap: 'none' }, ...run(
    async page => { for (const title of [REPORT, PLANT]) await box(page, title).click(); },
    async page => { await page.getByText(copy.confirm(2), { exact: true }).last().dblclick(); await page.waitForTimeout(700); },
    page => says(page, copy.done(1, 1)), page => shows(page, REPORT, false), page => shows(page, DENTIST, true),
  ), { snap: 'toast' }, ...run(undo, page => page.waitForTimeout(700),
    page => shows(page, REPORT, true), page => shows(page, PLANT, true),
    async page => assert.equal(deletes(page), 0),
  )] },
  // A task that arrives while the finger is down is not deleted: another one is finished meanwhile, which reads the list again.
  { name: 'od-all-arrived', prepare: db => { live = db; }, steps: [...run(watch), unfold(2), { wait: 500 }, ...run(
    async page => {
      const { x, y, width, height } = await named(page, copy.allLabel(2)).boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      live.tasks.push(row(live, 7, ARRIVED));
      await named(page, DENTIST + ' 완료').evaluate(el => el.click());
      await named(page, ARRIVED + ' 완료').waitFor({ timeout: 6000 });
      await page.mouse.up();
    },
    page => says(page, copy.doneAll(1)), page => shows(page, REPORT, false), page => shows(page, ARRIVED, true),
  )] },
  // The same in the sheet: a row that could not go when the finger came down stays, though it could by the time it lifts.
  { name: 'od-pick-held', prepare: db => {
    live = db;
    db.tasks.push(row(db, 1, NOTES), row(db, 6, '매일 녹음', { ...repeats, parent_task_id: '00000000-0000-4000-8099-000000000001', due_at: new Date(MORNING + 3 * day).toISOString() }));
  }, steps: [...run(watch), unfold(3), { wait: 500 }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(2)),
    async page => {
      assert.equal(await box(page, NOTES).getAttribute('aria-disabled'), 'true');
      const { x, y, width, height } = await page.getByRole('button', { name: copy.confirm(2), exact: true }).filter({ visible: true }).last().boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      Object.assign(live.tasks.find(task => task.title === '매일 녹음'), { recurrence_rule: null, recurrence_anchor_at: null });
      await named(page, DENTIST + ' 완료').evaluate(el => el.click());
      for (let i = 0; i < 60 && await box(page, NOTES).getAttribute('aria-disabled') === 'true'; i++) await page.waitForTimeout(100);
      assert.notEqual(await box(page, NOTES).getAttribute('aria-disabled'), 'true');
      // The toast of the finished one lies over the button for a while.
      await page.getByText('실행 취소', { exact: true }).filter({ visible: true }).first().waitFor({ state: 'hidden', timeout: 8000 });
      await page.mouse.up();
    },
    page => says(page, copy.done(1, 0)), page => shows(page, REPORT, false), page => shows(page, NOTES, true),
  )] },
  // Once the sheet starts to close, by Escape or the scrim, its keys and its button do nothing more.
  ...['Escape', 'scrim'].map(way => ({ name: 'od-pick-closing-' + way.toLowerCase(), steps: [...run(watch), unfold(2), { wait: 400 }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(2)),
    async page => {
      if (way === 'Escape') await page.keyboard.press('Escape');
      else await page.mouse.click(200, 40);
      await page.keyboard.press('Control+Enter');
      await page.waitForTimeout(700);
    },
    page => shows(page, REPORT, true), page => shows(page, DENTIST, true), async page => assert.deepEqual(page.sent, []),
  )] })),
  // Folded, the bar still says how many 모두 삭제 takes.
  { name: 'od-upcoming-folded', path: '/upcoming', prepare: mixed, steps: [{ click: { label: '기한 지난 할 일 4개 접기' } }, { wait: 500 }, ...run(
    page => shows(page, NOTES, false), page => says(page, copy.all),
    async page => assert.ok((await named(page, '기한 지난 할 일 4개 펼치기').innerText()).includes('4')),
  )] },
  // Closing deletes nothing, and the timetable reaches both through 일정 분산.
  { name: 'od-timetable', prepare: mixed, steps: [...run(watch), { click: { label: '시간표 보기' } }, { wait: 500 }, ...run(
    page => page.getByLabel(/지난 (할 )?일 4/).filter({ visible: true }).first().click({ timeout: 4000 }), page => says(page, copy.all),
    touch(null, null, false, true),
  ), { snap: 'plan' }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(4)),
  ), { snap: 'pick' }, ...run(
    page => page.keyboard.press('Escape'), page => page.waitForTimeout(400), page => says(page, '일정 분산'),
    page => press(page, copy.allLabel(4)), page => says(page, copy.done(3, 1)), async page => assert.equal(deletes(page), 0),
  )] },
  { name: 'od-upcoming', path: '/upcoming', prepare: mixed, steps: [...run(watch,
    touch('기한 지난 할 일 모두 오늘로 옮기기', '기한 지난 할 일 일정 분산')), { snap: 'bar' }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(4)), page => page.keyboard.press('Escape'), page => page.waitForTimeout(400),
    page => press(page, copy.allLabel(4)), page => says(page, copy.done(3, 1)),
  ), { snap: 'toast' }, ...run(undo, page => page.waitForTimeout(600), page => shows(page, NOTES, true))] },
  { name: 'od-ai', path: '/assistant', prepare: mixed, steps: [...run(watch), ...saveKey(),
    { fill: { label: '무엇을 도와드릴까요?', value: '지난 할 일 다 지워 줘' } }, { click: { label: '자유 부탁' } }, { wait: 800 },
    { expectText: copy.aiTitle }, { expectText: copy.aiDetail }, { snap: 'proposal' },
    { click: { label: '화면 열기' } }, { wait: 500 }, ...run(page => says(page, copy.confirm(4)), async page => assert.deepEqual(page.sent, [])), { snap: 'sheet' },
    ...run(page => page.getByText(copy.confirm(4), { exact: true }).last().click(), page => says(page, copy.done(3, 1)), undo,
      async page => { await page.waitForTimeout(600); assert.equal(deletes(page), 0); }),
  ] },
];

export default [
  ...list.map(shot => ({ ...base, ...shot })),
  ...[[320, false], [360, false], [412, false], [320, true], [360, true], [412, true]].flatMap(([width, large]) => {
    const size = { ...base, viewport: { width, height: 800 }, initScript: base.initScript + (large ? largeText : ''), prepare: mixed };
    const name = width + (large ? '-large' : '');
    return [
      { ...size, name: 'od-bar-' + name, steps: [unfold(4), { wait: 500 }, ...run(listTouch(4, large))] },
      { ...size, name: 'od-sheet-' + name, steps: [unfold(4), { wait: 400 }, ...run(page => press(page, copy.pickLabel))] },
      { ...size, name: 'od-plan-' + name, steps: [unfold(4), { wait: 400 }, ...run(page => press(page, '여러 날에 나누어 배정하기'), touch(null, null, large, true))] },
      { ...size, name: 'od-upcoming-' + name, path: '/upcoming', steps: run(touch('기한 지난 할 일 모두 오늘로 옮기기', '기한 지난 할 일 일정 분산', large)) },
    ];
  }),
];
