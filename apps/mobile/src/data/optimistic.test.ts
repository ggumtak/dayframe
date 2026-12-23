import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { Habit, HabitLog, HabitStats, Task, TaskTag } from '../lib/shared.ts';
import { writes } from './keys.ts';
import {
  applyOptimisticHabitLog, applyOptimisticHabitStats, applyOptimisticTaskPatch, applyOptimisticTaskTags,
  hasOtherPendingTaskMutation, logicalDayWindow, nextDueAfterCompleteWith, type OptimisticScheduleEngine,
} from './optimistic.ts';

// Local stand-in for backend schedule.ts (tested in root suite), so mobile tests need only apps/mobile packages.
const stubEngine: Pick<OptimisticScheduleEngine, 'occurrenceFloor' | 'nextOccurrence'> = {
  occurrenceFloor: (task, at) => {
    const due = task.due_at ? Temporal.Instant.from(task.due_at) : at;
    return Temporal.Instant.compare(due, at) > 0 ? due : at;
  },
  nextOccurrence: (rule, timezone, _anchorAt, after, allDay) => {
    const interval = Number(/INTERVAL=(\d+)/.exec(rule)?.[1] ?? 1);
    const zoned = after.toZonedDateTimeISO(timezone);
    const nextDate = zoned.toPlainDate().add({ days: interval });
    if (allDay) return nextDate.toZonedDateTime({ timeZone: timezone }).toInstant().toString();
    return nextDate.toZonedDateTime({ timeZone: timezone, plainTime: Temporal.PlainTime.from({ hour: 9, minute: 0 }) }).toInstant().toString();
  },
};

const baseTask = (over: Partial<Task> = {}): Task => ({
  id: 't1',
  user_id: 'u1',
  project_id: null,
  section_id: null,
  parent_task_id: null,
  title: '테스트',
  notes: null,
  priority: 4,
  position: 0,
  due_at: '2026-11-20T00:00:00Z',
  all_day: false,
  timezone: 'Asia/Seoul',
  recurrence_rule: null,
  recurrence_mode: 'schedule',
  recurrence_anchor_at: null,
  recurrence_local_time: null,
  occurrence_at: null,
  duration_minutes: null,
  completed_at: null,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  ...over,
});

test('applyOptimisticTaskPatch sets recurrence_anchor_at when recurrence is added so completing advances instead of deleting', () => {
  const oneOff = baseTask({ due_at: '2026-11-20T00:00:00Z', recurrence_rule: null, recurrence_anchor_at: null });
  const recurring = applyOptimisticTaskPatch(oneOff, { recurrence_rule: 'FREQ=DAILY', recurrence_mode: 'schedule' });
  assert.equal(recurring.recurrence_rule, 'FREQ=DAILY');
  assert.equal(recurring.recurrence_anchor_at, '2026-11-20T00:00:00Z');
  assert.equal(recurring.occurrence_at, null);

  // Completing before server refetch can now compute the next occurrence instead of returning null.
  const nextDue = nextDueAfterCompleteWith(recurring, stubEngine, '2026-11-20T01:00:00Z');
  assert.equal(nextDue, '2026-11-21T00:00:00Z');

  // Removing recurrence clears recurrence_anchor_at and resets recurrence_mode to schedule.
  const cleared = applyOptimisticTaskPatch(
    { ...recurring, recurrence_mode: 'completion', recurrence_local_time: '09:00:00' },
    { recurrence_rule: null },
  );
  assert.equal(cleared.recurrence_anchor_at, null);
  assert.equal(cleared.recurrence_mode, 'schedule');
  assert.equal(cleared.recurrence_local_time, null);
});

test('nextDueAfterCompleteWith uses completedAt (not wall clock now) for completion-mode repeats', () => {
  const task = baseTask({
    due_at: '2026-11-10T00:00:00Z',
    all_day: true,
    recurrence_rule: 'FREQ=DAILY;INTERVAL=3',
    recurrence_mode: 'completion',
    recurrence_anchor_at: '2026-11-10T00:00:00Z',
  });
  let receivedAfter: Temporal.Instant | null = null;
  const spyEngine: Pick<OptimisticScheduleEngine, 'occurrenceFloor' | 'nextOccurrence'> = {
    ...stubEngine,
    nextOccurrence: (rule, timezone, anchorAt, after, allDay, localTime, mode) => {
      receivedAfter = after;
      return stubEngine.nextOccurrence(rule, timezone, anchorAt, after, allDay, localTime, mode);
    },
  };
  // Completed offline on Nov 12 -> next occurrence must be 3 days after Nov 12 (Nov 15), regardless of current date.
  const nextDue = nextDueAfterCompleteWith(task, spyEngine, '2026-11-12T05:00:00Z');
  assert.equal((receivedAfter as Temporal.Instant | null)?.toString(), '2026-11-12T05:00:00Z');
  assert.ok(nextDue);
  const dueDate = Temporal.Instant.from(nextDue).toZonedDateTimeISO('Asia/Seoul').toPlainDate().toString();
  assert.equal(dueDate, '2026-11-15');
});

test('applyOptimisticTaskTags deduplicates existing and repeated tag links while detaching removed ones', () => {
  const existing: TaskTag[] = [
    { user_id: 'u1', task_id: 't1', tag_id: 'tag-a' },
    { user_id: 'u1', task_id: 't1', tag_id: 'tag-b' },
    { user_id: 'u1', task_id: 't2', tag_id: 'tag-a' },
  ];
  const updated = applyOptimisticTaskTags(existing, {
    taskId: 't1',
    attach: ['tag-a', 'tag-c', 'tag-c'],
    detach: ['tag-b'],
  });
  assert.deepEqual(
    updated.map((row) => `${row.task_id}:${row.tag_id}`),
    ['t1:tag-a', 't2:tag-a', 't1:tag-c'],
  );
});

test('hasOtherPendingTaskMutation guards onSuccess against clobbering newer queued edits on the same task', () => {
  // Only the settling mutation itself is pending -> safe to apply server response.
  assert.equal(hasOtherPendingTaskMutation([
    { mutationKey: writes.updateTask, status: 'pending', variables: { id: 't1', patch: { title: 'A' } } },
  ], 't1'), false);

  // Another mutation on a different task does not block t1.
  assert.equal(hasOtherPendingTaskMutation([
    { mutationKey: writes.updateTask, status: 'pending', variables: { id: 't1', patch: { title: 'A' } } },
    { mutationKey: writes.updateTask, status: 'pending', variables: { id: 't2', patch: { title: 'B' } } },
  ], 't1'), false);

  // A newer queued update or delete on t1 blocks t1's earlier onSuccess from clobbering it.
  assert.equal(hasOtherPendingTaskMutation([
    { mutationKey: writes.createTask, status: 'pending', variables: { id: 't1' } },
    { mutationKey: writes.updateTask, status: 'pending', variables: { id: 't1', patch: { title: 'Edited' } } },
  ], 't1'), true);

  assert.equal(hasOtherPendingTaskMutation([
    { mutationKey: writes.reopenTask, status: 'pending', variables: { id: 't1' } },
    { mutationKey: writes.deleteTask, status: 'pending', variables: 't1' },
  ], 't1'), true);

  // A settled mutation does not count.
  assert.equal(hasOtherPendingTaskMutation([
    { mutationKey: writes.createTask, status: 'success', variables: { id: 't1' } },
    { mutationKey: writes.updateTask, status: 'pending', variables: { id: 't1', patch: { title: 'Edited' } } },
  ], 't1'), false);

  // Bulk rescheduleOverdue or deleteProject conservatively blocks clobbering.
  assert.equal(hasOtherPendingTaskMutation([
    { mutationKey: writes.updateTask, status: 'pending', variables: { id: 't1', patch: { title: 'A' } } },
    { mutationKey: writes.rescheduleOverdue, status: 'pending', variables: undefined },
  ], 't1'), true);
});

test('logicalDayWindow shifts both startMs and endMs by dayStartHour', () => {
  const date = Temporal.PlainDate.from('2026-11-20');
  const pastWindow = logicalDayWindow(date, 'Asia/Seoul', 3, true);
  assert.equal(pastWindow.startMs, Date.parse('2026-11-19T18:00:00Z')); // 2026-11-20 03:00 KST
  assert.equal(pastWindow.endMs, Date.parse('2026-11-20T18:00:00Z'));   // 2026-11-21 03:00 KST

  const todayWindow = logicalDayWindow(date, 'Asia/Seoul', 3, false);
  assert.equal(todayWindow.startMs, Date.parse('2026-11-19T18:00:00Z'));
  assert.equal(todayWindow.endMs, Infinity);
});

test('applyOptimisticHabitLog and applyOptimisticHabitStats handle rapid multi-count taps and dayStartHour logical dates', () => {
  const habit: Habit = {
    id: 'h1', user_id: 'u1', created_at: '2026-11-01T00:00:00Z',
    name: '물 마시기', cadence: 'daily', target_count: 3, timezone: 'Asia/Seoul',
    start_date: '2026-11-01', archived_at: null,
  };
  const stats0: HabitStats = {
    as_of: '2026-11-20', current_streak: 4, longest_streak: 4,
    completed_periods: 4, evaluated_periods: 5, completion_rate: 0.8, current_period_count: 0,
  };

  // Rapid tap 1 -> 2 -> 3 on logical today '2026-11-20' (e.g., at 01:30 on Nov 21 with dayStartHour=3)
  const logs0: HabitLog[] = [];
  const logs1 = applyOptimisticHabitLog(logs0, { habitId: 'h1', date: '2026-11-20', status: 'completed', count: 1 }, '2026-11-20T16:30:00Z');
  const stats1 = applyOptimisticHabitStats(stats0, habit, logs0, logs1, '2026-11-20', '2026-11-20')!;
  assert.equal(stats1.current_period_count, 1);
  assert.equal(stats1.current_streak, 4);

  const logs2 = applyOptimisticHabitLog(logs1, { habitId: 'h1', date: '2026-11-20', status: 'completed', count: 2 }, '2026-11-20T16:30:01Z');
  const stats2 = applyOptimisticHabitStats(stats1, habit, logs1, logs2, '2026-11-20', '2026-11-20')!;
  assert.equal(stats2.current_period_count, 2);
  assert.equal(stats2.current_streak, 4);

  const logs3 = applyOptimisticHabitLog(logs2, { habitId: 'h1', date: '2026-11-20', status: 'completed', count: 3 }, '2026-11-20T16:30:02Z');
  const stats3 = applyOptimisticHabitStats(stats2, habit, logs2, logs3, '2026-11-20', '2026-11-20')!;
  assert.equal(stats3.current_period_count, 3);
  assert.equal(stats3.current_streak, 5);
  assert.equal(stats3.longest_streak, 5);

  // Clearing the log decrements streak back to 4.
  const logsCleared = applyOptimisticHabitLog(logs3, { habitId: 'h1', date: '2026-11-20', status: null, count: 0 });
  const statsCleared = applyOptimisticHabitStats(stats3, habit, logs3, logsCleared, '2026-11-20', '2026-11-20')!;
  assert.equal(logsCleared.length, 0);
  assert.equal(statsCleared.current_period_count, 0);
  assert.equal(statsCleared.current_streak, 4);
  assert.equal(statsCleared.longest_streak, 4);
  // A longest streak that really was as long stays when today's check is cleared.
  const tied = applyOptimisticHabitStats({ ...stats0, current_streak: 5, longest_streak: 5 }, habit, logs3, logsCleared, '2026-11-20', '2026-11-20')!;
  assert.deepEqual([tied.current_streak, tied.longest_streak], [4, 5]);
});
