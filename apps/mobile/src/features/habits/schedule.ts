import type { Habit, HabitLog } from '@/lib/shared';

import { type DayKind, habitApplies, type HabitDays, type HabitWeekdays, normalizeWeekdays, onWeekday } from '../dayType/model.ts';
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
  /** 요일 지정: ISO weekdays 1 (월) … 7 (일); absent means every weekday. */
  weekdays?: HabitWeekdays;
}

/**
 * How a habit stands on one day:
 * - `off`: not for that day at all (not started yet, the other kind of day, or not one of its weekdays);
 * - `excused`: for that day, but the owner marked it 건너뛰기 or 쉬어가기, so it is neither to do nor done;
 * - `done`: the day's goal is met (a weekly habit: ticked that day);
 * - `open`: still to do. A weekly habit whose week is already met stays open until it is ticked that day, as before.
 */
export type HabitDayStatus = 'off' | 'excused' | 'done' | 'open';

/**
 * Whether the habit belongs to `date` at all, before looking at what was logged: started, the right kind of day
 * (출근 / 쉬는 날) and one of its weekdays. `date` is a logical day (the day-start hour already applied).
 */
export function scheduledOn(
  habit: Pick<Habit, 'start_date'>, schedule: HabitSchedule | undefined, date: string, kind: DayKind,
  activeDayKinds?: readonly DayKind[],
): boolean {
  return habit.start_date <= date && habitApplies(schedule?.days, kind, activeDayKinds) && onWeekday(schedule?.weekdays, date);
}

export function habitDayStatus(
  habit: Pick<Habit, 'start_date' | 'cadence' | 'target_count'>, schedule: HabitSchedule | undefined,
  log: Pick<HabitLog, 'status' | 'count'> | undefined, date: string, kind: DayKind,
  activeDayKinds?: readonly DayKind[],
): HabitDayStatus {
  if (!scheduledOn(habit, schedule, date, kind, activeDayKinds)) return 'off';
  if (log?.status === 'skipped' || log?.status === 'frozen') return 'excused';
  return dayMet(habit, log) ? 'done' : 'open';
}

/** On 오늘 (as a circle or a list row) and in the widget: still to do, or done and shown as done. */
export const showsToday = (status: HabitDayStatus): boolean => status === 'open' || status === 'done';

const WEEKDAY_NAMES = ['월', '화', '수', '목', '금', '토', '일'];

/** The weekdays in the order the owner's week starts with (일 first when the week starts on Sunday). */
export function weekdayOrder(startOfWeek: 'monday' | 'sunday' = 'monday'): number[] {
  return startOfWeek === 'sunday' ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];
}

export const weekdayShortName = (day: number): string => WEEKDAY_NAMES[day - 1] ?? '';

/**
 * A short label for a row's meta: '' for every day, 평일 / 주말, the days themselves up to three (월·화), and
 * `주 N일` beyond that, so it never pushes a title out at 360 dp.
 */
export function weekdaysLabel(weekdays: HabitWeekdays, startOfWeek: 'monday' | 'sunday' = 'monday'): string {
  const days = normalizeWeekdays(weekdays);
  if (!days) return '';
  const key = days.join(',');
  if (key === '1,2,3,4,5') return '평일';
  if (key === '6,7') return '주말';
  if (days.length > 3) return `주 ${days.length}일`;
  return weekdayOrder(startOfWeek).filter((day) => days.includes(day)).map(weekdayShortName).join('·');
}

/** The 습관 tab's view filter: every habit, or those of one kind of day. It only chooses what is listed. */
export type HabitKindFilter = 'all' | DayKind;

/**
 * What the 습관 tab lists for `filter`:
 * - `filter === 'all'`: `main` holds habits for today (`todayKind`, today's weekday), and `apart` holds the rest (`오늘 아닌 습관`).
 * - Specific day-kind filter (e.g. `쉬는 날` or `짱`): `main` shows the habits belonging to that filtered day kind
 *   (matching today's weekday) in their proper time groups rather than burying them in `오늘 아닌 습관`, while `apart`
 *   holds only weekday-mismatched habits kept by the filter. It never changes what today itself is.
 */
export function habitsTabView<H extends { id: string }>(
  habits: readonly H[], scheduleOf: (habit: H) => HabitSchedule | undefined, todayIso: string, todayKind: DayKind,
  filter: HabitKindFilter, activeDayKinds?: readonly DayKind[],
): { main: H[]; apart: H[] } {
  const keeps = (habit: H) => filter === 'all' || habitApplies(scheduleOf(habit)?.days, filter, activeDayKinds);
  const activeKind = filter === 'all' ? todayKind : filter;
  const inMain = (habit: H) => habitApplies(scheduleOf(habit)?.days, activeKind, activeDayKinds) && onWeekday(scheduleOf(habit)?.weekdays, todayIso);
  const kept = habits.filter(keeps);
  return { main: kept.filter(inMain), apart: kept.filter((habit) => !inMain(habit)) };
}

/** Habits are checked in on their own day or afterwards (retroactively), never ahead: a later day only shows them. */
export const habitsCheckableOn = (dayOffset: number): boolean => dayOffset <= 0;
