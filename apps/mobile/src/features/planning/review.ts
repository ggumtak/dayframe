import { Temporal } from '@js-temporal/polyfill';

import { dueDate, dueMinutes, logicalToday } from '../../lib/dayMath.ts';
import { type NextOccurrence, repeatsOn } from '../../lib/occurrences.ts';
import type { Task } from '../../lib/shared.ts';
import { splitToday } from '../tasks/todayList.ts';

/**
 * One planning day built with Today's own rules (time zones, parent/subtask, logical day start). `offset` 0 is the
 * source day with its overdue tasks, yesterday counted once. `offset` 1 is the next day, which intentionally has no
 * overdue set (the leftovers are offset 0's), plus the repeating tasks projected onto `projection.date`.
 * `choices` are real open tasks only: a projected repeat can't be a priority until it exists.
 */
export function buildPlanningReview(tasks: readonly Task[], compare: (a: Task, b: Task) => number, nowMs: number, hour: number,
  offset: 0 | 1, selectedIds: readonly string[], projection?: { date: string; next: NextOccurrence }) {
  const { overdue, allOverdue, due } = splitToday(tasks, compare, nowMs, hour, offset);
  const now = Temporal.Instant.fromEpochMilliseconds(nowMs);
  const yesterday = overdue.filter(task =>
    dueDate(task)?.equals(logicalToday(task.timezone, hour, now).subtract({ days: 1 }))).length;
  const timed = due.filter(task => dueMinutes(task) !== null);
  // A priority picked elsewhere may have been rescheduled. Keep it reachable for deselection.
  const dueIds = new Set(due.map(task => task.id));
  const extra = tasks.filter(task => selectedIds.includes(task.id) && !dueIds.has(task.id));
  const projected = offset === 1 && projection
    ? repeatsOn(tasks.filter(task => !task.parent_task_id && !dueIds.has(task.id)), Temporal.PlainDate.from(projection.date),
      projection.next).sort(compare)
    : [];
  return { overdue, allOverdue, yesterday, timed, untimed: due.length - timed.length, due, choices: [...extra, ...due], projected };
}

/** Share Today's parent/subtask and timezone rules. Yesterday belongs to the overdue set exactly once. */
export function reviewTasks(tasks: Task[], compare: (a: Task, b: Task) => number, nowMs: number, hour: number, ids: readonly string[]) {
  const { overdue, allOverdue, yesterday, timed, untimed, choices } = buildPlanningReview(tasks, compare, nowMs, hour, 0, ids);
  return { overdue, allOverdue, yesterday, timed, untimed, choices };
}
