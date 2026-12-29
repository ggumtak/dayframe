// The focus timer itself on a clock moved by hand: pause and resume, the break after a set, ending early, and a restart
// while a set is paused or after it has run out. Then the buttons of Android's notification and pill, tapped while the app
// was closed and answered once it is open again.
import assert from 'node:assert/strict';
import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const min = 60_000;
let db;
const base = {
  now: MORNING, path: '/focus', viewport: { width: 390, height: 844 }, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
  prepare(next) {
    db = next;
    db.focusSessions = [];
  },
};
const check = measure => ({ measure });
const rest = ms => new Promise(done => setTimeout(done, ms));
const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const breakNow = page => stored(page, 'dayframe-focus-rest-v1');
const mod = page => stored(page, 'dayframe-focus-session-mod');
const visible = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const press = async (page, label) => {
  await visible(page, label).last().click({ timeout: 5000 });
  await rest(700);
};
const see = (page, text) => page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 6000 });
const pass = async (page, minutes) => {
  await page.clock.fastForward(Math.round(minutes * min));
  await rest(1300);
};
/** The app is not running for `minutes`: a plain file of the same site is open instead. */
const closed = async (page, minutes) => {
  const home = page.url();
  await page.goto(new URL('/metadata.json', home).href);
  await page.clock.fastForward(Math.round(minutes * min));
  await page.goto(home);
  await page.waitForFunction(() => document.body.innerText.trim().length > 0);
  await rest(2500);
};
/** Android's side of the timer: it hands out a kept tap once, to the session it was meant for (PendingAction.kt). */
const phone = `(() => {
  window.told = [];
  const module = { show: ({ session }) => window.told.push(session), dismiss: () => window.told.push('dismiss'), addListener: (_, answer) => { window.answer = answer; return { remove() {} }; }, takeAction: session => {
    const kept = JSON.parse(localStorage.getItem('test-tap'));
    if (kept?.session !== session) return null;
    localStorage.removeItem('test-tap');
    return { action: kept.action, at: kept.at };
  } };
  const modules = window.ExpoDomWebView?.expoModulesProxy ?? {};
  window.ExpoDomWebView = { expoModulesProxy: { ...modules, DayframeFocusLiveNotification: module } };
})();`;
/** Closed for `away` minutes, a button is tapped, and the app opens `late` seconds after. Returns when it was tapped. */
const tapped = async (page, action, away, late, disk = {}) => {
  const home = page.url();
  await page.goto(new URL('/metadata.json', home).href);
  await page.clock.fastForward(Math.round(away * min));
  const at = await page.evaluate(([action, session, disk]) => {
    // `{ cache: null }`: the saved lists were lost.
    if (disk.cache === null) for (const key of Object.keys(localStorage)) if (key.startsWith('dayframe-query-cache')) localStorage.removeItem(key);
    delete disk.cache;
    for (const [key, value] of Object.entries(disk)) localStorage.setItem(key, JSON.stringify(value));
    const at = Date.now();
    localStorage.setItem('test-tap', JSON.stringify({ action, session, at }));
    return at;
  }, [action, db.focusSessions[0].id, disk]);
  await page.clock.fastForward(late * 1000);
  await page.goto(home);
  await page.waitForFunction(() => document.body.innerText.trim().length > 0);
  await rest(2500);
  return at;
};
const openList = url => (url.includes('/tasks_with_kind') && url.includes('completed_at=is.null')) || (url.includes('/v1/tasks?') && url.includes('state=open'));
/** The list of open tasks cannot be read until this is undone. */
const noList = async page => {
  const refuse = route => (openList(route.request().url()) ? route.abort() : route.fallback());
  await page.route('**/*', refuse);
  return () => page.unroute('**/*', refuse);
};
/** What the app asks the server to complete. */
const completions = page => {
  const sent = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/complete')) sent.push({ id: r.url().split('/').at(-2), ...r.postDataJSON() }); });
  return sent;
};
const fixtures = createFixtures();
const [one, two] = fixtures.tasks.filter(t => !t.completed_at && !t.parent_task_id && !t.recurrence_rule && t.due_at && Date.parse(t.due_at) < MORNING + 14 * 60 * min);
const daily = fixtures.tasks.find(t => t.recurrence_rule === 'FREQ=DAILY' && Date.parse(t.due_at) < MORNING + 14 * 60 * min);
const task = t => db.tasks.find(item => item.id === t.id);
const session = '00000000-0000-4000-8006-000000000901', ticked = '00000000-0000-4000-8004-000000000902';
/** A set begun ten minutes ago for `linked`, on the first screen, and the pill over it. */
const onTask = linked => ({ ...base, path: '/', initScript: base.initScript + phone, prepare(next) {
  base.prepare(next);
  const at = new Date(MORNING - 10 * min).toISOString();
  db.focusSessions = [{ id: session, user_id: USER_ID, task_id: linked.id, habit_id: null, status: 'running',
    started_at: at, created_at: at, ended_at: null, planned_seconds: 1500 }];
} });
/** What the app told Android to show since it was opened: a session, or to take it down. */
const told = page => page.evaluate(() => window.told);
const reconnect = async page => {
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); });
  await rest(2500);
};
const reopened = async page => {
  await page.reload();
  await rest(2500);
};
const sets = () => db.focusSessions.map(s => s.status).reverse();
const net = s => (Date.parse(s.ended_at) - Date.parse(s.started_at)) / 1000;
/** Clicks take real seconds too, so an early end is a few seconds over the minutes passed. */
const near = (seconds, minutes, slack = 25) =>
  assert.ok(seconds >= minutes * 60 && seconds <= minutes * 60 + slack, `${seconds}s recorded for ${minutes} min`);
const start = async page => {
  await press(page, '집중 시작');
  assert.deepEqual(sets(), ['running']);
};
const today = async page => {
  await page.getByRole('tab', { name: '할 일', exact: true }).last().click({ timeout: 4000 });
  await rest(700);
};
/** The stop of the pill over other apps. Inside the app there is no pill: the other tabs show no timer at all. */
const endOverApps = async page => {
  await today(page);
  assert.equal(await page.getByRole('button', { name: /집중 (일시정지|이어하기)|버튼 펼치기/ }).filter({ visible: true }).count(), 0);
  await page.evaluate(() => window.answer({ action: 'cancel' }));
  await rest(700);
};

export default [
  { ...base, name: 'timer-pause-resume-end', steps: [check(async page => {
    await start(page);
    await pass(page, 10);
    await press(page, '일시정지');
    await pass(page, 30);
    assert.deepEqual(sets(), ['running']);
    await press(page, '이어하기');
    const { pausedMs } = await mod(page);
    near(pausedMs / 1000, 30);
    await pass(page, 14);
    assert.deepEqual(sets(), ['running']);
    assert.equal(await breakNow(page), null);
    await pass(page, 1.1);
    assert.deepEqual(sets(), ['completed']);
    const [done] = db.focusSessions;
    assert.equal(net(done), 1500);
    // The break counts from the end of the set, not from when the app noticed.
    assert.equal((await breakNow(page)).endsAt, Date.parse(done.started_at) + pausedMs + 30 * min);
    await visible(page, '휴식 건너뛰기').first().waitFor({ timeout: 4000 });
  })] },
  { ...base, name: 'timer-break-starts-next', steps: [check(async page => {
    await start(page);
    await pass(page, 25.02);
    const { endsAt } = await breakNow(page);
    await pass(page, 4);
    assert.deepEqual(sets(), ['completed']);
    await pass(page, 1);
    assert.deepEqual(sets(), ['completed', 'running']);
    assert.equal(await breakNow(page), null);
    const late = Date.parse(db.focusSessions[0].started_at) - endsAt;
    assert.ok(late >= 0 && late < 5000, late + ' ms after the break');
    await visible(page, '일시정지').first().waitFor({ timeout: 4000 });
    await pass(page, 25);
    assert.deepEqual(sets(), ['completed', 'completed']);
    assert.equal(net(db.focusSessions[0]), 1500);
  })] },
  { ...base, name: 'timer-end-break', steps: [check(async page => {
    await start(page);
    await pass(page, 25.02);
    await pass(page, 2);
    await visible(page, '휴식 건너뛰기').first().click({ timeout: 5000 });
    await rest(700);
    assert.equal(await breakNow(page), null);
    await pass(page, 40);
    assert.deepEqual(sets(), ['completed']);
  })] },
  // Ended on the pill over other apps: no break after it.
  { ...base, name: 'timer-stop-resumed', initScript: base.initScript + phone, steps: [check(async page => {
    await start(page);
    await pass(page, 3);
    await press(page, '일시정지');
    await pass(page, 12);
    await press(page, '이어하기');
    await pass(page, 2);
    await endOverApps(page);
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 5);
    assert.equal(await breakNow(page), null);
    assert.equal(await mod(page), null);
  })] },
  { ...base, name: 'timer-stop-while-paused', initScript: base.initScript + phone, steps: [check(async page => {
    await start(page);
    await pass(page, 3);
    await press(page, '일시정지');
    await pass(page, 12);
    await endOverApps(page);
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 3);
  })] },
  // 완료 on the 집중 tab, past the half: recorded without a question, and the break begins.
  { ...base, name: 'timer-complete-early', steps: [check(async page => {
    await start(page);
    await pass(page, 15);
    await press(page, '일시정지');
    await pass(page, 20);
    await press(page, '이어하기');
    await press(page, '완료');
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 15);
    assert.ok(await breakNow(page));
  })] },
  // The same from the ⋯ menu, running and paused: recorded, with no break and no next set.
  ...[false, true].map(paused => ({ ...base, name: 'timer-menu-end' + (paused ? '-paused' : ''), steps: [check(async page => {
    await start(page);
    await pass(page, 3);
    if (paused) { await press(page, '일시정지'); await pass(page, 12); }
    await press(page, '더 보기');
  }), { snap: 'menu' }, check(async page => {
    await page.getByText('기록하고 끝내기', { exact: true }).last().click({ timeout: 4000 });
    await rest(700);
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 3);
    assert.equal(await breakNow(page), null);
    await pass(page, 40);
    assert.deepEqual(sets(), ['completed']);
  })] })),
  // A linked habit is checked in and the set ends, in one tap.
  { ...onTask(one), name: 'timer-menu-habit', path: '/focus', prepare(next) {
    onTask(one).prepare(next);
    const habit = db.habits.find(h => !h.archived_at && h.cadence === 'daily' && h.target_count === 1);
    Object.assign(db.focusSessions[0], { task_id: null, habit_id: habit.id });
    db.habitLogs = db.habitLogs.filter(log => log.habit_id !== habit.id);
  }, steps: [check(async page => {
    const { habit_id: habit } = db.focusSessions[0];
    await press(page, '더 보기');
    await page.getByText('습관 완료', { exact: true }).last().click({ timeout: 4000 });
    await rest(1200);
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 10);
    assert.deepEqual(db.habitLogs.filter(log => log.habit_id === habit).map(log => log.status), ['completed']);
    assert.equal(await breakNow(page), null);
  })] },
  { ...base, name: 'timer-stop-under-minute', initScript: base.initScript + phone, steps: [check(async page => {
    await start(page);
    await pass(page, 0.4);
    await press(page, '일시정지');
    await pass(page, 12);
    await endOverApps(page);
    await see(page, '1분 미만 집중은 기록되지 않아요.');
    assert.deepEqual(sets(), ['cancelled']);
    assert.equal(await breakNow(page), null);
  })] },
  { ...base, name: 'timer-reload-paused', steps: [check(async page => {
    await start(page);
    await pass(page, 10);
    await press(page, '일시정지');
    const before = await mod(page);
    await page.reload();
    await visible(page, '이어하기').first().waitFor({ timeout: 8000 });
    assert.deepEqual(await mod(page), before);
    // Closed for longer than what was left of the set: a paused one does not run out.
    await closed(page, 60);
    await visible(page, '이어하기').first().waitFor({ timeout: 8000 });
    assert.deepEqual(await mod(page), before);
    assert.deepEqual(sets(), ['running']);
    await press(page, '이어하기');
    await pass(page, 14);
    assert.deepEqual(sets(), ['running']);
    await pass(page, 1.1);
    assert.deepEqual(sets(), ['completed']);
    assert.equal(net(db.focusSessions[0]), 1500);
    assert.ok(await breakNow(page));
  })] },
  // [minutes closed, statuses after, whether a break is on]. A set, a break of 5 minutes, and half an hour of grace.
  ...[[18, ['completed'], true], [25, ['completed', 'running'], false], [120, ['completed'], false]].map(([away, after, resting]) => ({
    ...base, name: 'timer-reload-ended-' + away, steps: [check(async page => {
      await start(page);
      await pass(page, 5);
      await press(page, '일시정지');
      await pass(page, 7);
      await press(page, '이어하기');
      await pass(page, 4);
      const { pausedMs } = await mod(page);
      await closed(page, away);
      assert.deepEqual(sets(), after);
      const first = db.focusSessions.at(-1);
      assert.equal(net(first), 1500);
      const pause = await breakNow(page);
      assert.equal(!!pause, resting);
      if (resting) assert.equal(pause.endsAt, Date.parse(first.started_at) + pausedMs + 30 * min);
      const count = db.focusSessions.length;
      await page.reload();
      await rest(2500);
      assert.equal(db.focusSessions.length, count);
      assert.deepEqual(sets(), after);
    })],
  })),
  // 끝내기 on the notification, answered 40 seconds later: the break counts from the tap, like the set.
  { ...base, name: 'timer-late-stop-break', initScript: base.initScript + phone, steps: [check(async page => {
    await start(page);
    const at = await tapped(page, 'stop', 12, 40);
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 12);
    assert.equal((await breakNow(page)).endsAt, at + 5 * min);
    await visible(page, '휴식 건너뛰기').first().waitFor({ timeout: 4000 });
    await pass(page, 4.5);
    assert.deepEqual(sets(), ['completed', 'running']);
  })] },
  // A break of one minute is over by then: as when it ends while the app is closed, the next set starts, or none does.
  ...[[true, ['completed', 'running']], [false, ['completed']]].map(([auto, after]) => ({
    ...base, name: 'timer-late-stop-over' + (auto ? '' : '-manual'), initScript: base.initScript + phone,
    storage: { ...base.storage, 'dayframe-focus-prefs': JSON.stringify({ shortBreakMinutes: 1, autoNextFocus: auto }) },
    steps: [check(async page => {
      await start(page);
      await tapped(page, 'stop', 12, 90);
      assert.deepEqual(sets(), after);
      assert.equal(await breakNow(page), null);
      await pass(page, 3);
      assert.deepEqual(sets(), after);
    })],
  })),
  // 완료 on the pill with no list of tasks to be had: the set is saved, and the task is checked off once the list is there,
  // also when the app was closed again before that.
  ...[['one-off', one], ['repeating', daily]].map(([kind, linked]) => ({ ...onTask(linked), name: 'timer-late-done-' + kind, steps: [check(async page => {
    const due = task(linked).due_at, sent = completions(page), back = await noList(page);
    const at = await tapped(page, 'complete', 3, 20, { cache: null });
    assert.deepEqual(sets(), ['completed']);
    near(net(db.focusSessions[0]), 13);
    assert.equal(await breakNow(page), null);
    await closed(page, 30);
    assert.deepEqual([sent.length, task(linked).completed_at, task(linked).due_at], [0, null, due]);
    await back();
    await reopened(page);
    assert.deepEqual(sent.map(c => [c.id, Date.parse(c.completed_at)]), [[linked.id, at]]);
    const after = { ...task(linked) };
    assert.ok(linked === daily ? Date.parse(after.due_at) === Date.parse(due) + 24 * 60 * min : after.completed_at);
    await reopened(page);
    assert.equal(sent.length, 1);
    assert.deepEqual(task(linked), after);
    assert.deepEqual(sets(), ['completed']);
  })] })),
  // A repeating checklist whose checked subtasks are read only after its tap: they are open again for the next round, both
  // with no saved list and with one, where the task itself is checked off at once.
  ...[['checklist', { cache: null }], ['checklist-listed', {}]].map(([kind, disk]) => ({
    ...onTask(daily), name: 'timer-late-done-' + kind,
    prepare(next) {
      onTask(daily).prepare(next);
      const at = new Date(MORNING - 60 * min).toISOString();
      const step = { ...fixtures.tasks.find(t => t.parent_task_id && !t.completed_at), parent_task_id: daily.id, updated_at: at };
      db.tasks.push({ ...step, id: ticked, title: '물 챙기기', completed_at: at }, { ...step, id: ticked.replace(/2$/, '3'), title: '수건 챙기기' });
    },
    steps: [check(async page => {
      const due = task(daily).due_at, sent = completions(page);
      let release = () => {};
      const slow = new Promise(done => { release = done; });
      await page.route('**/*', async route => {
        const url = route.request().url();
        if ((url.includes('/tasks_with_kind') && url.includes('completed_at=not.is.null')) || (url.includes('/v1/tasks?') && url.includes('state=completed'))) await slow;
        await route.fallback();
      });
      const back = disk.cache === null && await noList(page);
      await tapped(page, 'complete', 3, 20, disk);
      if (back) {
        await back();
        await reopened(page);
      }
      const first = sent.length;
      release();
      await rest(1500);
      assert.equal(first, disk.cache === null ? 0 : 1, 'sent before the checked ones are known: ' + first);
      assert.deepEqual(sent.map(c => c.id), [daily.id]);
      assert.equal(Date.parse(task(daily).due_at), Date.parse(due) + 24 * 60 * min, 'not at its next day');
      assert.equal(task({ id: ticked }).completed_at, null, 'still checked');
      await visible(page, '실행 취소').first().click({ timeout: 4000 });
      await rest(2500);
      assert.equal(Date.parse(task(daily).due_at), Date.parse(due), 'not undone');
      assert.ok(task({ id: ticked }).completed_at);
    })],
  })),
  // Finished or changed elsewhere meanwhile: a repeating task already stands at its next day, which must stay open.
  { ...onTask(daily), name: 'timer-late-done-elsewhere', steps: [check(async page => {
    const sent = completions(page), back = await noList(page);
    await tapped(page, 'complete', 3, 20, { cache: null });
    const next = new Date(Date.parse(task(daily).due_at) + 24 * 60 * min).toISOString();
    Object.assign(task(daily), { due_at: next, updated_at: new Date(MORNING + 4 * min).toISOString() });
    await back();
    await reopened(page);
    await reopened(page);
    assert.deepEqual([sent.length, task(daily).due_at], [0, next]);
  })] },
  // The task belongs to a run of one after another: it goes on to the next one, which waits for its own start.
  { ...onTask(one), name: 'timer-late-done-run', steps: [check(async page => {
    const sent = completions(page), back = await noList(page);
    const steps = [one, two].map(t => ({ id: t.id, due: t.due_at }));
    await tapped(page, 'complete', 3, 20, { cache: null,
      'dayframe-task-run-v1': { owner: USER_ID, date: new Date(MORNING + 9 * 60 * min).toISOString().slice(0, 10), steps, index: 0, session } });
    await back();
    await reopened(page);
    assert.deepEqual(sent.map(c => c.id), [one.id]);
    assert.ok(task(one).completed_at && !task(two).completed_at);
    const run = await stored(page, 'dayframe-task-run-v1');
    assert.deepEqual([run.index, run.session], [1, null]);
    assert.deepEqual(sets(), ['completed']);
  })] },
  // The notification an earlier run left up goes once the server says that nothing runs, and not a moment before.
  { ...onTask(one), name: 'timer-left-over', steps: [check(async page => {
    Object.assign(db.focusSessions[0], { status: 'completed', ended_at: new Date(MORNING).toISOString() });
    await reopened(page);
    const refuse = route => (route.request().url().includes('focus') ? route.abort() : route.fallback());
    await page.route('**/*', refuse);
    await reopened(page);
    assert.deepEqual(await told(page), []);
    await page.unroute('**/*', refuse);
    await pass(page, 2);
    await reconnect(page);
    assert.deepEqual(await told(page), ['dismiss']);
    await pass(page, 2);
    await reconnect(page);
    assert.deepEqual(await told(page), ['dismiss']);
  })] },
  // Begun by a widget with the app closed: the saved list does not know it, the server does.
  { ...onTask(one), name: 'timer-left-widget', prepare(next) { base.prepare(next); }, steps: [check(async page => {
    const at = new Date(MORNING).toISOString();
    db.focusSessions = [{ id: session, user_id: USER_ID, task_id: null, habit_id: null, status: 'running', started_at: at, created_at: at,
      ended_at: null, planned_seconds: 1500 }];
    await pass(page, 2);
    await reopened(page);
    const seen = await told(page);
    assert.ok(seen.length && seen.every(item => item === session), seen.join());
  })] },
  // Begun without the server, and its place in the saved list lost: what waits to be sent keeps it up.
  { ...onTask(one), name: 'timer-left-unsent', path: '/focus', prepare(next) { base.prepare(next); }, steps: [check(async page => {
    const refuse = route => (route.request().method() === 'POST' && route.request().url().includes('/focus') ? route.abort() : route.fallback());
    await page.route('**/*', refuse);
    await visible(page, '집중 시작').last().click({ timeout: 5000 });
    await rest(2500);
    assert.deepEqual(sets(), []);
    const home = page.url();
    await page.goto(new URL('/metadata.json', home).href);
    const waiting = await page.evaluate(() => {
      const row = JSON.parse(localStorage.getItem('dayframe-query-cache'));
      row.clientState.queries = row.clientState.queries.filter(query => query.queryKey[0] !== 'focus-sessions');
      localStorage.setItem('dayframe-query-cache', JSON.stringify(row));
      return row.clientState.mutations.length;
    });
    assert.equal(waiting, 1);
    await page.goto(home);
    await rest(4000);
    assert.deepEqual(await told(page), []);
    await page.unroute('**/*', refuse);
    await pass(page, 2);
    await reopened(page);
    assert.deepEqual(sets(), ['running']);
    const seen = await told(page);
    assert.ok(seen.length && seen.every(item => item === db.focusSessions[0].id), seen.join());
  })] },
];
