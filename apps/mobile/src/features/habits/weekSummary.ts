import type { Temporal } from '@js-temporal/polyfill';

import type { StartOfWeek } from '../settings/prefs.ts';
import type { Habit, HabitLog } from '@/lib/shared';

import { dayMet, logsByDate, periodProgress } from './goal.ts';

type SummaryHabit = Pick<Habit, 'id' | 'cadence' | 'target_count' | 'start_date'>;

export interface WeekBarEntry<H> {
  habit: H;
  met: boolean;
  log: HabitLog | undefined;
}

export interface WeekBar<H> {
  date: Temporal.PlainDate;
  key: string;
  future: boolean;
  met: number;
  eligible: number;
  ratio: number;
  eligibleHabits: WeekBarEntry<H>[];
}

/**
 * The 습관 tab's week: one bar per day and the week's %. A day counts only the habits it asked for: not before a
 * habit started, not a skipped or frozen day, not a day the habit is not for (`scheduled`: 출근 / 쉬는 날, 요일 지정;
 * checked in there anyway, it shows on that day's bar but is no miss elsewhere), and a weekly habit only on a day it
 * was ticked (its other days are not misses). Today is the one exception: a weekly habit still to do today stands in
 * today's bar as open, so the bar's n/m is the same as the list of today's habits below it. In the %, a weekly habit is scored by its week instead: check-ins so far
 * against its target. Pass every habit the view keeps, not only today's: each day asks its own.
 */
export function weekHabitSummary<H extends SummaryHabit>(
  habits: H[],
  logsFor: (habit: H) => HabitLog[],
  firstDay: Temporal.PlainDate,
  today: Temporal.PlainDate,
  scheduled: (habit: H, date: string) => boolean = () => true,
  startOfWeek: StartOfWeek = firstDay.dayOfWeek === 7 ? 'sunday' : 'monday',
): { bars: WeekBar<H>[]; pct: number } {
  if (!habits.length) return { bars: [], pct: 0 };
  const todayKey = today.toString();
  // One date lookup per habit, built once, instead of searching every habit's logs for every day.
  const indexes = habits.map((habit) => logsByDate(logsFor(habit)));
  const weekProgress = (habit: H) => periodProgress(habit, logsFor(habit), todayKey, startOfWeek);
  const weekGoalMet = (habit: H) => weekProgress(habit) >= Math.max(1, habit.target_count);
  let metTotal = 0;
  let eligibleTotal = 0;

  const bars = Array.from({ length: 7 }, (_, index): WeekBar<H> => {
    const date = firstDay.add({ days: index });
    const key = date.toString();
    const future = key > todayKey;
    let met = 0;
    let eligible = 0;
    const eligibleHabits: WeekBarEntry<H>[] = [];
    habits.forEach((habit, order) => {
      if (key < habit.start_date) return;
      const log = indexes[order].get(key);
      if (log?.status === 'skipped' || log?.status === 'frozen') return;
      const isMet = dayMet(habit, log);
      const weekly = habit.cadence === 'weekly';
      const due = scheduled(habit, key);
      if (!isMet && (!due || (weekly && (key !== todayKey || weekGoalMet(habit))))) return;
      eligible += 1;
      if (isMet) met += 1;
      eligibleHabits.push({ habit, met: isMet, log });
      if (!future && !weekly && due) {
        eligibleTotal += 1;
        if (isMet) metTotal += 1;
      }
    });
    return { date, key, future, met, eligible, ratio: eligible > 0 ? met / eligible : 0, eligibleHabits };
  });

  habits.forEach((habit) => {
    if (habit.cadence !== 'weekly' || todayKey < habit.start_date) return;
    const target = Math.max(1, habit.target_count);
    eligibleTotal += target;
    metTotal += Math.min(target, weekProgress(habit));
  });

  return { bars, pct: eligibleTotal > 0 ? Math.round((metTotal / eligibleTotal) * 100) : 0 };
}
