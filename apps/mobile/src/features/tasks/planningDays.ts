import type { Temporal } from '@js-temporal/polyfill';

import { dueDate } from '../../lib/dayMath.ts';
import { type NextOccurrence, occurrenceDates } from '../../lib/occurrences.ts';
import type { Task } from '../../lib/shared.ts';
import { withoutNestedSubtasks } from './dayEntries.ts';

export interface DayEntries {
  real: Task[];
  previews: Task[];
}

/** Date planning and the week/month views must count the same rows, including repeats. */
export function planDays(
  tasks: readonly Task[], first: Temporal.PlainDate, last: Temporal.PlainDate, today: string,
  next: NextOccurrence, compare?: (a: Task, b: Task) => number,
) {
  const days = new Map<string, DayEntries>();
  for (const task of tasks) {
    const due = dueDate(task)?.toString();
    if (!due) continue;
    for (const date of occurrenceDates(task, first, last, next)) {
      const key = date.toString();
      if (key !== due && key < today) continue;
      const entry: DayEntries = days.get(key) ?? { real: [], previews: [] };
      (key === due ? entry.real : entry.previews).push(task);
      days.set(key, entry);
    }
  }
  for (const entry of days.values()) {
    entry.real = withoutNestedSubtasks(entry.real);
    if (compare) {
      entry.real.sort(compare);
      entry.previews.sort(compare);
    }
  }
  return days;
}

/** Never invent a default length for tasks that have no estimate. */
export function dayLoad(entry?: DayEntries) {
  let minutes = 0;
  let unknown = 0;
  let count = 0;
  if (entry) {
    for (const list of [entry.real, entry.previews]) {
      for (const task of list) {
        count++;
        if (task.duration_minutes) minutes += task.duration_minutes;
        else unknown++;
      }
    }
  }
  return { count, minutes, unknown, previews: entry?.previews.length ?? 0 };
}

/** Keep the current order within each priority. Never alter a dated task or a series here. */
export function unscheduledIds(tasks: readonly Task[]): string[] {
  return tasks.filter(t => !t.due_at && !t.recurrence_rule && !t.completed_at)
    .sort((a, b) => a.priority - b.priority).map(t => t.id);
}
