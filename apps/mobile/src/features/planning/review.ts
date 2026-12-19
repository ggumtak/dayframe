import { Temporal } from '@js-temporal/polyfill';

import { dueDate, dueMinutes, logicalToday } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';
import { splitToday } from '../tasks/todayList.ts';

/** Share Today's parent/subtask and timezone rules. Yesterday belongs to the overdue set exactly once. */
export function reviewTasks(tasks: Task[], compare: (a: Task, b: Task) => number, nowMs: number, hour: number, ids: readonly string[]) {
  const { overdue, due } = splitToday(tasks, compare, nowMs, hour);
  const now = Temporal.Instant.fromEpochMilliseconds(nowMs);
  const yesterday = overdue.filter(task =>
    dueDate(task)?.equals(logicalToday(task.timezone, hour, now).subtract({ days: 1 }))).length;
  const timed = due.filter(task => dueMinutes(task) !== null);
  // A priority picked elsewhere may have been rescheduled. Keep it reachable for deselection.
  const dueIds = new Set(due.map(task => task.id));
  const extra = tasks.filter(task => ids.includes(task.id) && !dueIds.has(task.id));
  return { overdue, yesterday, timed, untimed: due.length - timed.length, choices: [...extra, ...due] };
}
