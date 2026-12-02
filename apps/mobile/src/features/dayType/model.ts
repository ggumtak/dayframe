/** A day the owner goes to work, or a day off. Routines differ between the two. */
export type DayKind = 'work' | 'rest';
/** Which days a habit belongs to; absent means every day. */
export type HabitDays = DayKind | undefined;

/**
 * The weekdays a habit belongs to (요일 지정), ISO numbers 1 (월) to 7 (일). Absent means every day; an empty or a full
 * set is stored as absent (normalizeWeekdays).
 */
export type HabitWeekdays = readonly number[] | undefined;

/** ISO weekday of a `YYYY-MM-DD` date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
}

/** What a day is until the owner says otherwise: Monday to Friday are work days. */
export function defaultDayKind(isoDate: string): DayKind {
  return isoWeekday(isoDate) >= 6 ? 'rest' : 'work';
}

/** Sorted, distinct weekdays 1–7; undefined for none, all seven, or anything that is not a list (every day). */
export function normalizeWeekdays(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const days = [...new Set(value.filter((day): day is number => Number.isInteger(day) && day >= 1 && day <= 7))].sort((a, b) => a - b);
  return days.length === 0 || days.length === 7 ? undefined : days;
}

/** Whether `isoDate` falls on one of the habit's weekdays (always, when none are set). */
export function onWeekday(weekdays: HabitWeekdays, isoDate: string): boolean {
  const days = normalizeWeekdays(weekdays);
  return !days || days.includes(isoWeekday(isoDate));
}

export function dayKindOn(isoDate: string, chosen: Readonly<Record<string, DayKind | undefined>>): DayKind {
  return chosen[isoDate] ?? defaultDayKind(isoDate);
}

export function habitApplies(days: HabitDays, kind: DayKind): boolean {
  return !days || days === kind;
}

export interface FreezeHabit { id: string; cadence: 'daily' | 'weekly'; start_date: string; days: HabitDays; weekdays?: HabitWeekdays }

/**
 * Days a daily habit sits out (a work-day habit on a day off, and the other way round, or a weekday it is not set
 * for) are marked frozen, so its streak carries over them instead of breaking: a streak counts its scheduled days. Returns the marks to add for `dates`, and the marks made
 * earlier to take back because the day turned out to be one the habit belongs to after all.
 * `logged(habitId, date)` is the status already recorded, if any; `auto` holds the marks this made before.
 */
export function freezePlan(
  habits: readonly FreezeHabit[], dates: readonly string[], kindOf: (date: string) => DayKind,
  logged: (habitId: string, date: string) => string | undefined, auto: ReadonlySet<string>,
): { freeze: { habitId: string; date: string }[]; release: { habitId: string; date: string }[] } {
  const freeze: { habitId: string; date: string }[] = [];
  const release: { habitId: string; date: string }[] = [];
  for (const habit of habits) {
    if (habit.cadence !== 'daily') continue;
    for (const date of dates) {
      if (habit.start_date > date) continue;
      const status = logged(habit.id, date);
      const key = autoKey(habit.id, date);
      if (!habitApplies(habit.days, kindOf(date)) || !onWeekday(habit.weekdays, date)) {
        // A mark already made is not made twice: it may still be on its way, or the owner took it off by hand.
        if (status === undefined && !auto.has(key)) freeze.push({ habitId: habit.id, date });
      } else if (status === 'frozen' && auto.has(key)) {
        release.push({ habitId: habit.id, date });
      }
    }
  }
  return { freeze, release };
}

export const autoKey = (habitId: string, date: string) => habitId + '|' + date;
