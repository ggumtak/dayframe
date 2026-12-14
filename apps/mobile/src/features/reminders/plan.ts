import { Temporal } from '@js-temporal/polyfill';

import { clampDayStart, logicalToday } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';

import { alertTime } from './lead.ts';

export { alertTime };

export interface ReminderSettings {
  enabled: boolean;
  /** Minutes before a timed task's due time. */
  leadMinutes: 0 | 5 | 10 | 15 | 30 | 60;
  /** Local hour that an all-day task is announced on its day, or null for no alert. */
  allDayHour: number | null;
  /** Local hour for the daily Today digest summary, or null when off. */
  briefingHour?: number | null;
}

export const defaultReminderSettings: ReminderSettings = {
  enabled: true, leadMinutes: 0, allDayHour: 9, briefingHour: 8,
};

export type ReminderTask = Pick<Task, 'id' | 'title' | 'due_at' | 'all_day' | 'timezone' | 'completed_at' | 'recurrence_rule'>
  & Partial<Pick<Task, 'recurrence_mode' | 'priority'>>;

export interface PlannedReminder {
  /** Also the notification's identifier, so the same occurrence is never scheduled twice. */
  id: string;
  taskId: string;
  /** The occurrence's due time, as stored on the task. */
  occurrence: string;
  /** When the alert fires, in epoch milliseconds. */
  at: number;
}

export const REMINDER_PREFIX = 'task-';
export const SNOOZE_PREFIX = 'snooze-';
export const HABIT_SNOOZE_PREFIX = 'habit-snooze-';
export const BRIEFING_PREFIX = 'briefing-';
export const REWRITE_PREFIX = 'rewrite-';
export type ReminderTarget = { taskId: string } | { habitId: string } | { today: true } | { rewriteDate: string };

export const isReminderTime = (time: unknown): time is string =>
  typeof time === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(time);

export const reminderId = (taskId: string, occurrence: string) => REMINDER_PREFIX + taskId + '-' + Date.parse(occurrence);

/** Reads back what `reminderId` (or its snoozed copy) encoded. */
export function parseReminderId(id: string): { taskId: string; occurrence: string } | null {
  const match = /^(?:task|snooze)-([0-9a-f-]{36})-(\d+)$/.exec(id);
  return match ? { taskId: match[1], occurrence: new Date(Number(match[2])).toISOString() } : null;
}

const MAX_REPEAT_STEPS = 400;

/**
 * The alerts the device should hold: each open task's coming occurrences inside the horizon, earliest
 * first. Repeating tasks get their next few occurrences, so they still ring when the app stays closed.
 * `upcoming` returns the occurrence after a given one, or null.
 */
export function planReminders(
  tasks: ReminderTask[], settings: ReminderSettings, now: number,
  upcoming: (task: ReminderTask, after: string) => string | null,
  options: { horizonDays?: number; limit?: number; perTask?: number; leadFor?: (task: ReminderTask) => number | 'off' | undefined } = {},
): PlannedReminder[] {
  if (!settings.enabled) return [];
  const horizon = now + (options.horizonDays ?? 7) * 86_400_000;
  const planned: PlannedReminder[] = [];
  for (const task of tasks) {
    if (task.completed_at || !task.due_at) continue;
    const own = options.leadFor?.(task);
    if (own === 'off') continue;
    let occurrence: string | null = task.due_at;
    // Completion-based repeats don't have deterministic future dates until completed, so only schedule the current occurrence.
    const repeatsAhead = !!task.recurrence_rule && task.recurrence_mode !== 'completion';
    const maxPerTask = repeatsAhead ? (options.perTask ?? 4) : 1;
    const maxSteps = repeatsAhead ? MAX_REPEAT_STEPS : 1;
    let scheduled = 0;
    for (let step = 0; occurrence && scheduled < maxPerTask && step < maxSteps; step++) {
      const at = alertTime(task, occurrence, settings, own);
      if (at === null || at > horizon) break;
      if (at > now) {
        planned.push({ id: reminderId(task.id, occurrence), taskId: task.id, occurrence, at });
        scheduled += 1;
      }
      if (!repeatsAhead) break;
      const next = safely(() => upcoming(task, occurrence!));
      if (!next || Date.parse(next) <= Date.parse(occurrence)) break;
      occurrence = next;
    }
  }
  return planned.sort((a, b) => a.at - b.at).slice(0, options.limit ?? 60);
}

function safely<T>(run: () => T): T | null {
  try {
    return run();
  } catch {
    return null;
  }
}

/** A UUID that is the same every time for the same text, so a repeated "완료" tap completes once. */
export function stableUuid(text: string): string {
  let hex = '';
  for (let round = 0; hex.length < 32; round++) {
    let hash = 0x811c9dc5 ^ round;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    hex += (hash >>> 0).toString(16).padStart(8, '0');
  }
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export const HABIT_PREFIX = 'habit-';
export interface HabitReminderInput {
  id: string; time: string; timezone: string;
  /** The last day already covered by a met goal: today for a daily habit, Sunday for a weekly one. Null if not met. */
  doneThrough: string | null;
  /** The owner's day boundary (0–5 h past midnight): dates here are logical days, as in the app. */
  dayStartHour?: number;
  /** Logical days the habit is not for (요일 지정, 출근 / 쉬는 날; habits/schedule.ts): no alert on those. */
  offDates?: readonly string[];
}
export interface PlannedHabitReminder { id: string; habitId: string; date: string; at: number }

/**
 * A habit's alert for each of the coming logical days at its chosen time, skipping the days a met goal already covers
 * and the days the habit is not for.
 * With a day boundary past midnight, a time before it (01:30 with the day starting at 03:00) rings on the next
 * calendar date but belongs to the day before, the same day the app shows at that hour.
 */
export function planHabitReminders(habits: HabitReminderInput[], now: number, days = 7): PlannedHabitReminder[] {
  const planned: PlannedHabitReminder[] = [];
  for (const habit of habits) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(habit.time);
    if (!match) continue;
    const hour = Number(match[1]);
    const dayStart = clampDayStart(habit.dayStartHour ?? 0);
    const today = logicalToday(habit.timezone, dayStart, Temporal.Instant.fromEpochMilliseconds(now));
    for (let offset = 0; offset < days; offset++) {
      const date = today.add({ days: offset });
      if (habit.doneThrough && Temporal.PlainDate.compare(date, Temporal.PlainDate.from(habit.doneThrough)) <= 0) continue;
      if (habit.offDates?.includes(date.toString())) continue;
      const calendarDate = hour < dayStart ? date.add({ days: 1 }) : date;
      const at = calendarDate.toZonedDateTime({ timeZone: habit.timezone, plainTime: { hour, minute: Number(match[2]) } }).epochMilliseconds;
      if (at <= now) continue;
      planned.push({ id: HABIT_PREFIX + habit.id + '-' + date.toString(), habitId: habit.id, date: date.toString(), at });
    }
  }
  return planned;
}

export function parseHabitReminderId(id: string): { habitId: string; date: string } | null {
  const match = /^(?:habit|habit-snooze)-([0-9a-f-]{36})-(\d{4}-\d{2}-\d{2})$/.exec(id);
  return match ? { habitId: match[1], date: match[2] } : null;
}

/** Use the habit horizon and logical day, but no habit ID or notification check-in. */
export function planRewriteReminders(
  time: string | null | undefined, doneOn: string | null, timezone: string, dayStartHour: number, now: number,
) {
  if (!isReminderTime(time)) return [];
  return planHabitReminders([{ id: 'rewrite', time, timezone, dayStartHour, doneThrough: doneOn }], now)
    .map(({ date, at }) => ({ id: REWRITE_PREFIX + date, date, at }));
}

export function parseRewriteReminderId(id: string): string | null {
  const date = /^rewrite-(\d{4}-\d{2}-\d{2})$/.exec(id)?.[1];
  return date ? safely(() => Temporal.PlainDate.from(date).toString()) : null;
}

export interface PlannedBriefing {
  id: string;
  date: string;
  at: number;
  todayCount: number;
  overdueCount: number;
  topTitles: string[];
}

/**
 * Daily summary briefing at `settings.briefingHour` (e.g. 08:00), scheduled only for logical days inside the horizon
 * that actually have open tasks due or overdue — never spamming on clear days.
 */
export function planBriefingReminders(
  tasks: ReminderTask[], settings: ReminderSettings, now: number, timeZone: string,
  upcoming: (task: ReminderTask, after: string) => string | null, days = 7, dayStartHour = 0,
): PlannedBriefing[] {
  const hour = settings.briefingHour === undefined ? defaultReminderSettings.briefingHour : settings.briefingHour;
  if (!settings.enabled || hour === null || hour === undefined) return [];
  const dayStart = clampDayStart(dayStartHour);
  const baseDate = logicalToday(timeZone, dayStart, Temporal.Instant.fromEpochMilliseconds(now));
  const planned: PlannedBriefing[] = [];
  let includedOverdue = false;

  for (let offset = 0; offset < days; offset++) {
    const target = baseDate.add({ days: offset });
    const calendarDate = hour < dayStart ? target.add({ days: 1 }) : target;
    const at = calendarDate.toZonedDateTime({ timeZone, plainTime: { hour, minute: 0 } }).epochMilliseconds;
    if (at <= now) continue;

    const includeOverdue = !includedOverdue;
    includedOverdue = true;
    let overdueCount = 0;
    const dueCandidates: { title: string; priority: number; sortMs: number }[] = [];

    for (const task of tasks) {
      if (task.completed_at || !task.due_at) continue;
      const firstDate = safely(() => Temporal.Instant.from(task.due_at!).toZonedDateTimeISO(task.timezone).toPlainDate());
      if (!firstDate) continue;
      const cmp = Temporal.PlainDate.compare(firstDate, target);
      if (cmp === 0) {
        dueCandidates.push({ title: task.title, priority: task.priority ?? 4, sortMs: Date.parse(task.due_at) });
      } else if (cmp < 0) {
        const alreadyOverdueToday = Temporal.PlainDate.compare(firstDate, baseDate) < 0;
        if (includeOverdue && alreadyOverdueToday) {
          overdueCount += 1;
          dueCandidates.push({ title: task.title, priority: task.priority ?? 4, sortMs: Date.parse(task.due_at) });
        } else if (task.recurrence_rule && task.recurrence_mode !== 'completion') {
          let occ: string | null = task.due_at;
          let matchedTarget = false;
          for (let step = 0; occ && step < MAX_REPEAT_STEPS; step++) {
            const d = safely(() => Temporal.Instant.from(occ!).toZonedDateTimeISO(task.timezone).toPlainDate());
            if (!d || Temporal.PlainDate.compare(d, target) > 0) break;
            if (d.equals(target)) {
              dueCandidates.push({ title: task.title, priority: task.priority ?? 4, sortMs: Date.parse(occ) });
              matchedTarget = true;
              break;
            }
            const next = safely(() => upcoming(task, occ!));
            if (!next || Date.parse(next) <= Date.parse(occ)) break;
            occ = next;
          }
          // A repeating task due today that does not also repeat tomorrow (e.g. weekly) carries over as overdue tomorrow.
          if (!matchedTarget && includeOverdue) {
            overdueCount += 1;
            dueCandidates.push({ title: task.title, priority: task.priority ?? 4, sortMs: Date.parse(task.due_at) });
          }
        } else if (includeOverdue) {
          // Non-repeating or completion-mode repeating task due before `target` (including today's open tasks on tomorrow's briefing).
          overdueCount += 1;
          dueCandidates.push({ title: task.title, priority: task.priority ?? 4, sortMs: Date.parse(task.due_at) });
        }
      }
    }

    const todayCount = dueCandidates.length - overdueCount;
    if (todayCount + overdueCount === 0) continue;

    dueCandidates.sort((a, b) => a.priority - b.priority || a.sortMs - b.sortMs);
    planned.push({
      id: BRIEFING_PREFIX + target.toString(),
      date: target.toString(),
      at,
      todayCount,
      overdueCount,
      topTitles: dueCandidates.slice(0, 3).map((item) => item.title),
    });
  }

  return planned;
}

export function parseBriefingReminderId(id: string): { date: string } | null {
  const match = /^briefing-(\d{4}-\d{2}-\d{2})$/.exec(id);
  return match ? { date: match[1] } : null;
}
