import { Temporal } from '@js-temporal/polyfill';

import type { Task } from './shared.ts';

// Calendar arithmetic with no React Native dependency, so data-layer rules built on it can be tested with node:test.
// `dates.ts` re-exports these for the app.

type PlainDate = Temporal.PlainDate;

/**
 * The logical "today" date when a user shifts their day boundary past midnight.
 * With `dayStartHour = 2`, 00:00–01:59 local wall time still counts as yesterday's "today",
 * including across DST spring-forward and fall-back transitions.
 */
export function logicalToday(timeZone: string, dayStartHour = 0, now: Temporal.Instant = Temporal.Now.instant()): PlainDate {
  const shift = clampDayStart(dayStartHour);
  const zoned = now.toZonedDateTimeISO(timeZone);
  return shift > 0 && zoned.hour < shift ? zoned.toPlainDate().subtract({ days: 1 }) : zoned.toPlainDate();
}

/** The logical calendar date an ISO instant falls on in `timeZone`, respecting `dayStartHour`, or null if malformed. */
export function logicalDateForInstant(iso: string, timeZone: string, dayStartHour = 0): PlainDate | null {
  if (!iso) return null;
  try {
    return logicalToday(timeZone, dayStartHour, Temporal.Instant.from(iso));
  } catch {
    return null;
  }
}

/** The hour the day boundary sits at, 0–5. */
export const clampDayStart = (dayStartHour: number): number => Math.max(0, Math.min(5, Math.round(dayStartHour || 0)));

/** The instant a logical day begins: `dayStartHour` o'clock on that date. */
export function logicalDayStart(date: PlainDate, timeZone: string, dayStartHour = 0): Temporal.Instant {
  return date.toZonedDateTime({ timeZone, plainTime: Temporal.PlainTime.from({ hour: clampDayStart(dayStartHour) }) }).toInstant();
}

function zoned(task: Pick<Task, 'due_at' | 'timezone'>): Temporal.ZonedDateTime | null {
  if (!task.due_at) return null;
  try {
    return Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone);
  } catch {
    return null;
  }
}

/** The calendar date a task is due, in the task's own time zone (the same rule the server uses). */
export function dueDate(task: Pick<Task, 'due_at' | 'timezone'>): PlainDate | null {
  return zoned(task)?.toPlainDate() ?? null;
}

/** Minutes after local midnight for a timed task, or null for all-day and unscheduled tasks. */
export function dueMinutes(task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>): number | null {
  const at = task.all_day ? null : zoned(task);
  return at ? at.hour * 60 + at.minute : null;
}

/** ISO instant for the start of `date`, or for `minutes` past its local midnight. */
export function instantFor(date: PlainDate, minutes: number | null, timeZone: string): string {
  const time = minutes === null ? undefined : Temporal.PlainTime.from({ hour: Math.floor(minutes / 60), minute: minutes % 60 });
  return date.toZonedDateTime({ timeZone, plainTime: time }).toInstant().toString();
}

export type DueBucket = 'none' | 'overdue' | 'today' | 'upcoming';

/** Classifies a task's due date relative to the logical "today" in the task's time zone. */
export function dueBucket(
  task: Pick<Task, 'due_at' | 'timezone'>,
  dayStartHour = 0,
  now: Temporal.Instant = Temporal.Now.instant(),
): DueBucket {
  const date = dueDate(task);
  if (!date) return 'none';
  const order = Temporal.PlainDate.compare(date, logicalToday(task.timezone, dayStartHour, now));
  return order < 0 ? 'overdue' : order === 0 ? 'today' : 'upcoming';
}

/** True once a timed task's moment has passed, or an all-day task is dated before logical today. */
export function isPastDue(
  task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>,
  dayStartHour = 0,
  now: Temporal.Instant = Temporal.Now.instant(),
): boolean {
  if (!task.due_at) return false;
  if (task.all_day) return dueBucket(task, dayStartHour, now) === 'overdue';
  try {
    return Temporal.Instant.compare(Temporal.Instant.from(task.due_at), now) < 0;
  } catch {
    return false;
  }
}
