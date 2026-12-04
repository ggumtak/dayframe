import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { useHabitDetails, useHabits } from '@/data/habits';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, Temporal } from '@/lib/dates';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { HabitLog } from '@/lib/shared';

import { countPendingRoutines, logicalDayEndMs, routineLockDeadlines } from './routineLock';
import { guard } from './settings';

function releaseDayLocks(): void {
  try { guard?.setDayQuietUntil?.(0); } catch { /* Older APK predates setDayQuietUntil. */ }
  try { guard?.setDayBlockUntil?.(0); } catch { /* Older APK predates setDayBlockUntil. */ }
}

// Signing out or switching accounts must never leave the phone locked by the previous account's routines.
registerAccountStoreReset(releaseDayLocks);

/**
 * Keeps Android's day-long routine locks (`setDayQuietUntil` and `setDayBlockUntil`) synchronized with today's
 * remaining open routines, personal preferences, day type, and Pomodoro long-break state.
 */
export function useRoutineLockSync(onLongBreak: boolean): void {
  const { data: habitsData } = useHabits();
  const habitsLoaded = habitsData !== undefined;
  const live = useMemo(() => (habitsData ?? []).filter((habit) => !habit.archived_at), [habitsData]);
  const details = useHabitDetails(live);
  const metaMap = useHabitMetaMap();
  const dayTypeState = dayTypes.useValue();
  const kindOf = useMemo(() => kindOfDate(dayTypeState), [dayTypeState]);
  const personalPrefs = usePersonalPrefs();
  const minute = useMinute();
  const timeZone = deviceTimeZone();
  const [resumeAt, setResumeAt] = useState(() => Date.now());

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') setResumeAt(Date.now());
    });
    return () => sub.remove();
  }, []);

  const allLogsLoaded = useMemo(
    () => habitsLoaded && live.every((habit) => !details.get(habit.id)?.logsPending),
    [habitsLoaded, live, details],
  );

  const { deadlines, quietWanted, blockWanted } = useMemo(() => {
    const nowMs = Math.max(resumeAt, minute * 60_000);
    const nowInstant = Temporal.Instant.fromEpochMilliseconds(nowMs);
    const dayEndMs = logicalDayEndMs(timeZone, personalPrefs.dayStartHour, nowInstant);
    const logsByHabitId = new Map<string, readonly HabitLog[]>();
    for (const habit of live) logsByHabitId.set(habit.id, details.get(habit.id)?.logs ?? []);
    const pendingRoutines = countPendingRoutines(
      live,
      metaMap,
      logsByHabitId,
      nowInstant,
      personalPrefs.dayStartHour,
      personalPrefs.startOfWeek,
      kindOf,
    );
    const nextDeadlines = routineLockDeadlines({
      quietMode: personalPrefs.focusQuiet,
      quietUntilDone: personalPrefs.focusQuietUntilRoutinesDone,
      quietDuringBreaks: personalPrefs.focusQuietBreaks,
      blockUntilDone: personalPrefs.focusBlockUntilRoutinesDone,
      pendingRoutines,
      onLongBreak,
      dayEndMs,
      nowMs,
    });
    return {
      deadlines: nextDeadlines,
      quietWanted:
        personalPrefs.focusQuiet !== 'off'
        && personalPrefs.focusQuietUntilRoutinesDone
        && !(onLongBreak && !personalPrefs.focusQuietBreaks),
      blockWanted: personalPrefs.focusBlockUntilRoutinesDone && !onLongBreak,
    };
  }, [
    minute,
    resumeAt,
    timeZone,
    live,
    details,
    metaMap,
    personalPrefs.dayStartHour,
    personalPrefs.startOfWeek,
    personalPrefs.focusQuiet,
    personalPrefs.focusQuietUntilRoutinesDone,
    personalPrefs.focusQuietBreaks,
    personalPrefs.focusBlockUntilRoutinesDone,
    kindOf,
    onLongBreak,
  ]);

  useEffect(() => {
    void resumeAt;
    // Cold-start guard: while habits or their logs have not hydrated yet and a lock is still wanted, do not overwrite
    // an already-armed native lock (or falsely arm on empty pending logs); once hydrated (or turned off / long break),
    // push the exact deadline.
    if (!quietWanted) {
      try { guard?.setDayQuietUntil?.(0); } catch { /* Older APK */ }
    } else if (allLogsLoaded) {
      try { guard?.setDayQuietUntil?.(deadlines.quietUntil); } catch { /* Older APK */ }
    }
    if (!blockWanted) {
      try { guard?.setDayBlockUntil?.(0); } catch { /* Older APK */ }
    } else if (allLogsLoaded) {
      try { guard?.setDayBlockUntil?.(deadlines.blockUntil); } catch { /* Older APK */ }
    }
  }, [allLogsLoaded, quietWanted, blockWanted, deadlines.quietUntil, deadlines.blockUntil, resumeAt]);

  useEffect(() => releaseDayLocks, []);
}
