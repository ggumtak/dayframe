import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { useHabitLogsMap, useHabits } from '@/data/habits';
import { dayKindOn } from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { usePlanningBoundIds } from '@/features/planning/usePlanningRoles';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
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
  const personalPrefs = usePersonalPrefs();
  const quietWanted =
    personalPrefs.focusQuiet !== 'off'
    && personalPrefs.focusQuietUntilRoutinesDone
    && !onLongBreak;
  const blockWanted = personalPrefs.focusBlockUntilRoutinesDone && !onLongBreak;
  const lockWanted = quietWanted || blockWanted;

  const { data: habitsData } = useHabits();
  const habitsLoaded = habitsData !== undefined;
  // Planning habits are excluded before log readiness: their history never holds or arms the lock.
  const planningIds = usePlanningBoundIds();
  const live = useMemo(
    () => (habitsData ?? []).filter((habit) => !habit.archived_at && !planningIds.has(habit.id)),
    [habitsData, planningIds],
  );
  // Gate log subscriptions behind `lockWanted` so zero habit log/stats queries run when routine locks are off.
  const logsMap = useHabitLogsMap(live, lockWanted);
  const metaMap = useHabitMetaMap();
  const dayTypeState = dayTypes.useValue();
  const kindOf = useMemo(
    () => (isoDate: string) =>
      dayKindOn(isoDate, dayTypeState.kinds, dayTypeState.week, dayTypeState.custom, dayTypeState.hiddenBuiltins),
    [dayTypeState],
  );
  const timeZone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(personalPrefs.dayStartHour, timeZone);
  const [resumeAt, setResumeAt] = useState(() => Date.now());

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') setResumeAt(Date.now());
    });
    return () => sub.remove();
  }, []);

  const allLogsLoaded = useMemo(
    () => lockWanted && habitsLoaded && live.every((habit) => !logsMap.get(habit.id)?.logsPending),
    [lockWanted, habitsLoaded, live, logsMap],
  );

  useEffect(() => {
    void todayKey;
    void resumeAt;
    // Cold-start guard: while habits or their logs have not hydrated yet and a lock is still wanted, do not overwrite
    // an already-armed native lock (or falsely arm on empty pending logs); once hydrated (or turned off / long break),
    // push the exact deadline.
    if (!lockWanted) {
      releaseDayLocks();
      return;
    }
    if (!allLogsLoaded) {
      if (!quietWanted) {
        try { guard?.setDayQuietUntil?.(0); } catch { /* Older APK */ }
      }
      if (!blockWanted) {
        try { guard?.setDayBlockUntil?.(0); } catch { /* Older APK */ }
      }
      return;
    }
    const nowMs = Math.max(resumeAt, Date.now());
    const nowInstant = Temporal.Instant.fromEpochMilliseconds(nowMs);
    const dayEndMs = logicalDayEndMs(timeZone, personalPrefs.dayStartHour, nowInstant);
    const logsByHabitId = new Map<string, readonly HabitLog[]>();
    for (const habit of live) logsByHabitId.set(habit.id, logsMap.get(habit.id)?.logs ?? []);
    const pendingRoutines = countPendingRoutines(
      live,
      metaMap,
      logsByHabitId,
      nowInstant,
      personalPrefs.dayStartHour,
      personalPrefs.startOfWeek,
      kindOf,
    );
    const deadlines = routineLockDeadlines({
      quietMode: personalPrefs.focusQuiet,
      quietUntilDone: personalPrefs.focusQuietUntilRoutinesDone,
      quietDuringBreaks: personalPrefs.focusQuietBreaks,
      blockUntilDone: personalPrefs.focusBlockUntilRoutinesDone,
      pendingRoutines,
      onLongBreak,
      dayEndMs,
      nowMs,
    });
    if (!quietWanted) {
      try { guard?.setDayQuietUntil?.(0); } catch { /* Older APK */ }
    } else {
      try { guard?.setDayQuietUntil?.(deadlines.quietUntil); } catch { /* Older APK */ }
    }
    if (!blockWanted) {
      try { guard?.setDayBlockUntil?.(0); } catch { /* Older APK */ }
    } else {
      try { guard?.setDayBlockUntil?.(deadlines.blockUntil); } catch { /* Older APK */ }
    }
  }, [
    lockWanted,
    allLogsLoaded,
    quietWanted,
    blockWanted,
    todayKey,
    resumeAt,
    timeZone,
    live,
    logsMap,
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

  // Only for a sign-out: the locks last until the routines are done, also after the app is swiped away.
  useEffect(() => () => { if (!claimedAccountId()) releaseDayLocks(); }, []);
}
