import { useEffect } from 'react';

import { useHabitActions, type useHabitDetails } from '@/data/habits';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { Temporal } from '@/lib/dates';
import type { Habit } from '@/lib/shared';

import { autoKey, freezePlan, releaseDatesFromAuto } from './model';
import { dayTypes, kindOfDate, recordAutoFreezes } from './store';

const LOOK_BACK_DAYS = 7;

/**
 * Keeps streaks whole across the days a habit sits out: a work-day habit on a day off (and the other way
 * round), or a day that is not one of its weekdays, gets a frozen mark for that day, for today and the week before;
 * any auto-frozen mark (today or a past day) is released cleanly if the owner changes that date's day kind or the
 * habit's schedule back so it is scheduled again. Manual freezes are never touched.
 */
export function useDayTypeFreezes(habits: Habit[], details: ReturnType<typeof useHabitDetails>, todayIso: string): void {
  const meta = useHabitMetaMap();
  const state = dayTypes.useValue();
  const actions = useHabitActions();
  useEffect(() => {
    if (!habits.length || habits.some((habit) => details.get(habit.id)?.logsPending)) return;
    const today = Temporal.PlainDate.from(todayIso);
    const recentDates = Array.from({ length: LOOK_BACK_DAYS }, (_, back) => today.subtract({ days: back }).toString());
    const releaseDates = releaseDatesFromAuto(recentDates, state.auto, todayIso);
    const freezeHabits = habits.map((habit) => ({
      id: habit.id, cadence: habit.cadence, start_date: habit.start_date, days: meta[habit.id]?.days, weekdays: meta[habit.id]?.weekdays,
    }));
    const resolveKind = kindOfDate(state);
    const logged = (id: string, date: string) => details.get(id)?.logs.find((log) => log.log_date === date)?.status;
    const autoSet = new Set(state.auto);

    const { freeze } = freezePlan(freezeHabits, recentDates, resolveKind, logged, autoSet);
    const { release } = freezePlan(freezeHabits, releaseDates, resolveKind, logged, autoSet);
    if (!freeze.length && !release.length) return;
    for (const mark of freeze) actions.setLog({ habitId: mark.habitId, date: mark.date, status: 'frozen', count: 0 }, false);
    for (const mark of release) actions.setLog({ habitId: mark.habitId, date: mark.date, status: null, count: 0 }, false);
    recordAutoFreezes(freeze.map((mark) => autoKey(mark.habitId, mark.date)), release.map((mark) => autoKey(mark.habitId, mark.date)));
  }, [habits, details, meta, state, actions, todayIso]);
}
