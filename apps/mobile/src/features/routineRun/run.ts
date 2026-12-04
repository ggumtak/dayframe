import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { getDayKind } from '@/features/dayType/store';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { habitOrder, orderByIds } from '@/features/habits/habitOrder';
import { habitDisplayOrder } from '@/features/habits/layout';
import { habitDayStatus } from '@/features/habits/schedule';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday } from '@/lib/dates';
import type { Habit, HabitLog } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import guard from '../../../modules/focus-app-guard';
import { IDLE_RUN, parseRunState, type PlanHabit, runClockSeconds, type RunState, runSteps, type RunStep } from './plan';
import { routineApps } from './store';

/** True on an APK that has the routine engine (2.2.0 and later). */
export const routineRunsAvailable = (): boolean => !!guard?.routineStart;

let state: RunState = IDLE_RUN;
const listeners = new Set<() => void>();

/** Reads the engine again; called when it says something changed and whenever the app comes back in front. */
export function refreshRun(): void {
  let next = IDLE_RUN;
  try {
    next = parseRunState(guard?.routineState?.());
  } catch {
    next = IDLE_RUN;
  }
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  listeners.forEach((listener) => listener());
}

const allowedPackages = (): string[] => routineApps.get().map((app) => app.package);

let allowWired = false;
/**
 * Keeps the run in progress on the 허용 앱 list as it is now. The list is read from storage only after the app
 * starts (`get()` gives the empty initial list until then), and the owner may change it while a run is going; either
 * way the engine is told at once, so an allowed app is never closed for being missing from a stale copy.
 */
export function followAllowedApps(): void {
  if (allowWired) return;
  allowWired = true;
  routineApps.subscribe(() => {
    try {
      guard?.routineAllow?.(allowedPackages());
    } catch {
      // An older APK keeps the list the run began with.
    }
  });
}

let wired = false;
function wire(): void {
  if (wired) return;
  wired = true;
  followAllowedApps();
  refreshRun();
  try {
    guard?.addListener?.('onRoutineChange', refreshRun);
  } catch {
    // An older APK has no such event; the app-state check below still keeps the screen right.
  }
  AppState.addEventListener('change', (next) => {
    if (next === 'active') refreshRun();
  });
}

/** The routine run in progress, if any. */
export function useRoutineRun(): RunState {
  return useSyncExternalStore(
    (listener) => {
      wire();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => IDLE_RUN,
  );
}

/** Seconds left of a timed routine, or seconds spent on one that lasts until it is marked done; still while paused. */
export function useRunClock(run: RunState): number {
  const [now, setNow] = useState(() => Date.now());
  const ticking = run.active && run.pausedAt === 0;
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, run.id, run.startedAt]);
  return runClockSeconds(run, now);
}

/** Today's habits as the run planner sees them, from what is already loaded. */
export function planHabits(): PlanHabit[] {
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  const meta = getHabitMetaMap();
  const prefs = getPersonalPrefs();
  // The cache holds the server's order (newest first); a run, like every list, goes in the order the habits are listed.
  const live = orderByIds(habits.filter((habit) => !habit.archived_at), habitOrder.get());
  return habitDisplayOrder(live, (id) => meta[id], habits.map((habit) => habit.id)).map((habit) => {
    const date = logicalToday(habit.timezone, prefs.dayStartHour).toString();
    const log = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(habit.id))?.find((item) => item.log_date === date);
    const info = meta[habit.id];
    return {
      id: habit.id, name: habit.name, after: info?.after, app: info?.app, minutes: info?.minutes, pomodoro: info?.pomodoro,
      open: habitDayStatus(habit, info, log, date, getDayKind(date)) === 'open',
    };
  });
}

export function stepsFrom(habitId: string): RunStep[] {
  return runSteps(habitId, planHabits());
}

/** Starts a run at `habitId`. False, with a message on screen, when nothing could be started. */
export function startRoutineRun(habitId: string): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.');
    return false;
  }
  const steps = stepsFrom(habitId);
  if (!steps.length) {
    showToast('오늘 할 루틴이 남아 있지 않아요.');
    return false;
  }
  followAllowedApps();
  try {
    guard.routineStart(JSON.stringify(steps), allowedPackages());
  } catch {
    showToast('루틴을 시작하지 못했어요.', { tone: 'error' });
    return false;
  }
  refreshRun();
  if (!guard.isEnabled()) {
    showToast('접근성에서 ‘Dayframe 집중 앱 차단’을 켜면 다른 앱을 막고 다음 앱으로 넘어가요.', {
      actionLabel: '설정', onAction: () => { try { guard?.openSettings(); } catch { /* The same switch is in 집중 앱 차단. */ } },
    });
  }
  return true;
}

export function finishRunStep(): void {
  try { guard?.routineDone?.(); } catch { /* Nothing to finish. */ }
  refreshRun();
}

export function stopRoutineRun(): void {
  try { guard?.routineStop?.(); } catch { /* Nothing to stop. */ }
  refreshRun();
}

/** True on an APK whose routine engine can pause. */
export const routinePauseAvailable = (): boolean => !!guard?.routinePause;

/** Pauses the routine in progress (apps open freely; it ends by itself if left paused for an hour), or resumes it. */
export function toggleRoutinePause(paused: boolean): void {
  try {
    if (paused) guard?.routineResume?.();
    else guard?.routinePause?.();
  } catch {
    // Nothing to pause or resume.
  }
  refreshRun();
}
