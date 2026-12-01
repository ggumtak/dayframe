/** A day the owner goes to work, or a day off. Routines differ between the two. */
export type DayKind = 'work' | 'rest';
/** Which days a habit belongs to; absent means every day. */
export type HabitDays = DayKind | undefined;

/** What a day is until the owner says otherwise: Monday to Friday are work days. */
export function defaultDayKind(isoDate: string): DayKind {
  const [year, month, day] = isoDate.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 || weekday === 6 ? 'rest' : 'work';
}

export function dayKindOn(isoDate: string, chosen: Readonly<Record<string, DayKind | undefined>>): DayKind {
  return chosen[isoDate] ?? defaultDayKind(isoDate);
}

export function habitApplies(days: HabitDays, kind: DayKind): boolean {
  return !days || days === kind;
}

export interface FreezeHabit { id: string; cadence: 'daily' | 'weekly'; start_date: string; days: HabitDays }

/**
 * Days a daily habit sits out (a work-day habit on a day off, and the other way round) are marked frozen, so
 * its streak carries over them instead of breaking. Returns the marks to add for `dates`, and the marks made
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
      if (!habitApplies(habit.days, kindOf(date))) {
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
