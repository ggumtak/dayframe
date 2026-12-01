import { type DayKind, habitApplies, type HabitDayFields } from '../../../../../supabase/functions/api/dayKind.ts';

// The kinds of day and what a habit stores about them are shared with the backend, whose AI connection sets them too.
export * from '../../../../../supabase/functions/api/dayKind.ts';

export interface FreezeHabit { id: string; cadence: 'daily' | 'weekly'; start_date: string; days: HabitDayFields | undefined }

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
