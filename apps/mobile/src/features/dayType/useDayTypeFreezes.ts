import { useEffect } from 'react';

import { useHabitActions, type useHabitDetails } from '@/data/habits';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { Temporal } from '@/lib/dates';
import type { Habit } from '@/lib/shared';

import { autoKey, dayKindOn, freezePlan } from './model';
import { dayTypes, recordAutoFreezes } from './store';

const LOOK_BACK_DAYS = 7;

/**
 * Keeps streaks whole across the days a habit sits out: a work-day habit on a day off (and the other way
 * round), or a day that is not one of its weekdays, gets a frozen mark for that day, for today and the week before,
 * and today's mark is taken back if the owner switches the day or its weekdays. Runs wherever today's habits are on
 * screen.
 */
export function useDayTypeFreezes(habits: Habit[], details: ReturnType<typeof useHabitDetails>, todayIso: string): void {
  const meta = useHabitMetaMap();
  const state = dayTypes.useValue();
  const actions = useHabitActions();
  useEffect(() => {
    if (!habits.length || habits.some((habit) => details.get(habit.id)?.logsPending)) return;
    const today = Temporal.PlainDate.from(todayIso);
    const dates = Array.from({ length: LOOK_BACK_DAYS }, (_, back) => today.subtract({ days: back }).toString());
    const plan = freezePlan(
      habits.map((habit) => ({
        id: habit.id, cadence: habit.cadence, start_date: habit.start_date, days: meta[habit.id]?.days, weekdays: meta[habit.id]?.weekdays,
      })),
      dates, (date) => dayKindOn(date, state.kinds),
      (id, date) => details.get(id)?.logs.find((log) => log.log_date === date)?.status,
      new Set(state.auto),
    );
    // A past day is never reopened: its streak stands as it was counted.
    const release = plan.release.filter((mark) => mark.date === todayIso);
    if (!plan.freeze.length && !release.length) return;
    for (const mark of plan.freeze) actions.setLog({ habitId: mark.habitId, date: mark.date, status: 'frozen', count: 0 }, false);
    for (const mark of release) actions.setLog({ habitId: mark.habitId, date: mark.date, status: null, count: 0 }, false);
    recordAutoFreezes(plan.freeze.map((mark) => autoKey(mark.habitId, mark.date)), release.map((mark) => autoKey(mark.habitId, mark.date)));
  }, [habits, details, meta, state, actions, todayIso]);
}
