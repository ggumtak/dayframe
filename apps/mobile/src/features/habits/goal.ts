import { Temporal } from '@js-temporal/polyfill';

import type { StartOfWeek } from '../settings/prefs.ts';
import type { Habit, HabitLog } from '@/lib/shared';

/**
 * The goal rules every habit screen shares: which period a day counts toward, how far a period has got,
 * and how one day reads on a dot or a calendar cell. Kept free of React Native so it can be tested on its own.
 */

const weekStartOf = (date: Temporal.PlainDate, startOfWeek: StartOfWeek = 'monday'): Temporal.PlainDate =>
  date.subtract({ days: startOfWeek === 'sunday' ? date.dayOfWeek % 7 : date.dayOfWeek - 1 });

/** The start of the day or week (respecting `startOfWeek`, defaulting to ISO Monday) that `date` falls in. */
export function periodStart(habit: Pick<Habit, 'cadence'>, date: string, startOfWeek: StartOfWeek = 'monday'): string {
  const day = Temporal.PlainDate.from(date);
  return (habit.cadence === 'weekly' ? weekStartOf(day, startOfWeek) : day).toString();
}

/** Weekly habits have one check-in per day, independently of their weekly target. */
export function dayTarget(habit: Pick<Habit, 'cadence' | 'target_count'>): number {
  return habit.cadence === 'weekly' ? 1 : habit.target_count;
}

/** Check-ins counted toward the period (day or week, respecting `startOfWeek`) that holds `date`. */
export function periodProgress(
  habit: Pick<Habit, 'cadence'>, logs: HabitLog[], date: string, startOfWeek: StartOfWeek = 'monday',
): number {
  const start = periodStart(habit, date, startOfWeek);
  const end = habit.cadence === 'weekly' ? Temporal.PlainDate.from(start).add({ days: 6 }).toString() : start;
  return logs.reduce((sum, log) => (
    log.status === 'completed' && log.log_date >= start && log.log_date <= end ? sum + log.count : sum
  ), 0);
}

/** The last day a met goal covers, so no alert rings until after it: `date` for a daily habit, the end of its week for a weekly one. */
export function metThrough(
  habit: Pick<Habit, 'cadence' | 'target_count'>, progress: number, date: string, startOfWeek: StartOfWeek = 'monday',
): string | null {
  if (progress < habit.target_count) return null;
  return habit.cadence === 'weekly'
    ? Temporal.PlainDate.from(periodStart(habit, date, startOfWeek)).add({ days: 6 }).toString() : date;
}

/**
 * How one day reads. A weekly habit's day counts as met once it was ticked; a daily habit's day is met only
 * at its daily goal, and is partial below it. Skipped and frozen days keep their own marks.
 */
export type DayState = 'met' | 'partial' | 'skipped' | 'frozen' | 'empty';

/** How a screen says each state, also to a screen reader. */
export const DAY_STATE_LABEL: Record<DayState, string> = {
  met: '달성', partial: '일부 달성', skipped: '건너뜀', frozen: '쉬어감', empty: '기록 없음',
};

export function dayState(habit: Pick<Habit, 'cadence' | 'target_count'>, log: Pick<HabitLog, 'status' | 'count'> | undefined): DayState {
  if (!log) return 'empty';
  if (log.status === 'skipped') return 'skipped';
  if (log.status === 'frozen') return 'frozen';
  if (log.count <= 0) return 'empty';
  return log.count >= dayTarget(habit) ? 'met' : 'partial';
}

export const dayMet = (habit: Pick<Habit, 'cadence' | 'target_count'>, log: Pick<HabitLog, 'status' | 'count'> | undefined): boolean =>
  dayState(habit, log) === 'met';

/** Logs keyed by date, built once per log list so a grid never searches the list cell by cell. */
export function logsByDate(logs: HabitLog[]): Map<string, HabitLog> {
  return new Map(logs.map((log) => [log.log_date, log]));
}

/** The seven days of the week that starts on `firstDay`. */
export function weekDates(firstDay: Temporal.PlainDate): Temporal.PlainDate[] {
  return Array.from({ length: 7 }, (_, index) => firstDay.add({ days: index }));
}

/** A month grid respecting `startOfWeek`: blanks before the 1st and after the last day so every row has seven cells. */
export function monthCells(month: Temporal.PlainYearMonth, startOfWeek: StartOfWeek = 'monday'): (Temporal.PlainDate | null)[] {
  const first = month.toPlainDate({ day: 1 });
  const lead = startOfWeek === 'sunday' ? first.dayOfWeek % 7 : first.dayOfWeek - 1;
  const cells: (Temporal.PlainDate | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= month.daysInMonth; day += 1) cells.push(month.toPlainDate({ day }));
  while (cells.length % 7) cells.push(null);
  return cells;
}

/**
 * The earliest day the overview can show: the oldest start date among the habits (logs are only kept from
 * a habit's start onward), or `fallback` when there are none.
 */
export function earliestStart(habits: Pick<Habit, 'start_date'>[], fallback: Temporal.PlainDate): Temporal.PlainDate {
  let earliest = fallback;
  for (const habit of habits) {
    const start = Temporal.PlainDate.from(habit.start_date);
    if (Temporal.PlainDate.compare(start, earliest) < 0) earliest = start;
  }
  return earliest;
}

/** Whether `date` is outside the habit's life so far: before it started or after today. */
export function outsideHabit(habit: Pick<Habit, 'start_date'>, date: Temporal.PlainDate, today: Temporal.PlainDate): boolean {
  return date.toString() < habit.start_date || Temporal.PlainDate.compare(date, today) > 0;
}
