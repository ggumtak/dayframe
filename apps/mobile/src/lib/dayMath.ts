import { Temporal } from '@js-temporal/polyfill';

import type { Task } from './shared.ts';

// Calendar arithmetic with no React Native dependency, so data-layer rules built on it can be tested with node:test.
// `dates.ts` re-exports these for the app.

type PlainDate = Temporal.PlainDate;

export interface ParsedDue {
  date: PlainDate;
  isoDate: string;
  epochDay: number;
  minutes: number;
  epochMs: number;
  instant: Temporal.Instant;
}

export interface LogicalDayInfo {
  date: PlainDate;
  isoDate: string;
  epochDay: number;
}

const MS_PER_DAY = 86_400_000;
const DUE_CACHE_MAX = 2048;
const TODAY_EXPLICIT_CACHE_MAX = 64;

const dueCache = new Map<string, ParsedDue>();
let cachedNowMinute = -1;
const logicalTodayNowCache = new Map<string, LogicalDayInfo>();
const logicalTodayExplicitCache = new Map<string, LogicalDayInfo>();

/** Exact days since 1970-01-01 (UTC) for fast day deltas and comparisons without Temporal.Duration allocations. */
export function plainDateEpochDay(date: PlainDate): number {
  if (date.year >= 100) {
    return Math.floor(Date.UTC(date.year, date.month - 1, date.day) / MS_PER_DAY);
  }
  const d = new Date(0);
  d.setUTCFullYear(date.year, date.month - 1, date.day);
  d.setUTCHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / MS_PER_DAY);
}

function buildLogicalDayInfo(timeZone: string, shift: number, now: Temporal.Instant): LogicalDayInfo {
  // Every field read from a zoned time looks its offset up again, which is slow. The local time needs it once.
  const local = now.toZonedDateTimeISO(timeZone).toPlainDateTime();
  const date = shift > 0 && local.hour < shift ? local.toPlainDate().subtract({ days: 1 }) : local.toPlainDate();
  return { date, isoDate: date.toString(), epochDay: plainDateEpochDay(date) };
}

/**
 * Cached logical-today metadata (`PlainDate`, ISO date string, and epoch day).
 * When `now` is omitted, results are cached per minute keyed by `(minute, timeZone, dayStartHour)`.
 */
export function logicalTodayInfo(timeZone: string, dayStartHour = 0, now?: Temporal.Instant): LogicalDayInfo {
  const shift = clampDayStart(dayStartHour);
  if (now === undefined) {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== cachedNowMinute) {
      cachedNowMinute = minute;
      logicalTodayNowCache.clear();
    }
    const key = `${minute}\x1f${timeZone}\x1f${shift}`;
    const hit = logicalTodayNowCache.get(key);
    if (hit !== undefined) return hit;
    const info = buildLogicalDayInfo(timeZone, shift, Temporal.Now.instant());
    if (logicalTodayNowCache.size >= TODAY_EXPLICIT_CACHE_MAX) {
      const oldest = logicalTodayNowCache.keys().next().value;
      if (oldest !== undefined) logicalTodayNowCache.delete(oldest);
    }
    logicalTodayNowCache.set(key, info);
    return info;
  }
  const key = `${now.epochNanoseconds}\x1f${timeZone}\x1f${shift}`;
  const hit = logicalTodayExplicitCache.get(key);
  if (hit !== undefined) return hit;
  const info = buildLogicalDayInfo(timeZone, shift, now);
  if (logicalTodayExplicitCache.size >= TODAY_EXPLICIT_CACHE_MAX) {
    const oldest = logicalTodayExplicitCache.keys().next().value;
    if (oldest !== undefined) logicalTodayExplicitCache.delete(oldest);
  }
  logicalTodayExplicitCache.set(key, info);
  return info;
}

/** Cached logical-today metadata for an epoch-ms timestamp without allocating a Temporal.Instant on cache hits. */
export function logicalTodayInfoAtMs(timeZone: string, dayStartHour = 0, nowMs?: number): LogicalDayInfo {
  if (nowMs === undefined) return logicalTodayInfo(timeZone, dayStartHour);
  const shift = clampDayStart(dayStartHour);
  const key = `ms:${nowMs}\x1f${timeZone}\x1f${shift}`;
  const hit = logicalTodayExplicitCache.get(key);
  if (hit !== undefined) return hit;
  const info = buildLogicalDayInfo(timeZone, shift, Temporal.Instant.fromEpochMilliseconds(nowMs));
  if (logicalTodayExplicitCache.size >= TODAY_EXPLICIT_CACHE_MAX) {
    const oldest = logicalTodayExplicitCache.keys().next().value;
    if (oldest !== undefined) logicalTodayExplicitCache.delete(oldest);
  }
  logicalTodayExplicitCache.set(key, info);
  return info;
}

/**
 * The logical "today" date when a user shifts their day boundary past midnight.
 * With `dayStartHour = 2`, 00:00–01:59 local wall time still counts as yesterday's "today",
 * including across DST spring-forward and fall-back transitions.
 */
export function logicalToday(timeZone: string, dayStartHour = 0, now?: Temporal.Instant): PlainDate {
  return logicalTodayInfo(timeZone, dayStartHour, now).date;
}

/** Bounded cached decomposition of `(due_at, timezone)` into date, ISO string, epoch day, local minutes, and instant. */
export function parsedDue(task: Pick<Task, 'due_at' | 'timezone'>): ParsedDue | null {
  const iso = task.due_at;
  if (!iso) return null;
  const zone = task.timezone;
  const key = `${iso}\x1f${zone}`;
  const hit = dueCache.get(key);
  if (hit !== undefined) return hit;
  try {
    const instant = Temporal.Instant.from(iso);
    const local = instant.toZonedDateTimeISO(zone).toPlainDateTime();
    const date = local.toPlainDate();
    const entry: ParsedDue = {
      date,
      isoDate: date.toString(),
      epochDay: plainDateEpochDay(date),
      minutes: local.hour * 60 + local.minute,
      epochMs: instant.epochMilliseconds,
      instant,
    };
    if (dueCache.size >= DUE_CACHE_MAX) {
      const oldest = dueCache.keys().next().value;
      if (oldest !== undefined) dueCache.delete(oldest);
    }
    dueCache.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

/** The logical calendar date an ISO instant falls on in `timeZone`, respecting `dayStartHour`, or null if malformed. */
export function logicalDateForInstant(iso: string, timeZone: string, dayStartHour = 0): PlainDate | null {
  if (!iso) return null;
  const parsed = parsedDue({ due_at: iso, timezone: timeZone });
  if (!parsed) return null;
  const shift = clampDayStart(dayStartHour);
  return shift > 0 && parsed.minutes < shift * 60 ? parsed.date.subtract({ days: 1 }) : parsed.date;
}

/** The hour the day boundary sits at, 0–5. */
export const clampDayStart = (dayStartHour: number): number => Math.max(0, Math.min(5, Math.round(dayStartHour || 0)));

/** The instant a logical day begins: `dayStartHour` o'clock on that date. */
export function logicalDayStart(date: PlainDate, timeZone: string, dayStartHour = 0): Temporal.Instant {
  return date.toZonedDateTime({ timeZone, plainTime: Temporal.PlainTime.from({ hour: clampDayStart(dayStartHour) }) }).toInstant();
}

/** The calendar date a task is due, in the task's own time zone (the same rule the server uses). */
export function dueDate(task: Pick<Task, 'due_at' | 'timezone'>): PlainDate | null {
  return parsedDue(task)?.date ?? null;
}

/** Minutes after local midnight for a timed task, or null for all-day and unscheduled tasks. */
export function dueMinutes(task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>): number | null {
  return task.all_day ? null : (parsedDue(task)?.minutes ?? null);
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
  now?: Temporal.Instant,
): DueBucket {
  const due = parsedDue(task);
  if (!due) return 'none';
  const today = logicalTodayInfo(task.timezone, dayStartHour, now);
  return due.epochDay < today.epochDay ? 'overdue' : due.epochDay === today.epochDay ? 'today' : 'upcoming';
}

/** True once a timed task's moment has passed, or an all-day task is dated before logical today. */
export function isPastDue(
  task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>,
  dayStartHour = 0,
  now?: Temporal.Instant,
): boolean {
  if (!task.due_at) return false;
  if (task.all_day) return dueBucket(task, dayStartHour, now) === 'overdue';
  const current = now ?? Temporal.Now.instant();
  const parsed = parsedDue(task);
  if (parsed) return Temporal.Instant.compare(parsed.instant, current) < 0;
  try {
    return Temporal.Instant.compare(Temporal.Instant.from(task.due_at), current) < 0;
  } catch {
    return false;
  }
}

/** Compares two nullable ISO instants by moment, ignoring how each one is formatted. */
export function sameInstant(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) return false;
  try {
    return Temporal.Instant.compare(Temporal.Instant.from(a), Temporal.Instant.from(b)) === 0;
  } catch {
    return a === b;
  }
}
