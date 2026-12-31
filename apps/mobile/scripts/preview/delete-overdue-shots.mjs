// 지난 할 일: 모두 완료 and 모두 삭제 at one tap, 선택 삭제 in a sheet, their undo, and the size of every touch area. Run light and dark:
//   node scripts/preview/run.mjs --shots scripts/preview/delete-overdue-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { CHECK_ONLY_TAG } from '../../../../packages/shared/taskKind.ts';
import { overdueDeleteCopy as copy } from '../../src/features/tasks/overdueDeleteCopy.ts';
import { kindCopy } from '../../src/features/tasks/taskKindCopy.ts';
import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const base = {
  path: '/', now: MORNING, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const day = 86_400_000;
const [REPORT, DENTIST] = createFixtures().tasks.map(task => task.title);
const PLANT = '화분 물 주기', ENDED = '끝난 강의 복습', NOTES = '회의록 정리';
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
/** One more, 간단 체크: it shows in the card of 약속 · 간단 체크, and 모두 오늘로 takes it too. */
const elsewhere = db => {
  mixed(db);
  const errand = row(db, 6, '치약 사기'), tag = '00000000-0000-4000-8006-000000000097';
  db.tasks.push(errand);
  db.tags.push({ ...db.tags[0], id: tag, name: CHECK_ONLY_TAG });
  db.taskTags.push({ user_id: USER_ID, tag_id: tag, task_id: errand.id });
};
const many = db => { for (let i = 0; i < 97; i++) db.tasks.push({ ...row(db, 1, '밀린 일 ' + (i + 1)), id: '00000000-0000-4000-8098-' + String(i).padStart(12, '0') }); };
const ended = db => row(db, 5, ENDED, { ...repeats, recurrence_rule: 'FREQ=DAILY;UNTIL=20200101T000000Z' });

const named = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const says = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
const shows = async (page, title, there) => assert.equal(
  await page.getByLabel(title + ' 완료', { exact: true }).filter({ visible: true }).count() > 0, there, title + (there ? ' is gone' : ' is still there'));
const run = (...steps) => steps.map(measure => ({ measure }));
const unfold = count => ({ click: { label: `지난 할 일 ${count}개 펼치기` } });
const undo = page => page.getByText('실행 취소', { exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
const box = (page, title) => page.getByRole('checkbox', { name: title }).filter({ visible: true }).last();
const later = (page, ms) => page.waitForTimeout(Math.max(0, page.tapped + ms - Date.now()));
/** What went to the server, kept from before the first tap. */
const watch = page => { page.sent = []; page.on('request', r => { if (!['GET', 'OPTIONS'].includes(r.method()) && r.url().includes('/tasks')) page.sent.push(r.method()); }); };
const deletes = page => page.sent.filter(method => method === 'DELETE').length;

/** The size of the five, the space between them, whether those of one line match, and whether a label is cut or leaves the screen. */
const touch = (moveLabel, spreadLabel, large) => async page => {
  const areas = {};
  let moveText = '';
  for (const [name, label] of [['모두 오늘로', moveLabel], ['여러 날로', spreadLabel], ['선택 삭제', copy.pickLabel], ['모두 완료', moveLabel && /^지난 할 일 \d+개 모두 완료$/], ['모두 삭제', /^지난 할 일 \d+개 모두 삭제$/]]) {
    if (!label) continue;
    const target = page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
    const { r, cut } = await target.evaluate(el => {
      const b = el.getBoundingClientRect();
      return { r: { x: b.x, y: b.y, w: b.width, h: b.height },
        cut: [el, ...el.querySelectorAll('*')].filter(e => !e.closest('[style*="height: 0"]') && getComputedStyle(e).height !== '0px').some(e => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) };
    });
    if (name === '모두 오늘로') moveText = (await target.innerText()).split('\n')[0];
    areas[name] = { l: r.x, t: r.y, r: r.x + r.w, b: r.y + r.h };
    assert.equal(cut, false, name + ' is cut');
    assert.ok(r.x >= 0 && r.x + r.w <= page.viewportSize().width, name + ' leaves the screen');
  }
  const size = a => [Math.round(a.r - a.l), Math.round(a.b - a.t)];
  const gap = (a, b) => Math.round(Math.max(a.l - b.r, b.l - a.r, a.t - b.b, b.t - a.b));
  const all = areas['모두 삭제'], names = Object.keys(areas);
  console.log('\n  touch', page.viewportSize().width + (large ? ' large' : ''), names.map(n => n + ' ' + size(areas[n]).join('x')).join(', '),
    '| gap to 모두 삭제:', names.slice(0, -1).map(n => n + ' ' + gap(areas[n], all)).join(', '));
  assert.ok(size(all)[1] >= 52, 'height');
  const move = areas['모두 오늘로'], twin = areas[moveLabel ? '모두 완료' : '선택 삭제'], oneLine = Math.abs(twin.t - all.t) < 1,
    above = !!move && oneLine && move.b <= twin.t;
  assert.ok((move && !oneLine) || (Math.abs(size(twin)[0] - size(all)[0]) <= 1 && size(twin)[1] === size(all)[1]), 'the halves differ');
  if (move) {
    console.log('  ' + (oneLine && !above ? 'one line' : 'two lines'));
    // Thirds of one line, but for a number in the first; or 모두 삭제 under the others, or 모두 오늘로 over them, as wide as both.
    if (above) assert.ok(Math.abs(move.l - twin.l) <= 1 && Math.abs(move.r - all.r) <= 1, 'the first line is not whole');
    else if (oneLine) assert.ok(size(move)[1] === size(all)[1] && (/^\d+개 모두 오늘로$/.test(moveText) || Math.abs(size(move)[0] - size(all)[0]) <= 1), 'the thirds differ');
    else assert.ok(Math.abs(move.l - all.l) <= 1 && Math.abs(twin.r - all.r) <= 1 && twin.b <= all.t, 'the last line is not whole');
    if (!large && page.viewportSize().width >= 360) assert.ok(oneLine && !above, 'two lines');
  }
  for (const name of names.slice(0, -1)) {
    assert.ok(size(areas[name])[1] >= 44, name + ' is low');
    assert.ok(size(all)[0] * size(all)[1] >= size(areas[name])[0] * size(areas[name])[1] * (name !== '모두 오늘로' ? 0.96 : above ? 0.45 : 0.6), name + ' is larger');
    assert.ok(gap(areas[name], all) >= (areas[name] === twin || areas[name] === move ? 12 : 8), name + ' is too close: ' + gap(areas[name], all));
    for (const other of names) if (other !== name) assert.ok(gap(areas[name], areas[other]) >= 0, name + ' overlaps ' + other);
  }
};
const listTouch = (count, large) => touch(`${count}개 모두 오늘로 옮기기`, '여러 날로 나누기', large);

/** The completions sent, as [title, when]. */
const finished = page => page.done.map(({ id, at }) => [live.tasks.find(t => t.id === id)?.title, at]);
const watchDone = page => { page.done = []; page.on('request', r => { const id = r.method() === 'POST' && /tasks\/([^/]+)\/complete$/.exec(r.url())?.[1]; if (id) page.done.push({ id, at: r.postDataJSON().completed_at }); }); };
const keepLive = db => { mixed(db); live = db; };
const list = [
  // 모두 완료: at once, as of yesterday; the repeat stays with the occurrence of today, and 실행 취소 brings all back as overdue.
  { name: 'od-done', prepare: keepLive, steps: [...run(watch, watchDone), unfold(4), { wait: 500 }, { snap: 'bar' }, ...run(
    page => press(page, copy.completeLabel(4)), page => says(page, copy.completed(4, true)),
    async page => { for (const title of [REPORT, DENTIST, NOTES]) await shows(page, title, false); }, page => shows(page, PLANT, true),
    async page => assert.equal(await page.getByText(/^지난 일/).filter({ visible: true }).count(), 0),
    async page => {
      const sent = finished(page), midnight = new Date(MORNING);
      assert.deepEqual(sent.map(([title]) => title).sort(), [REPORT, DENTIST, NOTES, '녹음 듣기', PLANT].sort());
      for (const [title, at] of sent) assert.ok(Date.parse(at) < MORNING && MORNING - Date.parse(at) < day, title + ' ' + at + ' ' + midnight);
      assert.equal(deletes(page), 0);
    },
  ), { snap: 'toast' }, ...run(undo, page => page.waitForTimeout(900),
    page => named(page, '지난 할 일 4개 접기').waitFor({ timeout: 4000 }),
    async page => { for (const title of [REPORT, DENTIST, NOTES, PLANT]) await shows(page, title, true); },
  ), { snap: 'undone' }] },
  { name: 'od-done-plain', prepare: db => { live = db; }, steps: [...run(watchDone), unfold(2), { wait: 400 }, ...run(
    async page => {
      const { x, y, width, height } = await named(page, copy.completeLabel(2)).boundingBox();
      const at = [x + width / 2, y + height / 2];
      await page.mouse.click(...at);
      await page.waitForTimeout(150);
      await page.mouse.click(...at);
      await page.waitForTimeout(500);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.equal(await page.getByRole('dialog').filter({ visible: true }).count(), 0);
    },
    page => says(page, copy.completed(2, false)), async page => assert.equal(page.done.length, 2),
  ), { snap: 'toast' }] },
  { name: 'od-done-upcoming', path: '/upcoming', prepare: keepLive, steps: [...run(watchDone, page => press(page, copy.completeLabel(4)),
    page => says(page, copy.completed(4, true)), page => shows(page, NOTES, false)), { snap: 'toast' }, ...run(
    undo, page => page.waitForTimeout(900), page => shows(page, NOTES, true))] },
  { name: 'od-done-320', viewport: { width: 320, height: 800 }, prepare: keepLive, steps: [unfold(4), { wait: 400 }, ...run(
    page => press(page, copy.completeLabel(4)), page => says(page, copy.completed(4, true)),
    async page => assert.ok(await page.getByText(copy.completed(4, true), { exact: true }).filter({ visible: true }).last().evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'the toast is cut'),
  ), { snap: 'toast' }] },
  // One tap: gone at once, nothing sent until the toast closes ten seconds later.
  { name: 'od-all', steps: [...run(watch), unfold(2), { wait: 500 }, { snap: 'bar' }, ...run(
    page => { page.tapped = Date.now(); return press(page, copy.allLabel(2)); }, page => says(page, copy.done(2)),
    page => shows(page, REPORT, false), page => shows(page, DENTIST, false),
  ), { snap: 'toast' }, ...run(
    async page => { await later(page, 8500); await says(page, copy.done(2)); assert.equal(deletes(page), 0); },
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
    page => says(page, copy.done(2)),
    async page => assert.deepEqual(page.sent, []),
  )] },
  { name: 'od-all-mixed', prepare: mixed, steps: [...run(watch), unfold(4), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(4)), page => says(page, copy.done(3, 1)), page => shows(page, NOTES, false),
  ), { snap: 'toast' }, ...run(undo, page => page.waitForTimeout(700),
    async page => { for (const title of [REPORT, DENTIST, NOTES, PLANT]) await shows(page, title, true); },
    async page => assert.equal(deletes(page), 0))] },
  // The longest message, on the narrowest screen: what was left is not cut off.
  { name: 'od-all-left', viewport: { width: 320, height: 800 }, prepare: db => { mixed(db); db.tasks.push(ended(db)); }, steps: [unfold(5), { wait: 400 }, ...run(
    page => press(page, copy.allLabel(5)), page => says(page, copy.done(3, 1) + ' ' + copy.kept(1)), page => shows(page, ENDED, true),
  ), { snap: 'toast' }, ...run(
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
    page => says(page, copy.done(1) + ' ' + copy.kept(1)), page => shows(page, REPORT, false), page => shows(page, ARRIVED, true),
  )] },
  // In the open sheet a row whose task changed elsewhere is disabled and unticked, and the number goes down.
  { name: 'od-pick-changed', prepare: db => { live = db; db.tasks.push(row(db, 1, NOTES)); }, steps: [...run(watch), unfold(3), { wait: 500 }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(3)),
    async page => {
      Object.assign(live.tasks.find(task => task.title === NOTES), repeats);
      await named(page, DENTIST + ' 완료').evaluate(el => el.click());
      await says(page, copy.confirm(1));
      for (const title of [NOTES, DENTIST]) assert.deepEqual([await box(page, title).getAttribute('aria-disabled'), await box(page, title).getAttribute('aria-checked')], ['true', 'false']);
      // The toast of the finished one lies over the button for a while.
      await page.getByText('실행 취소', { exact: true }).filter({ visible: true }).first().waitFor({ state: 'hidden', timeout: 8000 });
    },
  ), { snap: 'changed' }, ...run(
    page => page.getByText(copy.confirm(1), { exact: true }).last().click(),
    page => says(page, copy.done(1)), page => shows(page, REPORT, false), page => shows(page, NOTES, true),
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
  { name: 'od-upcoming-folded', path: '/upcoming', prepare: mixed, steps: [{ click: { label: '지난 할 일 4개 접기' } }, { wait: 500 }, ...run(
    page => shows(page, NOTES, false), page => says(page, copy.all),
    async page => assert.ok((await named(page, '지난 할 일 4개 펼치기').innerText()).includes('4')),
  )] },
  // Multi-select has its own delete: 모두 완료 and the two deletes of 지난 일 are gone until it ends.
  { name: 'od-select', prepare: mixed, steps: [unfold(4), { wait: 400 }, ...run(
    page => says(page, copy.all), page => press(page, '더 보기'), page => press(page, '여러 개 선택'),
    async page => {
      for (const text of [copy.complete, copy.all, copy.pick]) assert.equal(await page.getByText(text, { exact: true }).filter({ visible: true }).count(), 0, text);
      await named(page, '4개 모두 오늘로 옮기기').waitFor({ timeout: 2000 });
    },
  ), { snap: 'bar' }, ...run(
    page => press(page, '여러 날로 나누기'), page => says(page, '여러 날로 나누기'),
    async page => assert.equal(await page.getByText(copy.all, { exact: true }).filter({ visible: true }).count(), 0),
  )] },
  // Closing deletes nothing, and the timetable reaches both through 여러 날로 나누기.
  { name: 'od-timetable', prepare: mixed, steps: [...run(watch), { click: { label: '시간표 보기' } }, { wait: 500 }, ...run(
    page => page.getByLabel(/지난 (할 )?일 4/).filter({ visible: true }).first().click({ timeout: 4000 }), page => says(page, copy.all),
    touch(null, null, false),
  ), { snap: 'plan' }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(4)),
  ), { snap: 'pick' }, ...run(
    page => page.keyboard.press('Escape'), page => page.waitForTimeout(400), page => says(page, '여러 날로 나누기'),
    page => press(page, copy.allLabel(4)), page => says(page, copy.done(3, 1)), async page => assert.equal(deletes(page), 0),
  )] },
  // More moves than the section shows: the button says how many before the tap.
  { name: 'od-elsewhere', prepare: elsewhere, steps: [unfold(4), { wait: 400 }, ...run(page => named(page, kindCopy.moveAll(5, 1)).getByText('5개 모두 오늘로', { exact: true }).first().waitFor({ timeout: 4000 }),
    touch(kindCopy.moveAll(5, 1), '여러 날로 나누기')), { snap: 'bar' }, ...run(
    page => press(page, kindCopy.moveAll(5, 1)), page => says(page, kindCopy.moved(5)), page => shows(page, NOTES, true))] },
  { name: 'od-many', viewport: { width: 320, height: 800 }, prepare: db => { elsewhere(db); many(db); }, steps: [unfold(101), { wait: 600 }, ...run(
    touch(kindCopy.moveAll(102, 1), '여러 날로 나누기')), { snap: 'bar' }] },
  { name: 'od-upcoming', path: '/upcoming', prepare: mixed, steps: [...run(watch,
    touch('지난 할 일 모두 오늘로 옮기기', '지난 할 일 여러 날로 나누기')), { snap: 'bar' }, ...run(
    page => press(page, copy.pickLabel), page => says(page, copy.confirm(4)), page => page.keyboard.press('Escape'), page => page.waitForTimeout(400),
    page => press(page, copy.allLabel(4)), page => says(page, copy.done(3, 1)),
  ), { snap: 'toast' }, ...run(undo, page => page.waitForTimeout(600), page => shows(page, NOTES, true))] },
];

export default [
  ...list.map(shot => ({ ...base, ...shot })),
  ...[[320, false], [360, false], [412, false], [320, true], [360, true], [412, true]].flatMap(([width, large]) => {
    const size = { ...base, viewport: { width, height: 800 }, initScript: base.initScript + (large ? largeText : ''), prepare: mixed };
    const name = width + (large ? '-large' : '');
    return [
      { ...size, name: 'od-bar-' + name, steps: [unfold(4), { wait: 500 }, ...run(listTouch(4, large))] },
      { ...size, name: 'od-elsewhere-' + name, prepare: elsewhere, steps: [unfold(4), { wait: 500 }, ...run(touch(kindCopy.moveAll(5, 1), '여러 날로 나누기', large))] },
      { ...size, name: 'od-sheet-' + name, steps: [unfold(4), { wait: 400 }, ...run(page => press(page, copy.pickLabel))] },
      { ...size, name: 'od-plan-' + name, steps: [unfold(4), { wait: 400 }, ...run(page => press(page, '여러 날로 나누기'), touch(null, null, large))] },
      { ...size, name: 'od-upcoming-' + name, path: '/upcoming', steps: run(touch('지난 할 일 모두 오늘로 옮기기', '지난 할 일 여러 날로 나누기', large)) },
    ];
  }),
];
