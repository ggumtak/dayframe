import { Temporal } from '@js-temporal/polyfill';

import { clampDayStart, dueMinutes, instantFor, logicalToday } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';
import type { HabitDayStatus } from '../habits/schedule.ts';

import type { TaskLink } from './taskChain.ts';

/** A dated slot is a wall-clock time on that calendar date. 01:30 on yesterday's logical
 * date is already in the past. Never reinterpret it as tomorrow or roll through midnight. */
export function placementFits(
  date: Temporal.PlainDate, minutes: number, duration: number, zone: string, dayStartHour: number, now: Temporal.Instant,
): boolean {
  if (!Number.isInteger(minutes) || !Number.isInteger(duration) || duration <= 0
    || minutes < clampDayStart(dayStartHour) * 60 || minutes + duration > 1440) return false;
  try {
    const start = Temporal.Instant.from(instantFor(date, minutes, zone));
    if (Temporal.Instant.compare(start, now) <= 0) return false;
    const local = start.toZonedDateTimeISO(zone);
    if (!local.toPlainDate().equals(date) || local.hour * 60 + local.minute !== minutes) return false;
    const midnight = date.add({ days: 1 }).toZonedDateTime(zone).toInstant();
    return Temporal.Instant.compare(start.add({ minutes: duration }), midnight) <= 0;
  } catch {
    return false;
  }
}

/** Only the current day's calendar portion is representable by the planner. */
export function placementClock(date: Temporal.PlainDate, zone: string, dayStartHour: number, now: Temporal.Instant) {
  const local = now.toZonedDateTimeISO(zone);
  if (!date.equals(logicalToday(zone, dayStartHour, now)) || !date.equals(local.toPlainDate())) return null;
  return local.hour * 60 + local.minute;
}

/** Automatic redistribution preserves the old clock, including the series time for a repeat.
 * A past time can move to tomorrow. Never silently turn a timed event into an all-day task. */
export function redistributionDate(
  task: Pick<Task, 'due_at' | 'all_day' | 'timezone' | 'recurrence_rule' | 'recurrence_local_time' | 'duration_minutes'>,
  proposed: Temporal.PlainDate, dayStartHour: number, now: Temporal.Instant,
) {
  const today = logicalToday(task.timezone, dayStartHour, now);
  if (Temporal.PlainDate.compare(proposed, today) < 0) return null;
  if (task.all_day) return proposed;
  const repeat = task.recurrence_rule && task.recurrence_local_time
    ? Temporal.PlainTime.from(task.recurrence_local_time) : null;
  const minutes = repeat ? repeat.hour * 60 + repeat.minute : dueMinutes(task);
  if (minutes === null) return null;
  const fits = (date: Temporal.PlainDate) =>
    placementFits(date, minutes, task.duration_minutes ?? 30, task.timezone, dayStartHour, now);
  if (fits(proposed)) return proposed;
  const tomorrow = today.add({ days: 1 });
  return proposed.equals(today) && fits(tomorrow) ? tomorrow : null;
}

/** An assigned time for a prerequisite is not completion. Unknown habit history is not permission. */
export function prerequisiteMet(
  link: TaskLink | undefined, isTaskOpen: (id: string) => boolean | undefined,
  habitStatus: (id: string) => HabitDayStatus | undefined,
): boolean {
  if (!link) return true;
  if (link.kind === 'task') return isTaskOpen(link.id) === false;
  const status = habitStatus(link.id);
  return status !== undefined && status !== 'open';
}
