import type { Habit, HabitLog } from '@/lib/shared';
import type { DayKind } from '../dayType/model.ts';
import type { StartOfWeek } from '../settings/prefs.ts';

import { periodProgress } from './goal.ts';
import { habitDayStatus, type HabitSchedule } from './schedule.ts';

type Target = Pick<Habit, 'start_date' | 'cadence' | 'target_count' | 'archived_at'>;

/** A compact to-do list is about goals still open. Extra check-ins after a weekly goal
 * are welcome in the full list but are never presented as work left to do. */
export function habitRemaining(
  habit: Target, schedule: HabitSchedule | undefined, logs: HabitLog[], date: string,
  dayKind: DayKind, activeKinds: readonly DayKind[], startOfWeek: StartOfWeek,
): boolean {
  if (habit.archived_at) return false;
  const log = logs.find(entry => entry.log_date === date);
  if (habitDayStatus(habit, schedule, log, date, dayKind, activeKinds) !== 'open') return false;
  return habit.cadence !== 'weekly' || periodProgress(habit, logs, date, startOfWeek) < habit.target_count;
}
