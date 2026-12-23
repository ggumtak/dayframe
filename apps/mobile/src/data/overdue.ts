import { Temporal } from '@js-temporal/polyfill';

import { dueDate, dueMinutes, instantFor, logicalToday } from '../lib/dayMath.ts';
import type { Task, TaskPatch } from '../lib/shared.ts';

// "기한 지난 일 오늘로" as pure rules, so the queued write and its optimistic edit agree and can be tested.

type OverdueTask = Pick<Task, 'id' | 'due_at' | 'timezone' | 'all_day' | 'recurrence_rule' | 'recurrence_local_time'>;

const instantOf = (nowMs: number) => Temporal.Instant.fromEpochMilliseconds(nowMs);

/** Due before the owner's "today", which starts at `dayStartHour` rather than midnight. */
export function isOverdue(task: Pick<Task, 'due_at' | 'timezone'>, nowMs: number, dayStartHour = 0): boolean {
  const date = dueDate(task);
  return !!date && Temporal.PlainDate.compare(date, logicalToday(task.timezone, dayStartHour, instantOf(nowMs))) < 0;
}

/** True while the clock is past midnight but before the owner's day start, so "today" is still yesterday's date. */
export function inShiftedWindow(timeZone: string, nowMs: number, dayStartHour: number): boolean {
  const now = instantOf(nowMs);
  return !logicalToday(timeZone, dayStartHour, now).equals(now.toZonedDateTimeISO(timeZone).toPlainDate());
}

/** Rescheduled `{ due_at, all_day }` for an overdue one-off task; drops a wall-clock time that has already passed today. */
export function rescheduledOverdueFields(
  task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>,
  nowMs: number = Date.now(),
  dayStartHour = 0,
): { due_at: string; all_day: boolean } {
  const targetDay = logicalToday(task.timezone, dayStartHour, instantOf(nowMs));
  const candidate = instantFor(targetDay, dueMinutes(task), task.timezone);
  if (!task.all_day && Date.parse(candidate) < nowMs) {
    return { due_at: instantFor(targetDay, null, task.timezone), all_day: true };
  }
  return { due_at: candidate, all_day: task.all_day };
}

const localTimeMinutes = (value: string | null): number | null => {
  const match = value ? /^(\d{2}):(\d{2})/.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/**
 * Where a repeating task's current occurrence lands: today at the series' own time, as the server's RPC does
 * (kept even when that time has passed). Only the occurrence moves; the series keeps its anchor and time.
 */
export function rescheduledOccurrence(task: OverdueTask, nowMs: number, dayStartHour = 0): string {
  const targetDay = logicalToday(task.timezone, dayStartHour, instantOf(nowMs));
  const minutes = task.all_day ? null : localTimeMinutes(task.recurrence_local_time) ?? dueMinutes(task);
  return instantFor(targetDay, minutes, task.timezone);
}

export interface OverduePlan {
  /** Per-task edits sent before (or instead of) the server's calendar-day RPC. */
  patches: { id: string; patch: TaskPatch }[];
  /** Whether the server's `reschedule-overdue` RPC should move the rest. */
  useRpc: boolean;
}

/**
 * What to send for "기한 지난 일 오늘로".
 *
 * Normally the server's RPC moves every task dated before today, keeping its time and its series; only one-off
 * tasks whose time has already passed are sent first as all-day tasks. A repeating task is never patched with
 * `{ due_at, all_day }`, which would re-anchor its series and drop its time.
 *
 * Between midnight and the owner's day start, "today" is still yesterday's date, which the calendar-based RPC
 * cannot express. Then every overdue task is patched by itself: one-off tasks with their new fields, repeating
 * tasks as a one-time move of the current occurrence (`preserve_recurrence`).
 *
 * The same goes for a move tapped at `nowMs` but sent on a later day (`sentMs`): the RPC would move to the day of
 * sending, and with it what was due on the day of the tap.
 */
export function planOverdueMove(
  tasks: OverdueTask[], nowMs: number, dayStartHour: number, deviceZone: string, sentMs = nowMs,
): OverduePlan {
  const sameDay = logicalToday(deviceZone, 0, instantOf(nowMs)).equals(logicalToday(deviceZone, 0, instantOf(sentMs)));
  if (sameDay && !inShiftedWindow(deviceZone, nowMs, dayStartHour)) {
    const patches = tasks
      .filter((task) => !task.recurrence_rule && !task.all_day && isOverdue(task, nowMs))
      .map((task) => ({ task, next: rescheduledOverdueFields(task, nowMs) }))
      .filter(({ next }) => next.all_day)
      .map(({ task, next }) => ({ id: task.id, patch: next as TaskPatch }));
    return { patches, useRpc: true };
  }
  const patches = tasks.filter((task) => isOverdue(task, nowMs, dayStartHour)).map((task): { id: string; patch: TaskPatch } => (
    task.recurrence_rule
      ? {
        id: task.id,
        patch: { due_at: rescheduledOccurrence(task, nowMs, dayStartHour), expected_due_at: task.due_at!, preserve_recurrence: true },
      }
      : { id: task.id, patch: rescheduledOverdueFields(task, nowMs, dayStartHour) }
  ));
  return { patches, useRpc: false };
}
