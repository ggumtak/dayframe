import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arrangeToday } from '../tasks/todayOrder.ts';
import { advance, nextOpen, parseRun, planningBlock, reconcile, runSteps, sameDue, type TaskRun, waitingStep } from './model.ts';

const row = (id: string) => ({ id, due_at: '2026-12-20T00:00:00Z', parent_task_id: null, completed_at: null });
const rows = ['a', 'b', 'c', 'd'].map(row);
const tasks = new Map(rows.map(t => [t.id, t]));
const run: TaskRun = { date: '2026-12-20', owner: 'me', index: 0, steps: runSteps(rows), session: 's' };
const session = { id: 's', status: 'running', task_id: 'a' } as const;

test('keeps the supplied order and excludes children, undated and completed tasks', () => {
  const options = { mitIds: ['b'], eveningIds: ['a'], manualIds: null, links: {} };
  const arranged = arrangeToday(rows, options);
  assert.deepEqual(runSteps([...arranged, { ...row('x'), parent_task_id: 'a' }, { ...row('y'), due_at: null },
    { ...row('z'), completed_at: 'done' }]).map(s => s.id), ['b', 'c', 'd', 'a']);
  const manualIds = ['d', 'a', 'c', 'b'];
  assert.deepEqual(runSteps(arrangeToday(rows, { ...options, manualIds })).map(s => s.id), manualIds);
});

test('a future repeat, removal or check-off cannot become the next step', () => {
  const changed = new Map(tasks);
  changed.set('b', { ...row('b'), due_at: '2026-12-21T00:00:00Z' });
  changed.delete('c');
  const offered = advance(run, changed);
  assert.equal(offered.index, 3);
  assert.equal(offered.session, null);
  changed.delete('d');
  const done = nextOpen(offered, changed);
  assert.equal(done.index, run.steps.length);
  assert.equal(nextOpen(done, tasks), done);
});

test('a task added offline stays the next step once the server writes its time its own way', () => {
  const synced = new Map(tasks);
  synced.set('b', { ...row('b'), due_at: '2026-12-20T00:00:00+00:00' });
  assert.equal(advance(run, synced).index, 1);
  assert.equal(sameDue('2026-12-20T09:00:00+09:00', run.steps[1].due), true);
  assert.equal(sameDue('2026-12-20T00:01:00+00:00', run.steps[1].due), false);
  assert.equal(sameDue(null, run.steps[1].due), false);
});

test('restart retains only a matching session and never adopts another session on the same task', () => {
  const loaded = parseRun(JSON.stringify(run))!;
  assert.deepEqual(loaded, run);
  assert.equal(reconcile(loaded, tasks, [session], 'a', false), loaded);
  assert.equal(reconcile(run, tasks, [], undefined, false), null);
  assert.equal(reconcile(run, tasks, [{ ...session, id: 'other' }], 'a', false), null);
  assert.equal(reconcile(run, tasks, [session], 'b', false), null);
  assert.equal(reconcile(run, tasks, [{ ...session, task_id: 'b' }], 'b', false), null);
});

test('waits for optimistic start and offers once on elapsed, early finish or offline check-off', () => {
  assert.equal(reconcile(run, tasks, [], undefined, true), run);
  for (const status of ['completed', 'cancelled'] as const) {
    const sessions = [{ ...session, status }];
    const offered = reconcile(run, tasks, sessions, undefined, true)!;
    assert.deepEqual(offered, advance(run, tasks));
    assert.equal(reconcile(offered, tasks, sessions, undefined, false), offered);
    assert.equal(reconcile(offered, tasks, [session], 'a', false), null);
  }
});

test('invalid persisted cursors and duplicate steps cannot claim a focus session', () => {
  for (const bad of [{}, { ...run, index: -1 }, { ...run, index: 4 }, { ...run, index: 1.5 },
    { ...run, steps: [run.steps[0], run.steps[0]] }, { ...run, steps: [null] }, { ...run, session: 2 }]) {
    assert.equal(parseRun(JSON.stringify(bad)), null);
  }
});

test('only a waiting run claims a tap, and only its own next step can continue it', () => {
  assert.equal(waitingStep(null), undefined);
  assert.equal(waitingStep(run), undefined);
  const waiting = advance(run, tasks);
  assert.equal(waitingStep(waiting), 'b');
  assert.equal(waitingStep({ ...waiting, index: waiting.steps.length }), undefined);
  // Starting anything while a run waits would end it here, so the tap must be claimed before that.
  assert.equal(reconcile(waiting, tasks, [{ ...session, id: 'x', task_id: 'c' }], 'c', false), null);
});

test('a failed or quarantined planning book does not hold the run in loading', () => {
  assert.equal(planningBlock(undefined, undefined, false), 'loading');
  assert.equal(planningBlock(undefined, undefined, true), undefined);
  assert.equal(planningBlock({ enabled: true }, undefined, false), 'planning');
  assert.equal(planningBlock({ enabled: true }, { status: 'done' }, false), undefined);
  assert.equal(planningBlock({ enabled: false }, undefined, false), undefined);
  // A bound morning habit whose history is still unknown holds the run without guessing either way.
  assert.equal(planningBlock({ enabled: true }, false, false, false), 'loading');
  assert.equal(planningBlock({ enabled: true }, true, false, true), undefined);
  assert.equal(planningBlock({ enabled: false }, false, false, false), undefined);
});
