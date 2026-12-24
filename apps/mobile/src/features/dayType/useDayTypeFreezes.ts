import { useEffect } from 'react';

import { habitHistory, useHabitActions } from '@/data/habits';
import { useHabitMetaHydrated, useHabitMetaMap } from '@/features/habits/habitMeta';
import { usePlanningRoleIds } from '@/features/planning/usePlanningRoles';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import type { Habit, HabitLog } from '@/lib/shared';

import { allDayKinds, autoKey, type DayKind, dayKindOn, freezePlan, releaseDatesFromAuto, shiftDate } from './model';
import { dayTypes, recordAutoFreezes } from './store';

const LOOK_BACK_DAYS = 7;
/** Automatic marks with a check over them. Their day may be given back (실행 취소) or cleared. */
const checkedOver = new Set<string>();

type HabitLogEntry = { logs: readonly HabitLog[]; logsReady?: boolean };

/**
 * Keeps streaks whole across the days a habit sits out: a work-day habit on a day off (and the other way
 * round), or a day that is not one of its weekdays, gets a frozen mark for that day, for today and the week before;
 * any auto-frozen mark (today or a past day) is released cleanly if the owner changes that date's day kind back so it
 * is scheduled again. A new schedule of the habit counts from today: the days it sat out before stay excused
 * (`pastSchedules`). A day off that was checked and cleared again sits out once more.
 * Manual freezes are never touched.
 */
export function useDayTypeFreezes(
  habits: Habit[],
  details: ReadonlyMap<string, HabitLogEntry>,
  todayIso?: string,
): void {
  const { dayStartHour } = usePersonalPrefs();
  const logicalTodayIso = useLogicalTodayKey(dayStartHour);
  const effectiveTodayIso = todayIso ?? logicalTodayIso;
  const meta = useHabitMetaMap();
  const metaHydrated = useHabitMetaHydrated();
  const state = dayTypes.useValue();
  const dayTypesHydrated = dayTypes.useHydrated();
  const actions = useHabitActions();
  // A bound planning habit is due every day; a frozen mark would read as a skipped morning and settle it.
  const planning = usePlanningRoleIds();
  useEffect(() => {
    if (!dayTypesHydrated || !metaHydrated || !planning.ready || !habits.length) return;
    // Recheck the live cache here: another screen may have refreshed or edited it after render.
    const history = new Map<string, readonly HabitLog[]>();
    const dailyHabits = habits.filter(habit => {
      if (habit.cadence !== 'daily' || planning.ids.has(habit.id) || !details.get(habit.id)?.logsReady) return false;
      const logs = habitHistory(habit.id, effectiveTodayIso, true);
      if (!logs) return false;
      history.set(habit.id, logs);
      return true;
    });
    if (!dailyHabits.length) return;

    const activeIds = allDayKinds(state.custom, state.hiddenBuiltins).map((opt) => opt.id);
    const recentDates = Array.from({ length: LOOK_BACK_DAYS }, (_, back) => shiftDate(effectiveTodayIso, -back));
    const releaseDates = releaseDatesFromAuto(recentDates, state.auto, effectiveTodayIso);
    const relevantDates = new Set(releaseDates);

    // Build an O(1) Map<log_date, HabitLog> per daily habit restricted to relevant dates instead of O(L) .find() loops.
    const logsByHabit = new Map<string, Map<string, HabitLog>>();
    for (const habit of dailyHabits) {
      const byDate = new Map<string, HabitLog>();
      for (const log of history.get(habit.id)!) {
        if (relevantDates.has(log.log_date)) byDate.set(log.log_date, log);
      }
      logsByHabit.set(habit.id, byDate);
    }

    // Group each habit's own auto-frozen dates (<= today) so release checks never scan O(H × 365).
    const autoDatesByHabit = new Map<string, Set<string>>();
    for (const key of state.auto) {
      const sep = key.indexOf('|');
      if (sep < 0) continue;
      const habitId = key.slice(0, sep);
      const date = key.slice(sep + 1);
      if (!date || date > effectiveTodayIso) continue;
      let dates = autoDatesByHabit.get(habitId);
      if (!dates) {
        dates = new Set();
        autoDatesByHabit.set(habitId, dates);
      }
      dates.add(date);
    }

    const freezeHabits = dailyHabits.map((habit) => ({
      id: habit.id, cadence: habit.cadence, start_date: habit.start_date, days: meta[habit.id]?.days, weekdays: meta[habit.id]?.weekdays,
      pastSchedules: meta[habit.id]?.pastSchedules,
    }));

    const kindCache = new Map<string, DayKind>();
    const resolveKind = (date: string): DayKind => {
      let kind = kindCache.get(date);
      if (kind === undefined) {
        kind = dayKindOn(date, state.kinds, state.week, state.custom, state.hiddenBuiltins);
        kindCache.set(date, kind);
      }
      return kind;
    };
    const logged = (id: string, date: string) => logsByHabit.get(id)?.get(date)?.status;
    const autoSet = new Set(state.auto);

    const { freeze } = freezePlan(freezeHabits, recentDates, resolveKind, logged, autoSet, activeIds);
    const release: { habitId: string; date: string }[] = [];
    const cleared: string[] = [];
    for (const habit of freezeHabits) {
      const habitAutoDates = autoDatesByHabit.get(habit.id);
      if (!habitAutoDates?.size) continue;
      const plan = freezePlan([habit], [...habitAutoDates], resolveKind, logged, autoSet, activeIds);
      for (const item of plan.release) release.push(item);
      // A check took the mark's place and is gone again, with no mark back: forgotten here, the day sits out once more.
      for (const date of habitAutoDates) {
        const key = autoKey(habit.id, date), status = logged(habit.id, date);
        if (status === 'completed') checkedOver.add(key);
        else if (checkedOver.delete(key) && !status) cleared.push(key);
      }
    }

    if (!freeze.length && !release.length && !cleared.length) return;
    const frozen = freeze.filter(mark => actions.setLog({ habitId: mark.habitId, date: mark.date, status: 'frozen', count: 0 }, false));
    const released = release.filter(mark => actions.setLog({ habitId: mark.habitId, date: mark.date, status: null, count: 0 }, false));
    recordAutoFreezes(frozen.map(mark => autoKey(mark.habitId, mark.date)), [...released.map(mark => autoKey(mark.habitId, mark.date)), ...cleared]);
  }, [dayTypesHydrated, metaHydrated, planning, habits, details, meta, state, actions, effectiveTodayIso]);
}
