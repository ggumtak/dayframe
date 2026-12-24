import { Temporal } from '@js-temporal/polyfill';

import { dueDate } from './dayMath.ts';
import type { Task } from './shared';

export type OccurrenceTask = Pick<Task, 'id' | 'due_at' | 'all_day' | 'timezone' | 'recurrence_rule' | 'recurrence_anchor_at' | 'recurrence_local_time'>
  & Partial<Pick<Task, 'occurrence_at' | 'recurrence_mode'>>;
export type NextOccurrence = (
  rule: string, timezone: string, anchorAt: string, after: Temporal.Instant,
  allDay: boolean, localTime?: string | null, mode?: 'schedule' | 'completion',
) => string;

const SIMPLE_FAST_FORWARD =
  /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=([1-9]\d*))?(?:;BYDAY=[A-Z,]+|(;BYMONTHDAY=-1))?$/;

/**
 * Advances `after` by whole rule cycles (`interval` days for DAILY, `interval * 7` days for WEEKLY,
 * `interval` months for MONTHLY, `interval` years for YEARLY) to strictly before `from`, preserving
 * series phase, wall-clock time, and month-end (`BYMONTHDAY=-1`) clamping while skipping distant spans.
 */
function fastForwardAfter(
  rule: string,
  timezone: string,
  after: Temporal.Instant,
  from: Temporal.PlainDate,
  mode?: 'schedule' | 'completion',
): Temporal.Instant {
  const match = SIMPLE_FAST_FORWARD.exec(rule);
  if (!match) return after;
  const freq = match[1];
  const interval = Number(match[2] ?? 1);
  const lastDay = Boolean(match[3]);
  const afterZoned = after.toZonedDateTimeISO(timezone);
  const afterDate = afterZoned.toPlainDate();

  if (freq === 'DAILY' || freq === 'WEEKLY') {
    const gapDays = afterDate.until(from).days;
    if (gapDays <= 1) return after;
    const cycleDays = freq === 'DAILY' ? interval : interval * 7;
    const cycles = Math.floor((gapDays - 1) / cycleDays);
    if (cycles <= 0) return after;
    return afterZoned.add({ days: cycles * cycleDays }).toInstant();
  }

  if (freq === 'MONTHLY') {
    // In completion mode without BYMONTHDAY=-1, stepping through shorter months permanently clamps days > 28.
    // Let those initial steps clamp naturally; once day <= 28, whole-cycle jumps are exact.
    if (mode === 'completion' && !lastDay && afterDate.day > 28) return after;
    const gapMonths = (from.year - afterDate.year) * 12 + (from.month - afterDate.month);
    if (gapMonths <= 1) return after;
    const cycles = Math.floor((gapMonths - 1) / interval);
    if (cycles <= 0) return after;
    const jumped = afterZoned.add({ months: cycles * interval });
    return (lastDay ? jumped.with({ day: jumped.daysInMonth }) : jumped).toInstant();
  }

  // YEARLY
  if (mode === 'completion' && afterDate.month === 2 && afterDate.day === 29) return after;
  const gapYears = from.year - afterDate.year;
  if (gapYears <= 1) return after;
  const cycles = Math.floor((gapYears - 1) / interval);
  if (cycles <= 0) return after;
  return afterZoned.add({ years: cycles * interval }).toInstant();
}

const DAY_MS = 86_400_000;
const epochDay = (date: Temporal.PlainDate) => Date.UTC(date.year, date.month - 1, date.day) / DAY_MS;

// A date never changes, so every task that falls on it shares the one made first.
const madeDays = new Map<number, { date: Temporal.PlainDate; key: string }>();
function dayOf(day: number) {
  let made = madeDays.get(day);
  if (!made) {
    const at = new Date(day * DAY_MS);
    const date = new Temporal.PlainDate(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
    if (madeDays.size >= 4096) madeDays.clear();
    madeDays.set(day, made = { date, key: date.toString() });
  }
  return made;
}

const BY_DAYS = /^FREQ=(DAILY|WEEKLY)(?:;INTERVAL=(\d+))?(?:;BYDAY=([A-Z,]+))?$/;
const WEEK = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
/** Monday is 0. The first of January 1970 was a Thursday. */
const weekday = (day: number) => (((day + 3) % 7) + 7) % 7;

/**
 * The day after `day` on which a daily or weekly series falls, for a `day` the series itself gave. Null for other rules.
 * `anchor` is the day the series counts from. One that goes on from each completion counts from any of its days.
 */
function dayStepper(rule: string, anchor: number): ((day: number) => number) | null {
  const match = BY_DAYS.exec(rule);
  if (!match) return null;
  const interval = Number(match[2] ?? 1);
  if (!interval || (match[1] === 'DAILY' && match[3])) return null;
  if (match[1] === 'DAILY') return day => day + interval;
  const days = match[3] ? match[3].split(',').map(name => WEEK.indexOf(name)) : [weekday(anchor)];
  const monday = anchor - weekday(anchor);
  return day => {
    for (let next = day + 1; ; next++) {
      if (Math.floor((next - monday) / 7) % interval === 0 && days.includes(weekday(next))) return next;
    }
  };
}

/** The due dates of the open tasks are kept, so a second look at the same series costs no time zone work. */
function zonedDay(at: string, timezone: string) {
  const date = dueDate({ due_at: at, timezone });
  if (!date) throw new RangeError('Unreadable time');
  return epochDay(date);
}

/** `occurrenceDates` as days since 1970. */
function occurrenceDays(task: OccurrenceTask, from: Temporal.PlainDate, to: Temporal.PlainDate, next: NextOccurrence, limit?: number): number[] {
  if (!task.due_at) return [];
  const first = epochDay(from), last = epochDay(to);
  // Week, month and future sections inspect the same one-off tasks. Reuse the zoned due
  // date rather than parsing the instant and calculating a recurrence budget for each pass.
  if (!task.recurrence_rule) {
    const date = dueDate(task);
    const day = date && (limit === undefined || limit > 0) ? epochDay(date) : NaN;
    return day >= first && day <= last ? [day] : [];
  }
  const maxSteps = limit ?? Math.max(120, Math.min(400, Math.max(0, last - first) + 16));
  const days: number[] = [];
  let at: string | null = task.due_at;
  for (let count = 0; at && count < maxSteps; count++) {
    let day: number;
    try {
      day = zonedDay(at, task.timezone);
    } catch {
      break;
    }
    if (day > last) break;
    if (day >= first) days.push(day);
    if (count > 0 && day >= first) {
      // A day the series gave. The rest of a daily or weekly one is counted: a time zone for each took most of the start.
      const step = dayStepper(task.recurrence_rule,
        task.recurrence_mode === 'completion' ? day : zonedDay(task.recurrence_anchor_at ?? task.due_at, task.timezone));
      if (step) {
        while (++count < maxSteps && (day = step(day)) <= last) days.push(day);
        break;
      }
    }
    try {
      // The first step also passes the slot a moved occurrence came from, so that slot is not shown twice.
      let after = Temporal.Instant.from(at);
      if (count === 0 && task.occurrence_at && Temporal.Instant.compare(Temporal.Instant.from(task.occurrence_at), after) > 0) {
        after = Temporal.Instant.from(task.occurrence_at);
      }
      if (day < first) after = fastForwardAfter(task.recurrence_rule, task.timezone, after, from, task.recurrence_mode);
      at = next(task.recurrence_rule, task.timezone, task.recurrence_anchor_at ?? task.due_at, after,
        task.all_day, task.recurrence_local_time, task.recurrence_mode);
    } catch {
      at = null;
    }
  }
  return days;
}

/**
 * Every date in [from, to] a task falls on: its current due date, and for a repeating task the dates its
 * later occurrences will fall on. Only the first is a real, completable occurrence; the rest are previews.
 */
export const occurrenceDates = (
  task: OccurrenceTask, from: Temporal.PlainDate, to: Temporal.PlainDate, next: NextOccurrence, limit?: number,
): Temporal.PlainDate[] => occurrenceDays(task, from, to, next, limit).map(day => dayOf(day).date);

/**
 * The repeating tasks whose later occurrences fall on `date` (a day after today), not counting a task actually due that
 * day: what 할 일 shows as previews for a day ahead, as 예정 does.
 */
export function repeatsOn<T extends OccurrenceTask>(tasks: readonly T[], date: Temporal.PlainDate, next: NextOccurrence): T[] {
  return tasks.filter((task) => {
    if (!task.recurrence_rule || !task.due_at) return false;
    let due: Temporal.PlainDate;
    try {
      due = Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone).toPlainDate();
    } catch {
      return false;
    }
    if (Temporal.PlainDate.compare(due, date) >= 0) return false;
    return occurrenceDates(task, date, date, next).length > 0;
  });
}

/** How many tasks fall on each date in [from, to], keyed "YYYY-MM-DD". */
export function countByDate(tasks: OccurrenceTask[], from: Temporal.PlainDate, to: Temporal.PlainDate, next: NextOccurrence): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks) {
    for (const day of occurrenceDays(task, from, to, next)) counts[dayOf(day).key] = (counts[dayOf(day).key] ?? 0) + 1;
  }
  return counts;
}

/** Words for the entry bar that put a new task on `date`; the parser reads them like typed text. */
export function datePhrase(date: Temporal.PlainDate, today: Temporal.PlainDate): string {
  const days = today.until(date).days;
  if (days === 0) return '오늘';
  if (days === 1) return '내일';
  if (days === 2) return '모레';
  // "11월 24일" means its next coming date, so a past or distant day is written out in full.
  return days > 0 && days < 300 ? date.month + '월 ' + date.day + '일' : date.toString();
}
