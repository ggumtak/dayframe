import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appointmentDecision, appointments, nextAppointment, observeAppointments, observeRun, occurrence } from './appointments.ts';
import { projectKinds, reopenedTask } from '../tasks/taskKind.ts';
import type { Task } from '../../lib/shared.ts';
import { parseRun, reconcile } from './model.ts';

const run = { owner: 'me', date: '2026-12-20', steps: [{ id: 'work', due: 'date' }], index: 0, session: 'mine' };
const session = { id: 'mine', date: run.date, endsAt: null, paused: false };
const task = (id: string, at = 100) => ({ id, due_at: new Date(at).toISOString(), all_day: false, parent_task_id: null, completed_at: null });
const checks = new Set(['a', 'b']);
const items = appointments([task('b'), task('a'), task('work')], checks, 0, 500);

test('stopwatch foreground catch-up coalesces simultaneous meetings and survives restore and clock rollback', () => {
  assert.equal(nextAppointment(items, run, 10)?.at, 100);
  const result = appointmentDecision(10, 180, run, session, items)!;
  assert.ok(result.pause);
  assert.equal(result.run.pausedAlerts.length, 2);
  const restored = parseRun(JSON.stringify(result.run))!;
  assert.equal(nextAppointment(items, restored, 10), undefined);
  assert.equal(appointmentDecision(10, 100, restored, session, items), undefined);
  assert.equal(appointmentDecision(180, 90, run, session, items), undefined);
  assert.equal(appointmentDecision(100, 110, run, session, items), undefined);
  assert.equal(parseRun(JSON.stringify({ ...run, pausedAlerts: [1] })), null);
  assert.equal(parseRun(JSON.stringify({ ...run, appointment: { id: 'a', due: 'bad' } })), null);
});

test('paused stays paused, expired focus, changed owner session, rollover and deleted appointments never pause', () => {
  assert.equal(appointmentDecision(0, 100, run, { ...session, paused: true }, items)?.pause, false);
  for (const change of [{ endsAt: 100 }, { date: 'tomorrow' }, { id: 'unrelated' }]) {
    assert.equal(appointmentDecision(0, 110, run, { ...session, ...change }, items), undefined);
  }
  assert.equal(appointmentDecision(0, 100, run, session, []), undefined);
  assert.deepEqual(appointments([{ ...task('a'), completed_at: 'now' }, { ...task('b'), all_day: true }, task('a', 500)], checks, 0, 500), []);
});

test('a moved or repeating appointment has a fresh occurrence, even for the same ID', () => {
  const first = appointmentDecision(0, 110, run, session, items)!;
  const changed = appointments([task('a', 150)], checks, 0, 500);
  assert.equal(appointmentDecision(110, 120, first.run, session, changed), undefined);
  const second = appointmentDecision(110, 150, first.run, session, changed, { start: 0, end: 500 })!;
  assert.equal(second.run.appointment.due, changed[0].due);
  assert.equal(appointmentDecision(0, 160, second.run, session, items), undefined);
  const third = appointments([task('a', 190)], checks, 0, 500);
  assert.ok(appointmentDecision(150, 190, second.run, session, third)?.pause);
});

test('a new past edit cannot interrupt focus, an already scheduled boundary survives a delayed callback', () => {
  const known = new Set(items.map(occurrence));
  const updated = appointments([task('a', 80), task('b', 100)], checks, 0, 500);
  assert.deepEqual(observeAppointments(updated, 105, known).map(t => t.id), ['b']);
  assert.deepEqual(observeAppointments(updated, 105, new Set()), []);
  assert.deepEqual(observeAppointments(updated, 105), updated);
});

test('legacy ISO keys and equivalent offsets represent a single occurrence after restart', () => {
  const due = '2026-12-20T10:00:00Z';
  const equivalent = '2026-12-20T19:00:00.000+09:00';
  const restored = parseRun(JSON.stringify({ ...run, pausedAlerts: ['a|' + due, 'a|' + equivalent] }))!;
  const at = Date.parse(due);
  const live = [{ id: 'a', due: equivalent, at }];
  assert.deepEqual(restored.pausedAlerts, [occurrence(live[0])]);
  assert.equal(nextAppointment(live, restored, at - 10), undefined);
  assert.equal(appointmentDecision(at - 10, at, restored, session, live), undefined);
});

test('owned observations survive cold start: rejected past edit stays silent, scheduled crossing catches up', () => {
  const scheduled = observeRun(run, items, 10).run;
  const moved = appointments([task('a', 70), task('b')], checks, 0, 500);
  const saved = observeRun(scheduled, moved, 80);
  const restored = parseRun(JSON.stringify(saved.run))!;
  const next = observeRun(restored, moved, 110);
  assert.equal(next.run, restored);
  assert.deepEqual(next.items.map(item => item.id), ['b']);
  assert.equal(appointmentDecision(10, 110, restored, session, next.items)?.run.appointment.id, 'b');
  const empty = observeRun(scheduled, moved.slice(0, 1), 80);
  assert.deepEqual(observeRun(parseRun(JSON.stringify(empty.run))!, moved.slice(0, 1), 110).items, []);
  assert.equal(parseRun(JSON.stringify({ ...saved.run, session: 'new' }))?.observed, undefined);
});

test('an offline reopen preserves joined kind and unrelated unknowns leave ownership and deadlines intact', () => {
  const plain = task('reopen') as Task;
  const row = reopenedTask(plain, [{ ...plain, kind: 'check' }]);
  assert.equal(row.kind, 'check');
  const open = [row, { ...task('a'), kind: 'check' as const }, { ...task('work'), kind: 'focus' as const }, task('unknown')];
  const projection = projectKinds([], [], [], open);
  // The loaded links say it is not 체크만, which is enough to start it.
  assert.ok(projection.focusable.has('unknown'));
  assert.equal(reconcile(run, new Map(open.map(t => [t.id, t])),
    [{ id: 'mine', status: 'running', task_id: 'work' }], 'work', false, projection.checks), run);
  assert.ok(appointments(open, projection.checks, 0, 500).some(item => item.id === 'a'));
});
