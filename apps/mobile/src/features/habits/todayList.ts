import { Temporal } from '@js-temporal/polyfill';

import type { Habit, HabitLog } from '@/lib/shared';

import type { DayKind } from '../dayType/model.ts';
import { parsePastSchedules } from '../dayType/model.ts';
import { stepCopy } from '../habitSteps/copy.ts';
import { DAY_STATE_LABEL, dayMet, dayState } from './goal.ts';
import type { HabitDragRow } from './habitDrag.ts';
import { DAILY_MAX_TARGET } from './habitGoalChangeModel.ts';
import { type HabitSchedule, scheduledOn } from './schedule.ts';

/** What the 습관 tab says and lists for today. Free of React Native so it can be tested on its own. */

type Target = Pick<Habit, 'start_date' | 'cadence' | 'target_count' | 'archived_at'>;

/** The logical day before `date`. */
export const dayBefore = (date: string): string => Temporal.PlainDate.from(date).subtract({ days: 1 }).toString();

/**
 * Whether `date` went by with nothing recorded for a habit that was due that day. Not missed: a weekly goal (no single
 * day of it is due), a day it was not for (under its schedule of then or of now), a day marked 건너뛰기 or 쉬어가기, and
 * a day partly done. `logs` must be the habit's known history: without it nothing can be called missed.
 */
export function missedOn(
  habit: Target, schedule: (HabitSchedule & { pastSchedules?: unknown }) | undefined, logs: readonly HabitLog[],
  date: string, kind: DayKind, activeKinds?: readonly DayKind[],
): boolean {
  if (habit.archived_at || habit.cadence !== 'daily') return false;
  if (!scheduledOn(habit, schedule, date, kind, activeKinds)) return false;
  const then = parsePastSchedules(schedule?.pastSchedules).find((entry) => date < entry.until);
  if (then && !scheduledOn(habit, then, date, kind, activeKinds)) return false;
  return dayState(habit, logs.find((log) => log.log_date === date)) === 'empty';
}

/** The time groups that hold a habit, with their headings. An empty group is not worth a line. */
export function withoutEmptyGroups<H>(rows: readonly HabitDragRow<H>[]): HabitDragRow<H>[] {
  return rows.filter((row, index) => row.kind === 'habit' || rows[index + 1]?.kind === 'habit');
}

/** The one grey line under a habit's name: what tells most about today, or '' when there is nothing to say. */
export function habitLine({ habit, log, weekProgress, steps, sets, streak }: {
  habit: Pick<Habit, 'cadence' | 'target_count'>;
  log: Pick<HabitLog, 'status' | 'count'> | undefined;
  /** Days ticked this week, for a weekly goal. */
  weekProgress: number;
  steps: { done: number; total: number };
  /** Timer sets done today (`2/4세트`), or ''. */
  sets: string;
  streak: number;
}): string {
  if (log?.status === 'skipped' || log?.status === 'frozen') return DAY_STATE_LABEL[log.status];
  const weekly = habit.cadence === 'weekly';
  if (weekly) return `이번 주 ${weekProgress}/${habit.target_count}회`;
  if (!dayMet(habit, log)) {
    if (sets) return sets;
    if (steps.total) return stepCopy.count(steps.done, steps.total);
  }
  return streak > 1 ? `${streak}일 연속` : '';
}

/** Nothing more to do for it today: done, skipped, rested, or its weekly goal is met. The row stays, quieter. */
export function habitSettled(
  habit: Pick<Habit, 'cadence' | 'target_count'>, log: Pick<HabitLog, 'status' | 'count'> | undefined, weekProgress: number,
): boolean {
  return log?.status === 'skipped' || log?.status === 'frozen' || dayMet(habit, log)
    || (habit.cadence === 'weekly' && weekProgress >= habit.target_count);
}

/** A typed amount as a count to record: whole, not negative, within what the stepper allows; null when it is none. */
export function typedCount(text: string, target: number): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null;
  const count = Number(text.trim());
  return count <= maxDayCount(target) ? count : null;
}

/** The most one day can hold: twice the goal or 99, and never more than the server takes. */
export const maxDayCount = (target: number): number => Math.min(DAILY_MAX_TARGET, Math.max(target * 2, 99));
