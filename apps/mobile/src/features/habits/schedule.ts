import type { Habit, HabitLog } from '@/lib/shared';

import { type DayKind, habitApplies, type HabitDays } from '../dayType/model.ts';
import { dayMet } from './goal.ts';

/**
 * Whether a habit is on today's to-do set, in one place for every surface that shows "today" for a habit: 오늘's
 * circles and list rows and its progress line, the 습관 tab, the routine bar and runs, the widget and the alerts.
 * Kept free of React Native so it can be tested on its own.
 */

/** What the owner set about which days a habit belongs to (HabitMeta). */
export interface HabitSchedule {
  /** 출근하는 날 / 쉬는 날 only, or (absent) both. */
  days?: HabitDays;
}

/**
 * How a habit stands on one day:
 * - `off`: not for that day at all (not started yet, or the other kind of day);
 * - `excused`: for that day, but the owner marked it 건너뛰기 or 쉬어가기, so it is neither to do nor done;
 * - `done`: the day's goal is met (a weekly habit: ticked that day);
 * - `open`: still to do. A weekly habit whose week is already met stays open until it is ticked that day, as before.
 */
export type HabitDayStatus = 'off' | 'excused' | 'done' | 'open';

/** Whether the habit belongs to `date` at all, before looking at what was logged. */
export function scheduledOn(
  habit: Pick<Habit, 'start_date'>, schedule: HabitSchedule | undefined, date: string, kind: DayKind,
): boolean {
  return habit.start_date <= date && habitApplies(schedule?.days, kind);
}

export function habitDayStatus(
  habit: Pick<Habit, 'start_date' | 'cadence' | 'target_count'>, schedule: HabitSchedule | undefined,
  log: Pick<HabitLog, 'status' | 'count'> | undefined, date: string, kind: DayKind,
): HabitDayStatus {
  if (!scheduledOn(habit, schedule, date, kind)) return 'off';
  if (log?.status === 'skipped' || log?.status === 'frozen') return 'excused';
  return dayMet(habit, log) ? 'done' : 'open';
}

/** On 오늘 (as a circle or a list row) and in the widget: still to do, or done and shown as done. */
export const showsToday = (status: HabitDayStatus): boolean => status === 'open' || status === 'done';
