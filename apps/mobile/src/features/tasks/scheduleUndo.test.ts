import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { nextOccurrence, occurrenceFloor, movedOccurrenceSlot } from '../../../../../supabase/functions/api/schedule.ts';
import { applyOptimisticTaskPatch } from '../../data/optimistic.ts';
import type { Task, TaskPatch } from '../../lib/shared.ts';
import { occurrenceBack, postponeTarget, restoredSchedule, scheduleEdit, scheduleUndo, seriesPatches, timeChangeScope } from './scheduleUndo.ts';

const oneOff = {
  due_at: '2026-11-30T00:00:00Z', all_day: true, recurrence_rule: null, recurrence_mode: 'schedule' as const,
  recurrence_local_time: null, occurrence_at: null,
};
const weekly = {
  due_at: '2026-11-30T01:00:00Z', all_day: false, recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO', recurrence_mode: 'schedule' as const,
  recurrence_local_time: '10:00:00', occurrence_at: '2026-11-30T01:00:00Z',
};

test('a one-off task gets every schedule field back', () => {
  const moved = { ...oneOff, due_at: '2026-12-02T00:00:00Z' };
  assert.deepEqual(scheduleUndo(oneOff, moved), {
    patch: {
      due_at: oneOff.due_at, all_day: true, recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null,
    },
  });
});

test('a repeating task moved only for this occurrence goes back with preserve_recurrence', () => {
  const moved = { ...weekly, due_at: '2026-12-02T01:00:00Z', occurrence_at: '2026-12-02T01:00:00Z' };
  assert.deepEqual(scheduleUndo(weekly, moved), {
    patch: { due_at: weekly.due_at, expected_due_at: moved.due_at, preserve_recurrence: true },
    occurrenceAt: weekly.occurrence_at,
  });
});

test('a repeating task whose series changed (new time, cleared repeat) gets its whole repeat back', () => {
  const retimed = { ...weekly, due_at: '2026-12-02T05:00:00Z', recurrence_local_time: '14:00:00' };
  const undoRetime = scheduleUndo(weekly, retimed);
  assert.equal(undoRetime.patch.preserve_recurrence, undefined);
  assert.equal(undoRetime.patch.recurrence_rule, weekly.recurrence_rule);
  assert.equal(undoRetime.patch.recurrence_local_time, '10:00:00');

  const cleared = { ...weekly, due_at: null, recurrence_rule: null, recurrence_local_time: null };
  assert.equal(scheduleUndo(weekly, cleared).patch.recurrence_rule, weekly.recurrence_rule);
});

test('undoing a change of the series keeps the weekday of a repeat whose occurrence had been moved', () => {
  // Every Monday, this week's put off to Tuesday.
  const moved = {
    ...weekly, id: 't', timezone: 'Asia/Seoul', recurrence_rule: 'FREQ=WEEKLY', recurrence_anchor_at: '2026-11-02T01:00:00Z',
    due_at: '2026-12-01T01:00:00Z', occurrence_at: '2026-11-30T01:00:00Z',
  } as Task;
  const cleared: TaskPatch = { due_at: null, all_day: false, recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null };
  const allDay: TaskPatch = { due_at: '2026-11-30T15:00:00Z', all_day: true, recurrence_local_time: null };
  const apply = (task: Task, patch: TaskPatch) => applyOptimisticTaskPatch(task, patch, movedOccurrenceSlot);
  for (const change of [cleared, allDay]) {
    const back = restoredSchedule(moved).reduce(apply, apply(moved, change));
    assert.deepEqual([back.due_at, back.occurrence_at, back.all_day, back.recurrence_local_time],
      [moved.due_at, moved.occurrence_at, false, '10:00:00']);
    const next = nextOccurrence(back.recurrence_rule!, back.timezone, back.recurrence_anchor_at!,
      occurrenceFloor(back, Temporal.Instant.from('2026-12-01T02:00:00Z')), back.all_day, back.recurrence_local_time);
    assert.equal(next, '2026-12-07T01:00:00Z');
  }
  // On its own slot, or without a repeat, one patch does it.
  assert.equal(restoredSchedule({ ...moved, occurrence_at: null }).length, 1);
  assert.equal(restoredSchedule(oneOff).length, 1);
});

test('a new time for a whole series keeps its day when the current occurrence had been moved', () => {
  // Every Monday 10:00, this week's put off to Tuesday.
  const moved = {
    ...weekly, id: 't', timezone: 'Asia/Seoul', recurrence_rule: 'FREQ=WEEKLY', recurrence_anchor_at: '2026-11-02T01:00:00Z',
    due_at: '2026-12-01T01:00:00Z', occurrence_at: '2026-11-30T01:00:00Z',
  } as Task;
  const apply = (task: Task, patch: TaskPatch) => applyOptimisticTaskPatch(task, patch, movedOccurrenceSlot);
  const after = (task: Task) => nextOccurrence(task.recurrence_rule!, task.timezone, task.recurrence_anchor_at!,
    occurrenceFloor(task, Temporal.Instant.from('2026-12-01T02:00:00Z')), task.all_day, task.recurrence_local_time);
  const retimed = seriesPatches(moved, { due_at: '2026-12-01T05:00:00Z', all_day: false, recurrence_local_time: '14:00:00' }).reduce(apply, moved);
  assert.equal(retimed.due_at, '2026-12-01T05:00:00Z');
  assert.equal(after(retimed), '2026-12-07T05:00:00Z');
  const allDay = seriesPatches(moved, { due_at: '2026-11-30T15:00:00Z', all_day: true, recurrence_local_time: null }).reduce(apply, moved);
  assert.deepEqual([allDay.due_at, allDay.all_day], ['2026-11-30T15:00:00Z', true]);
  assert.equal(after(allDay), '2026-12-06T15:00:00Z');
  // A new day, a new rule, an occurrence on its own day and a one-off stay one patch.
  const time = { due_at: '2026-12-01T05:00:00Z', all_day: false };
  assert.equal(seriesPatches(moved, { ...time, due_at: '2026-12-02T05:00:00Z' }).length, 1);
  assert.equal(seriesPatches(moved, { ...time, recurrence_rule: 'FREQ=DAILY' }).length, 1);
  assert.equal(seriesPatches({ ...moved, occurrence_at: null }, time).length, 1);
  assert.equal(seriesPatches({ ...moved, recurrence_rule: null }, time).length, 1);
});

test("에일리's edit of a repeat whose occurrence is moved keeps the series on its own day, and so does its undo", () => {
  // Every Monday at 10:00, this week's put off to Tuesday.
  const moved = {
    ...weekly, id: 't', title: '청소', timezone: 'Asia/Seoul', recurrence_rule: 'FREQ=WEEKLY', recurrence_anchor_at: '2026-11-02T01:00:00Z',
    due_at: '2026-12-01T01:00:00Z', occurrence_at: '2026-11-30T01:00:00Z',
  } as Task;
  const apply = (task: Task, patch: TaskPatch) => applyOptimisticTaskPatch(task, patch, movedOccurrenceSlot);
  const after = (task: Task) => nextOccurrence(task.recurrence_rule!, task.timezone, task.recurrence_anchor_at!,
    occurrenceFloor(task, Temporal.Instant.from('2026-12-01T00:00:00Z')), task.all_day, task.recurrence_local_time);
  assert.equal(after(moved), '2026-12-07T01:00:00Z');
  const changes: [TaskPatch, string][] = [
    [{ title: '대청소', due_at: '2026-12-01T05:00:00Z', all_day: false, recurrence_local_time: '14:00:00' }, '2026-12-07T05:00:00Z'],
    [{ title: '대청소', recurrence_mode: 'completion' }, '2026-12-07T01:00:00Z'],
  ];
  for (const [patch, next] of changes) {
    const { patches, back } = scheduleEdit(moved, patch, { title: '청소' });
    const edited = patches.reduce(apply, moved);
    assert.deepEqual([edited.title, after(edited)], ['대청소', next]);
    const undone = back.reduce(apply, edited);
    assert.deepEqual([undone.title, undone.due_at, undone.recurrence_mode, after(undone)], ['청소', moved.due_at, 'schedule', '2026-12-07T01:00:00Z']);
  }
});

test("에일리's move of a repeat to another day moves this occurrence only, as the date sheet does", () => {
  const task = {
    ...weekly, id: 't', title: '청소', timezone: 'Asia/Seoul', recurrence_rule: 'FREQ=WEEKLY', recurrence_anchor_at: '2026-11-02T01:00:00Z',
  } as Task;
  const apply = (from: Task, patch: TaskPatch) => applyOptimisticTaskPatch(from, patch, movedOccurrenceSlot);
  const after = (from: Task) => nextOccurrence(from.recurrence_rule!, from.timezone, from.recurrence_anchor_at!,
    occurrenceFloor(from, Temporal.Instant.from('2026-11-30T00:00:00Z')), from.all_day, from.recurrence_local_time);
  const tomorrow = { due_at: '2026-12-01T01:00:00Z', all_day: false, recurrence_local_time: '10:00:00' };
  for (const [patch, revert] of [[tomorrow, {}], [{ title: '대청소', ...tomorrow }, { title: '청소' }]] as [TaskPatch, TaskPatch][]) {
    const { patches, back } = scheduleEdit(task, patch, revert);
    const edited = patches.reduce(apply, task);
    assert.deepEqual([edited.title, edited.due_at, after(edited)], [patch.title ?? '청소', '2026-12-01T01:00:00Z', '2026-12-07T01:00:00Z']);
    const undone = back.reduce(apply, edited);
    assert.deepEqual([undone.title, undone.due_at, undone.occurrence_at, after(undone)], ['청소', task.due_at, null, '2026-12-07T01:00:00Z']);
  }
  // With a new rule or a new time the whole repeat is meant.
  for (const change of [{ ...tomorrow, recurrence_rule: 'FREQ=WEEKLY' }, { ...tomorrow, due_at: '2026-12-01T05:00:00Z' }]) {
    assert.equal(scheduleEdit(task, change, {}).patches[0].preserve_recurrence, undefined);
  }
});

test('undo of a skip, a check or a move of an occurrence that had been moved puts its own slot back on the server too', () => {
  // Every Friday, this week's done early on Wednesday.
  const friday = '2026-12-04T01:00:00Z', wednesday = '2026-12-02T01:00:00Z', next = '2026-12-11T01:00:00Z';
  const moved = {
    ...weekly, id: 't', timezone: 'Asia/Seoul', recurrence_rule: 'FREQ=WEEKLY', recurrence_anchor_at: '2026-11-06T01:00:00Z',
    due_at: wednesday, occurrence_at: friday,
  } as Task;
  const apply = (task: Task, patch: TaskPatch) => {
    assert.equal(Date.parse(patch.expected_due_at!), Date.parse(task.due_at!), 'the server refuses a move from another date');
    return applyOptimisticTaskPatch(task, patch, movedOccurrenceSlot);
  };
  const after = (task: Task) => nextOccurrence(task.recurrence_rule!, task.timezone, task.recurrence_anchor_at!,
    occurrenceFloor(task, Temporal.Instant.from('2026-12-02T02:00:00Z')), task.all_day, task.recurrence_local_time);
  assert.equal(after(moved), next);
  // A skip and a completion both land on the next slot.
  const gone: Task = { ...moved, due_at: next, occurrence_at: null };
  const flow = scheduleUndo(moved, gone);
  for (const back of [occurrenceBack({ due_at: wednesday, occurrence_at: friday }, next), [flow.patch, flow.then!]]) {
    const undone = back.reduce(apply, gone);
    assert.deepEqual([undone.due_at, undone.occurrence_at, after(undone)], [wednesday, friday, next]);
  }
  const toNext = { due_at: next, all_day: false, recurrence_local_time: '10:00:00' };
  const { patches, back } = scheduleEdit(moved, toNext, {});
  const undone = back.reduce(apply, patches.reduce(apply, moved));
  assert.deepEqual([undone.due_at, undone.occurrence_at], [wednesday, friday]);
  // On its own slot, or with nothing remembered, one move is enough.
  assert.equal(occurrenceBack({ due_at: friday, occurrence_at: null }, next).length, 1);
  assert.equal(occurrenceBack({ due_at: wednesday, occurrence_at: friday }, friday).length, 1);
});

test('a task gone from the open list still gets a full patch', () => {
  assert.equal(scheduleUndo(weekly, undefined).patch.recurrence_rule, weekly.recurrence_rule);
});

test('a new time from the timeline or 자동 배치 moves only this occurrence of a repeat; an all-day series is refused', () => {
  const timedRepeat = { recurrence_rule: 'FREQ=DAILY', due_at: '2026-12-04T10:00:00Z', all_day: false };
  const allDayRepeat = { ...timedRepeat, all_day: true };
  const oneOffTask = { ...timedRepeat, recurrence_rule: null };
  assert.equal(timeChangeScope(timedRepeat, true, 600, true), 'occurrence');
  assert.equal(timeChangeScope(allDayRepeat, true, 600, true), 'refuse');
  assert.equal(timeChangeScope(oneOffTask, true, 600, true), 'series');
  // The date sheet changes the series time, as before; and no new time is no change of scope.
  assert.equal(timeChangeScope(allDayRepeat, true, 600, false), 'series');
  assert.equal(timeChangeScope(timedRepeat, false, undefined, true), 'series');
});

test('내일 moves a task due ahead one day on from its own date, anything else to tomorrow', () => {
  const today = Temporal.PlainDate.from('2026-12-04');
  const d = (iso: string) => Temporal.PlainDate.from(iso);
  assert.equal(postponeTarget(d('2026-12-09'), today).toString(), '2026-12-10');
  assert.equal(postponeTarget(d('2026-12-04'), today).toString(), '2026-12-05');
  assert.equal(postponeTarget(d('2026-11-30'), today).toString(), '2026-12-05');
  assert.equal(postponeTarget(null, today).toString(), '2026-12-05');
  assert.equal(postponeTarget(d('2026-12-31'), d('2026-12-20')).toString(), '2027-01-01');
});
