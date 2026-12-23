import assert from 'node:assert/strict';
import { Temporal } from '@js-temporal/polyfill';
import { runCopy as run } from '../../src/features/taskRun/copy.ts';
import { pomoCopy as copy } from '../../src/features/tasks/taskPomoCopy.ts';
import { createFixtures, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const plan = { focus: 25, rest: 5, rounds: 3 }, min = 60_000;
const fixtures = createFixtures(), habit = fixtures.habits[0];
const rows = fixtures.tasks.slice(2, 5);
const [a, b] = rows;
// Kept under its owner, like the apps tasks open (features/sync/storage.ts).
const plansKey = 'account-sync/local/' + USER_ID + '/dayframe-task-pomodoro-v1';
const titles = ['기획서 초안 쓰기', '책 읽기', '메모 정리'];
const date = Temporal.Now.plainDateISO(TIME_ZONE).toString();
const tap = label => ({ click: { label } });
const check = measure => ({ measure });
let db;
const base = {
  path: '/', viewport: { width: 360, height: 780 }, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
    [plansKey]: JSON.stringify({ [a.id]: plan }) },
  prepare(next) {
    db = next;
    db.tasks = db.tasks.slice(2, 5).map((t, i) => ({ ...t, title: titles[i], recurrence_rule: null, duration_minutes: 60 }));
    db.habits = [];
    db.focusSessions = [];
  },
};
const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const saved = page => stored(page, 'dayframe-task-run-v1');
const see = (page, text) => page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 6000 });
const press = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).first().click({ timeout: 4000 });
const rest = ms => new Promise(done => setTimeout(done, ms));
/** The page's clock, moved by hand: a whole plan in seconds, from the app's own timers. */
const clockAt = time => check(async page => {
  await page.clock.install({ time: time() });
  await page.reload();
  await rest(2500);
});
const clock = clockAt(() => Date.now());
/** Twenty minutes before the day ends, whatever hour the owner's day starts at (0 in the fixtures). */
const late = clockAt(() => Date.parse(date + 'T23:40:00+09:00'));
const pass = async (page, minutes) => {
  await page.clock.fastForward(minutes * min + 1500);
  await rest(1500);
};
const link = check(async page => {
  await press(page, '할 일이나 습관 연결');
  await page.getByText(titles[0]).filter({ visible: true }).last().click({ timeout: 4000 });
  await see(page, copy.note);
});
/** Opens the first task from the list. */
const openFirst = async page => {
  await page.getByText(titles[0]).filter({ visible: true }).last().click({ timeout: 4000 });
  await rest(1800);
};
const erase = async page => {
  await openFirst(page);
  await press(page, '더 보기');
  await rest(600);
  await page.getByText('할 일 삭제').last().click({ timeout: 4000 });
  await rest(1500);
};
const shown = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).count();
// The system announces breaks by itself while the phone sleeps: what it was last told, in minutes from the set's start.
const banners = `(() => {
  const module = { setBreakBanners: json => { window.banners = JSON.parse(json); }, addListener: () => ({ remove() {} }) };
  const modules = window.ExpoDomWebView?.expoModulesProxy ?? {};
  window.ExpoDomWebView = { expoModulesProxy: { ...modules, DayframeFocusLiveNotification: module } };
})();`;
const rounds = () => db.focusSessions.map(s => [s.task_id, s.planned_seconds, s.status]).reverse();
const set = [a.id, 1500, 'completed'], on = [a.id, 1500, 'running'];
const id = n => '00000000-0000-4000-8006-0000000000' + n;
const session = (n, ago, more = {}) => {
  const at = new Date(Date.now() - ago * min).toISOString();
  return { id: id(n), user_id: USER_ID, task_id: a.id, habit_id: null, status: 'running',
    created_at: at, started_at: at, ended_at: null, planned_seconds: 1500, ...more };
};
const steps = rows.map(t => ({ id: t.id, due: t.due_at }));
const during = (shot, sessions, storage) => ({ ...shot,
  prepare(next) {
    base.prepare(next);
    db.focusSessions = sessions();
  }, storage: { ...base.storage, ...storage } });

const flows = [
  // 집중 tab: every set, both breaks, no break after the last, nothing started after it.
  { ...base, name: 'pomo-focus-chain', path: '/focus', steps: [clock, link, check(async page => {
    await see(page, copy.note);
    await press(page, '집중 시작');
    await rest(1200);
    await see(page, copy.set(1, 3));
    await pass(page, 25);
    assert.deepEqual(rounds(), [set]);
    await pass(page, 5);
    assert.deepEqual(rounds(), [set, on]);
    await see(page, copy.set(2, 3));
    await pass(page, 25);
    await pass(page, 5);
    await see(page, copy.set(3, 3));
    await pass(page, 25);
    assert.deepEqual(rounds(), [set, set, set]);
    assert.equal(await stored(page, 'dayframe-focus-rest-v1').catch(() => null), null);
    await pass(page, 40);
    assert.equal(db.focusSessions.length, 3);
    assert.equal(new Set(db.focusSessions.map(s => s.id)).size, 3);
  })] },
  // Pausing in a set stops its clock and keeps its number.
  { ...base, name: 'pomo-focus-pause', path: '/focus', steps: [clock, link, check(async page => {
    await press(page, '집중 시작');
    await rest(1000);
    await pass(page, 10);
    await press(page, '일시정지');
    await pass(page, 60);
    assert.deepEqual(rounds(), [on]);
    await page.reload();
    await see(page, '일시정지');
    await see(page, copy.set(1, 3));
    await rest(1000);
    assert.deepEqual(rounds(), [on]);
  })] },
  // A round over the end of the day: the sets go on counting, and three are three.
  { ...base, name: 'pomo-day-boundary', path: '/focus', steps: [late, link, check(async page => {
    await press(page, '집중 시작');
    await rest(1200);
    for (const n of [2, 3]) {
      await pass(page, 25);
      await pass(page, 5);
      await see(page, copy.set(n, 3));
    }
    await pass(page, 25);
    await pass(page, 40);
    assert.deepEqual(rounds(), [set, set, set]);
  })] },
  // The run belongs to its day. Over midnight it lets go, and the task's own sets still finish by themselves.
  { ...base, name: 'pomo-run-day-boundary', steps: [late, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await pass(page, 25);
    assert.equal(await saved(page), null);
    await pass(page, 5);
    assert.deepEqual(rounds(), [set, on]);
  })] },
  // A habit's 뽀모도로 keeps its own lengths and sets next to a task that has a plan.
  { ...base, name: 'pomo-habit', path: '/habits',
    storage: { ...base.storage, 'dayframe-habit-meta-v1': JSON.stringify({ [habit.id]: { pomodoro: { focus: 15, rest: 3, rounds: 2 } } }) },
    prepare(next) {
      base.prepare(next);
      db.habits = [{ ...habit }];
      db.habitLogs = [];
    },
    steps: [clock, check(async page => {
      const sets = () => db.focusSessions.map(s => [s.habit_id, s.planned_seconds, s.status]).reverse();
      const done = [habit.id, 900, 'completed'];
      // A link opened before the records are read only links the habit, so it may take a second try.
      for (let i = 0; i < 4 && !db.focusSessions.length; i++) {
        await page.goto(new URL('/focus?autostart=1&habitId=' + habit.id, page.url()).href);
        await rest(3000);
      }
      assert.deepEqual(sets(), [[habit.id, 900, 'running']]);
      await pass(page, 15);
      assert.deepEqual(sets(), [done]);
      await pass(page, 3);
      assert.deepEqual(sets(), [done, [habit.id, 900, 'running']]);
      await pass(page, 15);
      await pass(page, 40);
      assert.deepEqual(sets(), [done, done]);
    })] },
  { ...base, name: 'pomo-focus-skip', path: '/focus', steps: [link, tap(copy.skip), check(async page => {
    assert.equal(await page.getByText(copy.note).filter({ visible: true }).count(), 0);
    await press(page, '집중 시작');
    await rest(1200);
    assert.equal(await page.getByText(copy.set(1, 3)).filter({ visible: true }).count(), 0);
  })] },
  // The run stays on the task through its breaks, over a restart in one, then goes on.
  { ...base, name: 'pomo-run', steps: [clock, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await see(page, copy.set(1, 3));
    await pass(page, 25);
    await see(page, copy.resting(2, 3));
    const before = await saved(page);
    assert.equal(before.index, 0);
    await page.reload();
    await see(page, copy.resting(2, 3));
    assert.deepEqual(await saved(page), before);
    await press(page, copy.startNow);
    await rest(1500);
    assert.deepEqual(rounds(), [set, on]);
    assert.equal(db.focusSessions[0].id, before.session);
    await see(page, copy.set(2, 3));
    await pass(page, 25);
    await pass(page, 5);
    await see(page, copy.set(3, 3));
    await pass(page, 25);
    await see(page, run.next);
    assert.equal((await saved(page)).index, 1);
    assert.deepEqual(rounds(), [set, set, set]);
    await press(page, run.next);
    await rest(1500);
    assert.deepEqual(rounds().at(-1), [b.id, 3600, 'running']);
  })] },
  { ...base, name: 'pomo-run-next', steps: [clock, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await pass(page, 25);
    await press(page, copy.nextTask);
    await rest(1500);
    assert.equal((await saved(page)).index, 1);
    assert.deepEqual(rounds(), [set, [b.id, 3600, 'running']]);
    await pass(page, 6);
    assert.equal(db.focusSessions.length, 2);
  })] },
  { ...base, name: 'pomo-run-end', steps: [clock, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await pass(page, 25);
    await press(page, run.end);
    await rest(1000);
    assert.equal(await saved(page), null);
    await pass(page, 40);
    assert.deepEqual(rounds(), [set]);
  })] },
  // Three minutes, then another task: the minutes are recorded, and the set is still to be done.
  { ...base, name: 'pomo-switch', steps: [clock, check(async page => {
    const go = async title => {
      await page.getByRole('tab', { name: '할 일', exact: true }).last().click({ timeout: 4000 });
      await rest(500);
      await press(page, run.focus(title));
      await rest(1200);
    };
    const move = async () => {
      await page.getByText('전환', { exact: false }).filter({ visible: true }).last().click({ timeout: 4000 });
      await rest(1500);
    };
    await go(titles[0]);
    assert.deepEqual(rounds(), [on]);
    await pass(page, 3);
    await go(titles[1]);
    await move();
    assert.deepEqual(rounds(), [set, [b.id, 3600, 'running']], JSON.stringify(rounds()));
    assert.ok(db.focusSessions.at(-1).ended_at);
    await pass(page, 3);
    await go(titles[0]);
    await move();
    assert.deepEqual(rounds().at(-1), on);
    const meta = await stored(page, 'dayframe-focus-meta-v1');
    assert.deepEqual([meta.active.remainingRounds, meta.active.totalRounds], [3, 3], JSON.stringify(meta));
  })] },
  { ...base, name: 'pomo-run-skip-cut', steps: [clock, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await pass(page, 3);
    await press(page, run.skip);
    await rest(1500);
    assert.deepEqual([(await saved(page)).index, rounds()], [1, [set, [b.id, 3600, 'running']]]);
    const { cut } = await stored(page, 'dayframe-focus-meta-v1');
    assert.deepEqual(cut, { [db.focusSessions.at(-1).id]: true });
  })] },
  // Killed in a round and opened an hour later: the round is recorded, the run waits at the same task.
  { ...during({ name: 'pomo-run-killed' }, () => [session(41, 90)], {
    'dayframe-task-run-v1': JSON.stringify({ owner: USER_ID, date, session: id(41), index: 0, steps }) }),
  path: '/', viewport: base.viewport, initScript: base.initScript, steps: [check(async page => {
    await see(page, run.next);
    await rest(1500);
    assert.deepEqual(rounds(), [set]);
    assert.equal((await saved(page)).index, 0);
    await press(page, run.next);
    await rest(1500);
    assert.deepEqual(rounds(), [set, on]);
    assert.equal((await saved(page)).index, 0);
    await see(page, copy.set(2, 3));
  })] },
  // A second device that knows the session only from the server ends the round with the plan's break, not its own.
  { ...during({ name: 'pomo-second-device' }, () => [session(43, 24.8), session(42, 60, { status: 'completed',
    ended_at: new Date(Date.now() - 35 * min).toISOString() })],
  { 'dayframe-focus-prefs-v1': JSON.stringify({ mode: 'pomodoro', focusMinutes: 45, shortBreakMinutes: 15 }) }),
  path: '/focus', viewport: base.viewport, initScript: base.initScript, steps: [check(async page => {
    await see(page, copy.set(2, 3));
    await rest(13_000);
    assert.deepEqual(rounds(), [set, set]);
    const resting = await stored(page, 'dayframe-focus-rest-v1');
    assert.deepEqual([resting.seconds, resting.nextFocusMinutes, resting.taskId], [300, 25, a.id]);
  })] },
];

// People without a plan: the `plain-` flows hold on the version before plans existed, word for word.
const { [plansKey]: _plans, ...plain } = base.storage;
const waiting = { 'dayframe-task-run-v1': JSON.stringify({ owner: USER_ID, date, session: null, index: 0, steps }) };
const pomodoro = { 'dayframe-focus-prefs-v1': JSON.stringify({ mode: 'pomodoro' }) };
const choose = text => check(async page => {
  await page.getByText(text, { exact: true }).filter({ visible: true }).first().click({ timeout: 4000 });
  await rest(500);
});
const join = check(async (page, title = titles[0]) => {
  await press(page, '할 일이나 습관 연결');
  await page.getByText(title).filter({ visible: true }).last().click({ timeout: 4000 });
  await rest(500);
});
const begin = check(async page => {
  await press(page, '집중 시작');
  await rest(1500);
});
const unlink = check(async page => {
  await press(page, '해제');
  await rest(500);
});
/** Two breaks and two rounds with nothing touched: anything endless shows itself. */
const later = check(async page => {
  for (const minutes of [5, 25, 5, 25, 5, 25, 5]) await pass(page, minutes);
});
const list = expected => check(async () => assert.deepEqual(rounds(), expected, JSON.stringify(rounds())));
const free = [null, 1500, 'completed'];
const habitShot = { ...base, path: '/habits', prepare(next) {
  base.prepare(next);
  db.habits = [{ ...habit }];
  db.habitLogs = [];
} };
const openHabit = check(async page => {
  for (let i = 0; i < 4 && !db.focusSessions.length; i++) {
    await page.goto(new URL('/focus?autostart=1&habitId=' + habit.id, page.url()).href);
    await rest(3000);
  }
});
const night = Date.parse(date + 'T00:21:00+09:00');
const untimed = { prepare(next) {
  base.prepare(next);
  for (const t of db.tasks) t.duration_minutes = null;
} };

const chosen = [
  // The mode and the length on the screen start, whatever a waiting run would have started.
  { ...base, name: 'plain-wait-stopwatch', path: '/focus', storage: { ...plain, ...waiting },
    steps: [join, choose('스톱워치'), begin, list([[a.id, 28800, 'running']])] },
  { ...base, name: 'plain-wait-length', path: '/focus', storage: { ...plain, ...waiting },
    steps: [join, choose('뽀모도로'), choose('50분'), begin, list([[a.id, 3000, 'running']])] },
  { ...base, ...untimed, name: 'plain-wait-rounds', path: '/focus', storage: { ...plain, ...waiting, ...pomodoro },
    steps: [clock, join, begin, check(page => pass(page, 25)), later,
      check(async () => assert.deepEqual(rounds().slice(0, 4), [set, set, set, set]))] },
  { ...base, name: 'pomo-wait-skip', path: '/focus',
    storage: { ...base.storage, ...waiting, [plansKey]: JSON.stringify({ [a.id]: { focus: 50, rest: 10, rounds: 2 } }) },
    steps: [link, tap(copy.skip), begin, list([on])] },
  { ...base, name: 'pomo-wait-plan', path: '/focus', storage: { ...base.storage, ...waiting },
    steps: [link, begin, list([on]), check(async page => assert.equal((await saved(page)).session, db.focusSessions[0].id))] },
  // A finite chain stays finite, whatever it is linked to on the way.
  { ...base, ...untimed, name: 'plain-unlink-run', storage: { ...plain, ...pomodoro }, steps: [clock, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await page.goto(new URL('/focus', page.url()).href);
    await rest(3000);
  }), unlink, check(page => pass(page, 25)), later, list([set])] },
  { ...habitShot, name: 'plain-unlink-habit',
    storage: { ...plain, 'dayframe-habit-meta-v1': JSON.stringify({ [habit.id]: { pomodoro: { focus: 15, rest: 3, rounds: 2 } } }) },
    steps: [clock, openHabit, check(page => pass(page, 15)), unlink, later, check(async () =>
      assert.deepEqual(db.focusSessions.map(s => [s.habit_id, s.planned_seconds, s.status]).reverse(),
        [[habit.id, 900, 'completed'], [null, 900, 'completed']]))] },
  // Mode 뽀모도로 without a count goes on until it is stopped, as it always did.
  { ...base, ...untimed, name: 'plain-unlink-general', path: '/focus', storage: { ...plain, ...pomodoro },
    steps: [clock, join, begin, unlink, check(page => pass(page, 25)), later,
      check(async () => assert.deepEqual(rounds().slice(0, 4), [set, free, free, free]))] },
  { ...base, name: 'pomo-unlink-last', path: '/focus', prepare(next) {
    base.prepare(next);
    db.focusSessions = [session(42, 31, { status: 'completed', ended_at: new Date(Date.now() - 6 * min).toISOString() }),
      session(41, 61, { status: 'completed', ended_at: new Date(Date.now() - 36 * min).toISOString() })];
  }, steps: [clock, link, begin, unlink, check(page => pass(page, 25)), later, list([set, set, set])] },
  { ...base, name: 'pomo-unlink-first', path: '/focus',
    steps: [clock, link, begin, unlink, check(page => pass(page, 25)), later, list([set, free, free])] },
  { ...base, name: 'pomo-unlink-break', path: '/focus',
    steps: [clock, link, begin, check(page => pass(page, 25)), unlink, later, list([set, free, free])] },
  // Linked to a task with a plan of its own: its sets, then unlinked, still a count.
  { ...base, name: 'pomo-relink-break', path: '/focus',
    storage: { ...base.storage, [plansKey]: JSON.stringify({ [a.id]: plan, [b.id]: { focus: 15, rest: 3, rounds: 2 } }) },
    steps: [clock, link, begin, check(page => pass(page, 25)), unlink, check(page => join.measure(page, titles[1])),
      later, list([set, [b.id, 900, 'completed'], [b.id, 900, 'completed']])] },
  { ...base, name: 'pomo-relink-round', path: '/focus',
    storage: { ...base.storage, [plansKey]: JSON.stringify({ [a.id]: plan, [b.id]: { focus: 15, rest: 3, rounds: 2 } }) },
    steps: [clock, link, begin, unlink, check(page => join.measure(page, titles[1])), check(page => pass(page, 25)), unlink,
      later, list([set, [null, 900, 'completed'], [null, 900, 'completed']])] },
  // The plan removed in the run's break: its next set is still the one the bar offers, and the run keeps it.
  { ...base, name: 'pomo-run-removed', steps: [clock, check(async page => {
    await press(page, run.start);
    await rest(1500);
    await pass(page, 25);
    const before = await saved(page);
    await page.getByText(titles[0]).filter({ visible: true }).last().click({ timeout: 4000 });
    await rest(1800);
    const row = copy.row + ', ' + copy.plan(plan);
    if (!await page.getByLabel(row, { exact: true }).filter({ visible: true }).count()) await page.getByText('상세').first().click({ timeout: 2000 });
    await press(page, row);
    await press(page, copy.clear);
    await rest(1000);
    assert.deepEqual(await stored(page, plansKey), {});
    await page.goBack();
    await rest(1500);
    await press(page, copy.startNow);
    await rest(1500);
    assert.deepEqual(rounds(), [set, on]);
    assert.equal(db.focusSessions[0].id, before.session);
    assert.equal((await saved(page)).session, before.session);
    await see(page, copy.set(2, 3));
  })] },
  // Made 체크만 in a set: that set is recorded, but no break follows and none is announced, as nothing starts after it.
  { ...base, name: 'pomo-run-check-only', initScript: base.initScript + banners, steps: [clock, check(async page => {
    const told = () => page.evaluate(() => window.banners.length);
    await press(page, run.start);
    await rest(1500);
    assert.equal(await told(), 2);
    await pass(page, 5);
    await openFirst(page);
    const kind = async text => {
      await page.getByText(text, { exact: true }).filter({ visible: true }).first().click({ timeout: 4000 });
      await rest(1200);
    };
    await kind('체크만');
    assert.equal(await told(), 0);
    await kind('집중');
    assert.equal(await told(), 2);
    await kind('체크만');
    await page.goBack();
    await rest(1500);
    await pass(page, 20);
    assert.deepEqual(rounds(), [set]);
    assert.equal(await stored(page, 'dayframe-focus-rest-v1').catch(() => null), null);
    assert.equal(await told(), 0);
    await pass(page, 30);
    assert.deepEqual(rounds(), [set]);
  })] },
  // The running task deleted, in its set or in the break: no set of it is offered or counted, and undo brings all of it back.
  ...['set', 'break'].map(part => ({ ...base, name: 'pomo-run-deleted-' + part, steps: [clock, check(async page => {
    const inBreak = part === 'break', line = inBreak ? copy.resting(2, 3) : copy.set(1, 3);
    await press(page, run.start);
    await rest(1500);
    if (inBreak) await pass(page, 25);
    await see(page, line);
    const before = await saved(page);
    await erase(page);
    assert.deepEqual([await shown(page, line), await shown(page, copy.startNow), await shown(page, inBreak ? '휴식 중' : '집중 중') > 0], [0, 0, true]);
    await page.getByText('실행 취소').click({ timeout: 3000 });
    await rest(1200);
    await see(page, line);
    if (inBreak) await see(page, copy.startNow);
    assert.deepEqual(await saved(page), before);
    await erase(page);
  }), { snap: 'deleted' }, check(async page => {
    await pass(page, 0.3);
    await pass(page, part === 'break' ? 5 : 25);
    await pass(page, 5);
    assert.deepEqual(rounds().map(([, ...row]) => row), [set.slice(1)]);
    assert.equal((await saved(page)).index, 1);
    await see(page, run.next);
  })] })),
  // A second device opened after midnight counts the sets from before it.
  { ...base, name: 'pomo-second-midnight', path: '/focus', steps: [check(async page => {
    const at = (n, ago, more) => session(n, ago + (Date.now() - night) / min, more);
    const ended = ago => ({ status: 'completed', ended_at: new Date(night - ago * min).toISOString() });
    await page.clock.install({ time: night });
    db.focusSessions = [at(43, 1), at(42, 31, ended(6)), at(41, 61, ended(36))];
    await page.reload();
    await rest(3500);
    await see(page, copy.set(3, 3));
  }), check(page => pass(page, 25)), later, list([set, set, set])] },
  // The phone slept through the end of a break: hours later nothing starts by itself, half an hour later it does.
  { ...base, ...untimed, name: 'late-break-general', path: '/focus', storage: { ...plain, ...pomodoro },
    steps: [clock, join, begin, check(page => pass(page, 25)), check(page => pass(page, 300)), list([set])] },
  { ...base, ...untimed, name: 'late-break-soon', path: '/focus', storage: { ...plain, ...pomodoro },
    steps: [clock, join, begin, check(page => pass(page, 25)), check(page => pass(page, 30)), list([set, on])] },
  { ...base, name: 'late-break-run', steps: [check(async page => {
    await page.clock.install({ time: Date.parse(date + 'T10:00:00+09:00') });
    await page.reload();
    await rest(2500);
    await press(page, run.start);
    await rest(1500);
    await pass(page, 25);
    const { session: reserved } = await saved(page);
    await pass(page, 180);
    assert.deepEqual(rounds(), [set]);
    assert.equal((await saved(page)).parked, reserved);
    await press(page, run.next);
    await rest(1500);
    assert.deepEqual(rounds(), [set, on]);
  })] },
  // Another device did a set and began the next while this one was closed.
  { ...base, ...during({ name: 'pomo-run-other-device', steps: [check(async page => {
    await see(page, copy.set(3, 3));
    await rest(1500);
    const now = await saved(page);
    assert.deepEqual([now?.index, now?.session], [0, id(43)]);
  })] }, () => [session(43, 1), session(42, 31, { status: 'completed', ended_at: new Date(Date.now() - 6 * min).toISOString() }),
    session(41, 61, { status: 'completed', ended_at: new Date(Date.now() - 36 * min).toISOString() })],
  { 'dayframe-task-run-v1': JSON.stringify({ owner: USER_ID, date, session: id(41), index: 0, steps }) }) },
];

const looks = [360, 320].flatMap(width => {
  const at = { ...base, viewport: { width, height: 780 }, initScript: base.initScript + (width === 320 ? largeText : '') };
  const name = what => 'pomo-' + what + '-' + width;
  return [
    { ...at, name: name('detail'), path: '/task/' + a.id, steps: [
      check(page => page.getByLabel(copy.row + ', ' + copy.plan(plan), { exact: true }).scrollIntoViewIfNeeded()), { snap: 'row' },
      tap(copy.row + ', ' + copy.plan(plan)), { snap: 'sheet' },
      { fill: { label: copy.rounds, value: '13' } }, { expectText: copy.range }, { snap: 'range' },
      { fill: { label: copy.rounds, value: '4' } }, { click: { text: copy.lengths({ focus: 50, rest: 10 }) } }, tap(copy.save),
      check(async page => assert.deepEqual(await stored(page, plansKey), { [a.id]: { focus: 50, rest: 10, rounds: 4 } })),
      tap(copy.row + ', ' + copy.plan({ focus: 50, rest: 10, rounds: 4 })), tap(copy.clear),
      check(async page => assert.deepEqual(await stored(page, plansKey), {})),
    ] },
    // A 체크만 task shows no plan and keeps it, for when it is a 집중 task again.
    { ...at, name: name('check'), path: '/task/' + a.id, steps: [
      check(async page => {
        const row = page.getByLabel(copy.row + ', ' + copy.plan(plan), { exact: true });
        await row.waitFor();
        await page.getByText('체크만', { exact: true }).click();
        await rest(1500);
        assert.equal(await row.count(), 0);
        assert.deepEqual(await stored(page, plansKey), { [a.id]: plan });
        await page.screenshot({ path: process.env.TEMP + '/' + name('check-only') + '.png' });
        await page.getByText('집중', { exact: true }).first().click();
        await row.waitFor({ timeout: 6000 });
      }),
    ] },
    { ...at, name: name('today'), storage: { ...at.storage, [plansKey]: JSON.stringify({ [rows[2].id]: plan }) },
      steps: [check(page => see(page, copy.short(plan)))] },
    { ...at, name: name('focus'), path: '/focus', steps: [link, { expectText: copy.note }] },
    { ...at, name: name('running'), path: '/focus', steps: [link, tap('집중 시작'), { expectText: copy.set(1, 3) }] },
    { ...at, name: name('runbar'), steps: [clock, check(async page => {
      await press(page, run.start);
      await rest(1500);
      await see(page, copy.set(1, 3));
      await page.screenshot({ path: process.env.TEMP + '/' + name('runbar-set') + '.png' });
      await pass(page, 25);
      await see(page, copy.resting(2, 3));
      for (const label of [copy.startNow, copy.nextTask, run.end]) {
        const box = await page.getByLabel(label, { exact: true }).filter({ visible: true }).first().boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, label + JSON.stringify(box));
      }
    })] },
  ];
});
export default [...flows, ...chosen, ...looks];
