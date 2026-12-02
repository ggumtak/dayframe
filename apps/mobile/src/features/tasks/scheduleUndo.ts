import type { Task, TaskPatch } from '../../lib/shared.ts';

// Pure: how to put a task's schedule back after a move (no React Native), so it can be tested with node:test.

export interface ScheduleUndo {
  patch: TaskPatch;
  /** The occurrence slot to put back in the cache when only this occurrence was moved. */
  occurrenceAt?: string | null;
}

type ScheduleFields = Pick<Task, 'due_at' | 'all_day' | 'recurrence_rule' | 'recurrence_mode' | 'recurrence_local_time' | 'occurrence_at'>;

const sameSeries = (a: ScheduleFields, b: ScheduleFields) =>
  a.recurrence_rule === b.recurrence_rule
  && (a.recurrence_mode ?? 'schedule') === (b.recurrence_mode ?? 'schedule')
  && (a.recurrence_local_time ?? null) === (b.recurrence_local_time ?? null);

/**
 * The patch that takes a task from `current` back to `before`. A repeating task whose series was left alone (only this
 * occurrence moved, such as 오늘로 or a spread of 지난 일) moves that occurrence back with `preserve_recurrence`, so the
 * series keeps its anchor; anything else restores every schedule field, repeat included.
 */
export function scheduleUndo(before: ScheduleFields, current: ScheduleFields | undefined): ScheduleUndo {
  if (before.recurrence_rule && before.due_at && current?.due_at && sameSeries(before, current)) {
    return {
      patch: { due_at: before.due_at, expected_due_at: current.due_at, preserve_recurrence: true },
      occurrenceAt: before.occurrence_at ?? null,
    };
  }
  return {
    patch: {
      due_at: before.due_at,
      all_day: before.all_day,
      recurrence_rule: before.recurrence_rule,
      recurrence_mode: before.recurrence_mode,
      recurrence_local_time: before.recurrence_local_time,
    },
  };
}
