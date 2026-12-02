import { Temporal } from '@js-temporal/polyfill';

import { dueDate, logicalToday } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared';
import type { TodayBadgeMode } from './prefs.ts';

/**
 * Whether the 오늘 tab shows its small red dot (DESIGN.md: a dot, never a number): only while a task is past its day,
 * counted from `dayStartHour` in the task's own zone, and never when 설정 → 할 일 · 시간 기준 turned it off.
 */
export function todayBadgeVisible(
  mode: TodayBadgeMode, tasks: readonly Pick<Task, 'due_at' | 'timezone'>[], dayStartHour: number, now: Temporal.Instant,
): boolean {
  if (mode === 'off') return false;
  return tasks.some((task) => {
    const date = dueDate(task);
    return !!date && Temporal.PlainDate.compare(date, logicalToday(task.timezone, dayStartHour, now)) < 0;
  });
}
