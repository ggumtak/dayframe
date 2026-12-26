import assert from 'node:assert/strict';
import { runCopy as copy } from '../../src/features/taskRun/copy.ts';
import { Temporal } from '@js-temporal/polyfill';
import { createFixtures, MORNING, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, pickSlot, releases, rpc } from './record-preview.mjs';
import { saveKey } from './ai-shots.mjs';
import habitShots from './habit-day-shots.mjs';
import planning from './planning-shots.mjs';

const date = Temporal.Now.plainDateISO(TIME_ZONE).toString();
const now = MORNING;
const base = {
  now, path: '/', viewport: { width: 360, height: 780 },
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
  initScript: rpc + releases,
};
const withRoutine = name => {
  const shot = habitShots.find(item => item.name === name);
  return { ...base, storage: { ...base.storage, ...shot.storage }, initScript: base.initScript + shot.initScript };
};
const launcher = withRoutine('routine-chooser-360');
const today = createFixtures().tasks.slice(2, 6);
const manual = [today[3], today[1], today[0], today[2]];
const expired = { date, owner: USER_ID, session: '00000000-0000-4000-8006-000000000099', index: 0,
  steps: today.slice(0, 3).map(t => ({ id: t.id, due: t.due_at })) };
const tap = label => ({ click: { label } });
const check = measure => ({ measure });
const play = page => page.locator('[aria-label$=" 집중 시작"]');
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-task-run-v1')));
const compact = db => {
  db.tasks = db.tasks.slice(2, 5);
  db.habits = [];
  db.tasks[0].recurrence_rule = null;
  db.focusSessions = [];
};
const layout = check(async page => {
  const boxes = await play(page).evaluateAll(nodes => nodes.map(node => {
    const { width, height, x, right } = node.getBoundingClientRect();
    return [width, height, x, right, innerWidth];
  }));
  assert.ok(boxes.length >= 3, JSON.stringify(boxes));
  for (const [w,h,x,r,width] of boxes) assert.ok(w >= 44 && h >= 44 && x > 0 && r <= width, JSON.stringify(boxes));
});

// Same React commit probe as workout-render-shots. Count TaskRow work, excluding memo bailouts.
export function instrument() {
  let previous = new Map();
  window.rowRenders = 0;
  window.runCommits = 0;
  window.queueBuilds = 0;
  const timeouts = new Set(), intervals = new Set();
  const schedule = window.setTimeout.bind(window), cancel = window.clearTimeout.bind(window);
  const start = window.setInterval.bind(window), stop = window.clearInterval.bind(window);
  window.probe = () => [window.rowRenders, window.runCommits, timeouts.size, intervals.size, window.queueBuilds];
  window.setTimeout = (fn, ms, ...args) => {
    if (typeof fn !== 'function' || !fn.toString().includes('2147483647')) return schedule(fn, ms, ...args);
    const id = schedule(() => { timeouts.delete(id); fn(...args); }, ms);
    timeouts.add(id);
    return id;
  };
  window.clearTimeout = id => { timeouts.delete(id); cancel(id); };
  window.setInterval = (fn, ms, ...args) => {
    const id = start(fn, ms, ...args);
    if (ms === 1000) intervals.add(id);
    return id;
  };
  window.clearInterval = id => { intervals.delete(id); stop(id); };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {},
    onCommitFiberRoot(_i, root) {
      const next = new Map();
      function visit(fiber) {
        for (let f = fiber; f; f = f.sibling) {
          const p = f.memoizedProps;
          if (p?.focus && p.tasks && p.sessions && typeof f.type === 'function') {
            if (previous.get('provider') !== f && (f.flags & 1)) window.runCommits++;
            next.set('provider', f);
            // Track runSteps' memoized Step[] identity, independent of minute updates to the caption.
            for (let hook = f.memoizedState; hook; hook = hook.next) {
              const memo = hook.memoizedState;
              if (Array.isArray(memo?.[0]) && memo[0][0]?.due && memo[1]?.[1] instanceof Set) {
                if (previous.get('steps') !== memo[0]) window.queueBuilds++;
                next.set('steps', memo[0]);
              }
            }
          }
          if (typeof f.type === 'function' && p?.variant === 'today' && p.task && p.onComplete && 'inlineSubtask' in p) {
            const id = p.task.id;
            const prev = previous.get(id);
            if (!prev || (prev !== f && (f.flags & 1))) window.rowRenders++;
            next.set(id, f);
          }
          if (f.child) visit(f.child);
        }
      }
      visit(root.current);
      if (next.size) previous = next;
    },
  };
}
const measure = label => check(async page => {
  const before = await page.evaluate(() => window.rowRenders);
  assert.ok(before >= 26);
  if (label) await page.getByLabel(label, { exact: true }).first().click({ timeout: 3000 });
  await page.waitForTimeout(label ? 850 : 2350);
  if (label === copy.skip) assert.equal((await saved(page)).index, 1);
  if (label === copy.end) assert.equal(await saved(page), null);
  const count = await page.evaluate(() => window.rowRenders) - before;
  console.log(label || 'ticks', count, 'row renders');
  assert.ok(count <= 3, 'Unexpected row renders on ' + label);
});
// Check the actual list, section headers and saved run together.
const { tasks, habits } = createFixtures();
const routine = ['창문 열기', '가볍게 걷기', '오전 독서', '화분 돌보기', '산책 일지', '색연필 연습'].map((name, i) =>
  ({ ...habits[i], name, cadence: 'daily', target_count: 1 }));
const [wake, follow, morning, afternoon, evening, rotation] = routine;
const marked = { ...tasks[7], title: '저녁 준비' };
const linked = { ...today[2], id: tasks[9].id, title: '물병 채우기' };
const sections = [
  ['오전', [wake, follow, morning, today[0]]],
  ['오후', [afternoon, today[1]]],
  ['저녁', [evening, today[3], marked]],
  ['종일', [rotation, today[2], linked]],
];
const title = item => item.title ?? item.name;
const names = [tasks[0], ...sections.flatMap(([, rows]) => rows)].map(title);
const orderShots = ['전체', '오전', '오후', '저녁'].map(slot => {
  const expected = sections.filter(([label]) => slot === '전체' || label === slot);
  // Main filters linked untimed tasks into 오전 but keeps their 종일 task block.
  if (slot === '오전') expected.push(['종일', [linked]]);
  const rows = [...(slot === '전체' ? [tasks[0]] : []), ...expected.flatMap(([, items]) => items)];
  return {
    ...base, name: 'today-time-' + slot, viewport: { width: 390, height: 1460 }, deviceScaleFactor: 1,
    storage: {
      ...base.storage, 'dayframe-today-group': 'time', 'dayframe-today-sort': 'schedule',
      'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: 'list' }),
      'dayframe-daily-focus-v1': JSON.stringify({ date, mitIds: [], eveningIds: [marked.id] }),
      'dayframe-task-links-v1': JSON.stringify({ [linked.id]: { kind: 'habit', id: follow.id } }),
      'dayframe-habit-meta-v1': JSON.stringify({
        [wake.id]: { after: 'wake' }, [follow.id]: { after: wake.id }, [morning.id]: { timeOfDay: 'morning' },
        [afternoon.id]: { timeOfDay: 'afternoon' }, [evening.id]: { timeOfDay: 'evening' },
        [rotation.id]: { pomodoro: { focus: 15, rest: 3, rounds: 2, subjects: [{ name: '선' }, { name: '색' }] } },
      }),
    },
    prepare(db) {
      db.tasks = [tasks[0], marked, ...today, linked].map(t => ({ ...t }));
      db.habits = routine;
      db.completions = [];
      db.habitLogs = [];
      db.focusSessions = [];
    },
    steps: [
      slot === '전체' ? tap('기한 지난 할 일 1개 펼치기')
        : check(pickSlot(slot)),
      { snap: 'list' },
      check(async page => {
        const lines = (await page.locator('body').innerText()).split('\n').map(line => line.replace(/^!+\s*/, ''));
        assert.deepEqual(lines.filter(line => names.includes(line)), rows.map(title));
        const headers = await page.locator('[aria-label$="개 접기"]').evaluateAll(nodes => nodes.map(n => n.ariaLabel.split(' ')[0]));
        assert.deepEqual(headers.filter(h => sections.some(([label]) => label === h)), expected.map(([label]) => label));
      }),
      tap(copy.start), check(async page => {
        // The run leaves out the task that still waits for an open habit.
        assert.deepEqual((await saved(page)).steps.map(s => s.id), rows.filter(item => item.title && item !== linked).map(t => t.id));
      }),
    ],
  };
});

export default [
  ...orderShots,
  { ...launcher, name: 'task-run-list', steps: [layout] },
  { ...launcher, name: 'task-run-progress', steps: [tap(copy.start), { expectText: copy.skip }] },
  { ...base, name: 'task-run-finished', prepare: compact, steps: [
    tap(copy.start), tap('팀 스탠드업 완료'), { expectText: copy.next },
    tap(copy.next), tap(copy.skip), tap('우유랑 계란 사기 완료'), { expectText: copy.done }, { wait: 2000 },
  ] },
  ...[320,360].flatMap(width => [false,true].map(large => ({
    ...base, name: 'task-run-' + width + (large ? '-large' : ''), viewport: { width, height: 780 },
    initScript: base.initScript + (large ? largeText : ''), steps: [layout, tap(copy.start), { expectText: copy.skip }],
  }))),
  { ...base, name: 'task-run-render', initScript: base.initScript + ';(' + instrument.toString() + ')();',
    prepare(db) {
      compact(db);
      const seed = db.tasks[1];
      for (let i = 0; i < 24; i++) db.tasks.push({ ...seed,
        id: seed.id.slice(0,-4) + (1000 + i), position: 100 + i, title: '작업 ' + i });
    },
    steps: [layout, measure(copy.start), measure(null), measure(copy.skip), measure(null),
      measure('디자인 리뷰 피드백 정리 완료'), { expectText: copy.next }, measure(copy.next), measure(copy.end)],
  },
  { ...base, name: 'task-run-last-skip', prepare: compact, steps: [
    tap(copy.start), tap(copy.skip), tap(copy.skip), tap(copy.skip), { expectText: copy.done },
  ] },
  { ...base, name: 'task-run-single', prepare: compact, steps: [check(async page => {
    const posts = [];
    page.on('request', r => {
      if (r.method() === 'POST' && r.url().endsWith('/focus-sessions')) posts.push(r.postDataJSON());
    });
    await page.getByLabel(copy.focus('디자인 리뷰 피드백 정리'), { exact: true }).evaluate(button => {
      button.click(); button.click();
    });
    await page.waitForTimeout(1100);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].planned_seconds, 3600);
    assert.ok(posts[0].task_id.endsWith('004'));
    assert.equal(await saved(page), null);
  }), tap(copy.start), { expectText: copy.busy }] },
  { ...planning[0], name: 'task-run-planning', steps: [tap(copy.start), check(async page => {
    assert.ok(page.url().includes('/morning-plan')); assert.equal(await saved(page), null);
  })] },
  ...['manual', 'time'].map(mode => ({
    ...base, name: 'task-run-' + mode,
    storage: { ...base.storage,
      'dayframe-daily-focus-v1': JSON.stringify({ date, mitIds: [today[2].id], eveningIds: [today[0].id] }),
      ...(mode === 'time' ? { 'dayframe-today-group': 'time' } : {
        'dayframe-today-sort': 'manual', 'dayframe-today-order-v1': JSON.stringify(manual.map(t => t.id)),
      }),
    },
    prepare(db) { db.tasks = today.map(t => ({ ...t })); db.habits = []; },
    steps: [tap(copy.start), check(async page => {
      const expected = mode === 'manual' ? manual : [today[2], today[1], today[0], today[3]];
      assert.deepEqual(await play(page).evaluateAll(nodes => nodes.map(n => n.ariaLabel)), expected.map(t => copy.focus(t.title)));
      assert.deepEqual((await saved(page)).steps.map(s => s.id), expected.map(t => t.id));
    })],
  })),
  { ...base, name: 'task-run-expired', storage: { ...base.storage, 'dayframe-task-run-v1': JSON.stringify(expired) },
    prepare(db) {
      compact(db);
      const at = new Date(now - 125000).toISOString();
      db.focusSessions.push({ id: expired.session, user_id: USER_ID, task_id: today[0].id, habit_id: null,
        status: 'running', created_at: at, started_at: at, ended_at: null, planned_seconds: 60 });
    },
    steps: [{ expectText: copy.next }, check(async page => {
      assert.deepEqual(await saved(page), { ...expired, index: 1, session: null });
    }), tap(copy.next), { expectText: copy.skip }],
  },
  { ...withRoutine('routine-paused-360'), name: 'task-run-routine',
    steps: [tap(copy.start), { expectText: copy.routine }, check(async page => assert.equal(await saved(page), null))] },
  { ...base, name: 'task-run-switch',
    prepare(db) {
      compact(db);
      const at = new Date(now - 125000).toISOString();
      db.focusSessions.push({ id: expired.session, user_id: USER_ID, task_id: today[0].id, habit_id: null,
        status: 'running', created_at: at, started_at: at, ended_at: null, planned_seconds: 900 });
    },
    steps: [check(async page => {
      const events = [];
      page.on('request', r => {
        if (r.method() === 'POST' && r.url().includes('/focus-sessions')) events.push(r.postDataJSON());
      });
      const click = label => page.getByLabel(label, { exact: true }).first().click({ timeout: 4000 });
      await click(copy.start);
      await click(copy.focus(today[1].title));
      await click('현재 집중 유지');
      assert.equal(events.length, 0);
      await click(copy.focus(today[1].title));
      await click('기록하고 전환');
      await page.waitForTimeout(1100);
      assert.equal(events.length, 2);
      assert.equal(events[0].status, 'completed');
      assert.equal(events[1].task_id, today[1].id);
    })] },
  { ...base, name: 'task-run-hold', prepare: compact, steps: [
    { drag: { text: '팀 스탠드업', hold: 650, release: true } }, { expectText: '1개 선택됨' },
    check(async page => assert.equal(await play(page).count(), 0)),
  ] },
  { ...base, name: 'task-run-drag', prepare: compact, steps: [
    { drag: { text: '팀 스탠드업', hold: 650, dy: 125, release: true } }, tap(copy.start),
    check(async page => {
      const first = (await saved(page)).steps[0];
      assert.notEqual(first.id, today[0].id);
      assert.equal(first.id, today[1].id);
    }),
  ] },
  { ...base, name: 'task-run-swipe', prepare: compact, steps: [
    { drag: { text: '팀 스탠드업', dx: 170, release: true } },
    check(async page => assert.equal(await play(page).count(), 2)),
  ] },
  { ...base, name: 'task-run-ai', prepare: compact, steps: [
    tap('에일리 AI 비서 열기'), ...saveKey(), tap('자유 부탁'),
    ...['할 일 순서대로 시작', '다음 할 일로', '순서대로 집중 종료'].flatMap((value, index) => [
      { fill: { label: '자유 부탁 메시지', value } }, tap('보내기'),
      check(async page => assert.equal((await saved(page))?.index, index ? index - 1 : undefined)),
      tap('선택한 1개 적용'),
      check(async page => assert.equal((await saved(page))?.index, index === 2 ? undefined : index)),
    ]),
  ] },
  { ...base, name: 'task-run-reload', prepare: compact, steps: [
    tap(copy.start), tap(copy.pause), check(async page => {
      const before = await saved(page);
      assert.ok(before.session);
      await page.reload();
      await page.getByLabel(copy.skip, { exact: true }).waitFor({ timeout: 6000 });
      assert.deepEqual(await saved(page), before);
    }), tap(copy.resume), tap(copy.end),
  ] },
];
