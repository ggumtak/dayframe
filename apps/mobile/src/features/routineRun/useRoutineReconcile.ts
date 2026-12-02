import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { queryClient } from '@/data/client';
import { useHabitActions } from '@/data/habits';
import { keys } from '@/data/keys';
import { dayMet } from '@/features/habits/goal';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { api } from '@/lib/api';
import { logicalToday, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import type { Habit, HabitLog } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import guard from '../../../modules/focus-app-guard';
import { parseDone } from './plan';
import { followAllowedApps, refreshRun } from './run';

/** A stretch shorter than this is not kept as focus time, as with the focus timer. */
const MIN_FOCUS_SECONDS = 60;

/**
 * Records what a routine run finished while JavaScript slept: each routine is checked in on the day it ended,
 * and the time spent on it is kept as focus time. Runs when the app starts, comes back in front, or is told by
 * the engine that a routine just ended.
 */
export function useRoutineReconcile(): void {
  const habitActions = useHabitActions();
  const tools = useRef({ habitActions });
  useEffect(() => {
    tools.current = { habitActions };
  });

  useEffect(() => {
    if (!guard?.routineDrain) return undefined;
    // From app start: a run that is already going (or starts before the list has loaded) gets the 허용 앱 list.
    followAllowedApps();
    let busy = false;
    const reconcile = async () => {
      if (busy) return;
      busy = true;
      try {
        refreshRun();
        const done = parseDone(guard?.routineDrain?.());
        if (!done.length) return;
        const habits = queryClient.getQueryData<Habit[]>(keys.habits)
          ?? await queryClient.fetchQuery({ queryKey: keys.habits, queryFn: api.habits }).catch(() => [] as Habit[]);
        const names: string[] = [];
        for (const step of done) {
          const habit = habits.find((item) => item.id === step.id);
          if (!habit) continue;
          const date = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour, Temporal.Instant.fromEpochMilliseconds(step.endedAt)).toString();
          const logs = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(habit.id))
            ?? await queryClient.fetchQuery({ queryKey: keys.habitLogs(habit.id), queryFn: () => api.habitLogs(habit.id) }).catch(() => [] as HabitLog[]);
          const log = logs.find((item) => item.log_date === date);
          // A 뽀모도로 focus round only adds focus time; the routine's own entry checks the habit in.
          if (!step.round && !dayMet(habit, log)) {
            const count = (log?.status === 'completed' ? log.count : 0) + 1;
            tools.current.habitActions.setLog({ habitId: habit.id, date, status: 'completed', count }, false);
          }
          const seconds = Math.round((step.endedAt - step.startedAt) / 1000);
          if (seconds >= MIN_FOCUS_SECONDS) {
            // Written as one finished session, straight to the server: put through the focus timer's own queue it
            // would show up as a running session for a moment, and the timer would take it for its own.
            const id = uuid();
            void api.startFocus({
              id, habit_id: habit.id, planned_seconds: step.seconds > 0 ? step.seconds : seconds,
              started_at: new Date(step.startedAt).toISOString(),
            }).then(() => api.finishFocus(id, { status: 'completed', ended_at: new Date(step.endedAt).toISOString() }))
              .then(() => queryClient.invalidateQueries({ queryKey: keys.focus }))
              .catch(() => { /* Offline: the check-in above is queued, only the focus time of this stretch is not kept. */ });
          }
          if (!step.round) names.push(habit.name);
        }
        if (names.length) showToast(names.length === 1 ? `‘${names[0]}’ 루틴을 기록했어요.` : `루틴 ${names.length}개를 기록했어요.`);
      } finally {
        busy = false;
      }
    };
    void reconcile();
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reconcile();
    });
    let engineSub: { remove(): void } | undefined;
    try {
      engineSub = guard.addListener?.('onRoutineChange', () => void reconcile());
    } catch {
      engineSub = undefined;
    }
    return () => {
      appSub.remove();
      engineSub?.remove();
    };
  }, []);
}
