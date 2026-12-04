import { Temporal } from '@js-temporal/polyfill';

import type { Habit, HabitLog } from '@/lib/shared';

import { logicalDayStart, logicalToday } from '../../lib/dayMath.ts';
import type { DayKind } from '../dayType/model.ts';
import { periodProgress } from '../habits/goal.ts';
import { habitDayStatus, type HabitSchedule } from '../habits/schedule.ts';
import type { FocusQuiet, StartOfWeek } from '../settings/prefs.ts';

/**
 * Pure rules for "오늘 루틴 완료까지 유지" (quiet notifications & chosen-app blocking until all of today's
 * scheduled routines are finished or excused, except during a Pomodoro long break). Kept free of React Native so
 * node:test can verify every edge case directly.
 */

export type LockableHabit = Pick<Habit, 'id' | 'archived_at' | 'timezone' | 'start_date' | 'cadence' | 'target_count'>;

/**
 * Epoch ms when the current logical day ends (the next logical day's `dayStartHour` in `timeZone`).
 * Used as the finite safety deadline for day-long locks so a force-stopped app can never lock past the day.
 */
export function logicalDayEndMs(
  timeZone: string,
  dayStartHour = 0,
  nowInstant: Temporal.Instant = Temporal.Now.instant(),
): number {
  try {
    const today = logicalToday(timeZone, dayStartHour, nowInstant);
    return logicalDayStart(today.add({ days: 1 }), timeZone, dayStartHour).epochMilliseconds;
  } catch {
    const today = logicalToday('UTC', dayStartHour, nowInstant);
    return logicalDayStart(today.add({ days: 1 }), 'UTC', dayStartHour).epochMilliseconds;
  }
}

/**
 * True when a habit is still pending today: live, scheduled for today (`출근/쉬는 날`, `weekdays`, `dayStartHour`),
 * not done/skipped/frozen today, and — for weekly habits — whose weekly goal has not already been reached.
 */
export function isRoutinePendingToday(
  habit: LockableHabit,
  schedule: HabitSchedule | undefined,
  logs: readonly HabitLog[],
  nowInstant: Temporal.Instant,
  dayStartHour: number,
  startOfWeek: StartOfWeek,
  kindOf: (isoDate: string) => DayKind,
): boolean {
  if (habit.archived_at) return false;
  const today = logicalToday(habit.timezone, dayStartHour, nowInstant);
  const dateIso = today.toString();
  const log = logs.find((item) => item.log_date === dateIso);
  if (habitDayStatus(habit, schedule, log, dateIso, kindOf(dateIso)) !== 'open') return false;
  if (habit.cadence === 'weekly' && periodProgress(habit, logs as HabitLog[], dateIso, startOfWeek) >= habit.target_count) {
    return false;
  }
  return true;
}

/** Counts live habits that are still pending today under the routine-lock rules. */
export function countPendingRoutines(
  habits: readonly LockableHabit[],
  metaMap: Readonly<Record<string, HabitSchedule | undefined>>,
  logsByHabitId: ReadonlyMap<string, readonly HabitLog[]>,
  nowInstant: Temporal.Instant,
  dayStartHour: number,
  startOfWeek: StartOfWeek,
  kindOf: (isoDate: string) => DayKind,
): number {
  let pending = 0;
  for (const habit of habits) {
    const logs = logsByHabitId.get(habit.id) ?? [];
    if (isRoutinePendingToday(habit, metaMap[habit.id], logs, nowInstant, dayStartHour, startOfWeek, kindOf)) {
      pending += 1;
    }
  }
  return pending;
}

export interface RoutineLockInput {
  quietMode: FocusQuiet;
  quietUntilDone: boolean;
  quietDuringBreaks: boolean;
  blockUntilDone: boolean;
  pendingRoutines: number;
  onLongBreak: boolean;
  dayEndMs: number;
  nowMs: number;
}

export interface RoutineLockDeadlines {
  quietUntil: number;
  blockUntil: number;
}

/**
 * Computes the native deadlines for day-long quiet mode and chosen-app blocking.
 * Releases immediately during a Pomodoro long break (unless `quietDuringBreaks` holds quiet mode), when all of
 * today's routines are completed/excused, when toggled off, or once the logical day ends.
 */
export function routineLockDeadlines(input: RoutineLockInput): RoutineLockDeadlines {
  const hasPending = input.pendingRoutines > 0 && input.dayEndMs > input.nowMs;
  const quietUntil =
    hasPending && input.quietMode !== 'off' && input.quietUntilDone && !(input.onLongBreak && !input.quietDuringBreaks)
      ? input.dayEndMs
      : 0;
  const blockUntil =
    hasPending && input.blockUntilDone && !input.onLongBreak
      ? input.dayEndMs
      : 0;
  return { quietUntil, blockUntil };
}
