import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Task } from '../../lib/shared.ts';
import { finishedRounds, parseTaskPomo, parseTaskPomos, type Round, samePomo } from '../../../../../packages/shared/taskPomodoro.ts';
import { snapshotTask } from '../clipboard/itemClipboardModel.ts';
import { resolveTaskFocusLaunch } from '../focus/focusLaunch.ts';
import { chainStart, defaultFocusPrefs, nextBreak, nextRoundId, parseFocusRestState } from '../focus/model.ts';
import { mergeRecord, recordKeys, taskPomosKey } from '../sync/records.ts';
import { advance, begin, follow, park, parseRun, reconcile, reserve, runSteps, type TaskRun, waitingStep } from '../taskRun/model.ts';

const plan = { focus: 50, rest: 10, rounds: 3 };
const day = { start: Date.parse('2026-12-23T04:00:00+09:00'), end: Date.parse('2026-12-24T04:00:00+09:00') };
const round = (started_at: string, more: Partial<Round> = {}): Round =>
  ({ task_id: 'a', status: 'completed', planned_seconds: 3000, started_at, ...more });
const done = (...sessions: Round[]) => finishedRounds(plan, 'a', sessions, day.start, day.end);

test('a plan needs whole numbers in range, and one bad entry does not hide the others', () => {
  assert.deepEqual(parseTaskPomo({ ...plan, extra: 1 }), plan);
  for (const bad of [null, [], 'x', { focus: 25, rest: 5 }, { ...plan, focus: 0 }, { ...plan, focus: 480 }, { ...plan, rest: 61 },
    { ...plan, rounds: 13 }, { ...plan, rest: 2.5 }, { ...plan, focus: '50' }]) assert.equal(parseTaskPomo(bad), undefined);
  assert.deepEqual(parseTaskPomos({ a: plan, b: { focus: 25 }, c: null }), { a: plan });
  assert.deepEqual(parseTaskPomos(['x']), {});
  assert.ok(samePomo(plan, { ...plan }) && samePomo(undefined, undefined) && !samePomo(plan, undefined) && !samePomo(plan, { ...plan, rest: 5 }));
});

test('sets come from the records of the owner’s day, start over after a full pass and follow a deleted record', () => {
  const one = round('2026-12-23T00:00:00Z'), two = round('2026-12-23T10:00:00+09:00'), three = round('2026-12-23T18:59:59Z');
  assert.equal(done(), 0);
  assert.equal(done(one, two), 2);
  assert.equal(done(one), 1);
  assert.equal(done(one, two, three), 0);
  assert.equal(done(one, two, three, round('2026-12-23T05:00:00Z')), 1);
  // Before 4 a.m. is yesterday, and 4 a.m. tomorrow is the next day.
  assert.equal(done(round('2026-12-22T18:59:59Z'), round('2026-12-23T19:00:00Z')), 0);
  assert.equal(done(round('2026-12-22T19:00:00Z')), 1);
});

test('only finished rounds of this task and of the plan’s length are sets', () => {
  const at = '2026-12-23T05:00:00Z';
  assert.equal(done(round(at, { status: 'cancelled' }), round(at, { status: 'running' }), round(at, { task_id: 'b' }),
    round(at, { task_id: null }), round(at, { planned_seconds: 1500 }), round('bad')), 0);
});

test('a set left for another task is not done, and one the owner finished early is', () => {
  const at = (id: string, hour: string) => round('2026-12-23T' + hour + ':00:00Z', { id });
  const sessions = [at('x', '00'), at('y', '02'), at('z', '04')];
  const count = (cut: Record<string, true>) => finishedRounds(plan, 'a', sessions, day.start, day.end, cut);
  assert.equal(count({}), 0); // A full pass.
  assert.equal(count({ y: true }), 2);
  assert.equal(count({ x: true, y: true, other: true }), 1);
});

test('a planned task leaves its lengths to the runtime, an unplanned one keeps its duration', () => {
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: 30 }, true), { mode: undefined, minutes: null });
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: 30 }), { mode: 'timer', minutes: 30 });
});

test('copying a task takes its plan along, and a subtask’s', () => {
  const task = (id: string) => ({ id, title: id, position: 0, completed_at: null, due_at: null, project_id: null }) as unknown as Task;
  const copied = snapshotTask(task('a'), { subtasks: [task('b'), task('c')], pomoOf: id => (id === 'c' ? undefined : plan) });
  assert.deepEqual([copied.pomo, ...copied.subtasks.map(t => t.pomo)], [plan, plan, undefined]);
  assert.ok(!('pomo' in copied.subtasks[1]));
});

test('a plan never earns the long break, and its last set earns none', () => {
  const prefs = { ...defaultFocusPrefs, shortBreakMinutes: 10, roundsBeforeLongBreak: 0 };
  for (let before = 0; before < 9; before++) assert.deepEqual(nextBreak(prefs, before), { minutes: 10, seconds: 600, long: false });
  assert.equal(nextBreak(prefs, 0, true), null);
  assert.equal(nextBreak(defaultFocusPrefs, 3)?.long, true);
});

test('two devices merge plans per task, never half of one with half of the other', () => {
  assert.ok(recordKeys.includes(taskPomosKey));
  const a = { focus: 25, rest: 5, rounds: 4 }, b = { focus: 50, rest: 5, rounds: 2 }, c = { focus: 25, rest: 10, rounds: 2 };
  assert.deepEqual(mergeRecord(taskPomosKey, { t: a }, { t: b }, { t: c }), { t: b });
  assert.deepEqual(mergeRecord(taskPomosKey, { t: a }, { t: a, u: b }, {}), { u: b });
  assert.deepEqual(mergeRecord(taskPomosKey, { t: a }, {}, { t: a, u: b }), { u: b });
});

// The run of today's tasks, over one task's sets.
const rows = ['a', 'b'].map(id => ({ id, due_at: '2026-12-23T00:00:00Z', parent_task_id: null, completed_at: null }));
const tasks = new Map(rows.map(t => [t.id, t]));
const first = '00000000-0000-4000-8000-0000000000ff', second = nextRoundId(first), third = nextRoundId(second);
const run: TaskRun = { owner: 'me', date: '2026-12-23', index: 0, steps: runSteps(rows), session: first };
const session = (id: string, status: 'running' | 'completed' | 'cancelled', task_id = 'a') => ({ id, status, task_id });
const settle = (r: TaskRun, sessions: ReturnType<typeof session>[], ownedBreak = false, setsLeft = true, starting = false, from = tasks) =>
  reconcile(r, from, sessions, sessions.find(s => s.status === 'running')?.task_id, starting, new Set(), ownedBreak, setsLeft);

test('the ID after a round is one everybody derives, and carries over', () => {
  assert.equal(second, '00000000-0000-4000-8000-000000000100');
  assert.equal(nextRoundId('00000000-0000-4000-8000-0000ffffffff'), '00000000-0000-4000-8000-000000000000');
});

test('a run stays on the task through its break, the next set and a restart, then offers the next task', () => {
  const resting = parseRun(JSON.stringify(reserve(run, first)))!;
  assert.deepEqual(resting, { ...run, session: second, reserved: true });
  // The finished set can still read as running for a moment, then the break is on.
  assert.equal(settle(resting, [session(first, 'running')], true), resting);
  assert.equal(settle(resting, [session(first, 'running')]), resting);
  assert.equal(settle(resting, [session(first, 'completed')], true), resting);
  assert.equal(settle(resting, [session(first, 'completed')], false, true, true), resting);
  assert.equal(settle(resting, [session(second, 'running'), session(first, 'completed')]), resting);
  const offered = settle(resting, [session(second, 'completed')], false, false)!;
  assert.deepEqual(offered, advance(run, tasks));
  assert.equal(offered.steps[offered.index].id, 'b');
  assert.equal(offered.reserved, undefined);
});

test('a break skipped, parked or found too late waits at the same task, not the next one', () => {
  const parked = settle(reserve(run, first), [session(first, 'completed')])!;
  assert.deepEqual(parked, { ...run, session: null, parked: second });
  assert.equal(waitingStep(parked), 'a');
  assert.deepEqual(parseRun(JSON.stringify(parked)), parked);
  assert.equal(settle(parked, [session(first, 'completed')]), parked);
  // Checked off meanwhile: on to the next task.
  assert.equal(waitingStep(settle(reserve(run, first), [], false, true, false, new Map([['b', rows[1]]]))), 'b');
  assert.deepEqual(begin(parked, 'new'), { ...run, session: 'new' });
});

test('an unrelated session never passes for the next set, even on the same task', () => {
  const resting = reserve(run, first);
  assert.equal(settle(resting, [session('other', 'running')], true), null);
  assert.equal(settle(park(run), [session('other', 'running')]), null);
  assert.equal(settle(run, [session(first, 'cancelled')])!.index, 1);
});

test('another device going on with the plan is followed by its ID alone', () => {
  const rest = { taskId: 'a', nextSessionId: second };
  assert.deepEqual(follow(run, undefined, rest, 3), reserve(run, first));
  assert.deepEqual(follow(run, session(second, 'running'), null, 3), reserve(run, first));
  assert.deepEqual(follow(reserve(run, first), session(third, 'running'), null, 3), reserve(run, second));
  // It did a set or two while this one was closed.
  assert.deepEqual(follow(run, session(third, 'running'), null, 3), reserve(run, second));
  assert.deepEqual(follow(run, undefined, { taskId: 'a', nextSessionId: third }, 3), reserve(run, second));
  // Its records arrived before its break did: the run waited, and picks the break up.
  const waiting = settle(run, [session(first, 'completed')])!;
  assert.equal(waiting.parked, second);
  assert.deepEqual(follow(waiting, undefined, rest, 3), reserve(run, first));
  for (const [running, resting] of [[undefined, null], [undefined, { ...rest, taskId: 'b' }], [undefined, { taskId: 'a', nextSessionId: nextRoundId(nextRoundId(third)) }],
    [session(first, 'running'), rest], [session(second, 'running', 'b'), null], [session('other', 'running'), rest]] as const) {
    assert.equal(follow(run, running, resting, 3), run);
  }
});

test('an appointment that paused one set is not carried into the next', () => {
  const met = { ...run, appointment: { id: 'c', due: '2026-12-23T05:00:00Z' }, observed: { session: first, keys: ['c'] }, pausedAlerts: ['c'] };
  assert.deepEqual(reserve(met, first), { ...run, session: second, reserved: true, pausedAlerts: ['c'] });
  assert.deepEqual(park(met), { ...run, session: null, parked: second, pausedAlerts: ['c'] });
});

test('a pass that began before midnight is counted from its first set, not from the new day', () => {
  const at = (id: string, started_at: string, more = {}) => ({ ...round(started_at, more), id });
  const now = at(third, '2026-12-24T04:20:00+09:00', { status: 'running' });
  const chain = [now, at(second, '2026-12-24T03:20:00+09:00'), at(first, '2026-12-24T02:20:00+09:00')];
  assert.equal(chainStart(now, chain), chain[2]);
  assert.equal(chainStart(now, [now, { ...chain[1], task_id: 'b' }, chain[2]]), now);
  assert.equal(chainStart(now, [now, { ...chain[1], status: 'cancelled' }, chain[2]]), now);
  assert.equal(chainStart(now, []), now);
});

test('damaged run markers are dropped without losing the run', () => {
  assert.deepEqual(parseRun(JSON.stringify({ ...run, session: null, reserved: true })), { ...run, session: null });
  assert.deepEqual(parseRun(JSON.stringify({ ...run, reserved: 'yes', parked: second })), run);
});

test('the break record that crosses devices names one task, one ID and the sets left', () => {
  const now = Date.parse('2026-12-23T05:00:00Z');
  const rest = { endsAt: now + 600_000, seconds: 600, long: false, autoNextFocus: true, taskId: 'a', nextSessionId: second,
    nextFocusMinutes: 50, shortBreakMinutes: 10, remainingRounds: 2, totalRounds: 3 };
  assert.deepEqual(parseFocusRestState(JSON.stringify(rest), now), rest);
  // Half an hour after the break, or with 자동 시작 off, nothing starts by itself.
  assert.equal(parseFocusRestState(JSON.stringify(rest), rest.endsAt + 31 * 60_000), null);
  assert.equal(parseFocusRestState(JSON.stringify({ ...rest, autoNextFocus: false }), rest.endsAt + 1), null);
});
