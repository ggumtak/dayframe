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
import {
  allOpenRunSteps, IDLE_RUN, parseRunState, type PlanHabit, runClockSeconds, type RunState, runSteps, type RunStep,
} from './plan';
import { routineApps } from './store';

/** True on an APK that has the routine engine (2.2.0 and later). */
export const routineRunsAvailable = (): boolean => !!guard?.routineStart;

let state: RunState = IDLE_RUN;
let activeSteps: RunStep[] = [];
const syncedAtByState = new WeakMap<RunState, number>();
const listeners = new Set<() => void>();

/** Reads the engine again; called when it says something changed and whenever the app comes back in front. */
export function refreshRun(): void {
  let next = IDLE_RUN;
  try {
    next = parseRunState(guard?.routineState?.());
  } catch {
    next = IDLE_RUN;
  }
  const now = Date.now();
  if (!next.active) activeSteps = [];
  if (JSON.stringify(next) === JSON.stringify(state)) {
    if (state.active) syncedAtByState.set(state, now);
    return;
  }
  syncedAtByState.set(next, now);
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
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') setNow(Date.now());
    });
    return () => {
      clearInterval(timer);
      appSub.remove();
    };
  }, [ticking, run.id, run.startedAt, run.endsAt]);
  const syncedAt = syncedAtByState.get(run) ?? 0;
  return runClockSeconds(run, now, syncedAt);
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

/** IDs of steps known to be currently running or queued in the active run. */
export function queuedRoutineIds(run: RunState): Set<string> {
  const ids = new Set<string>();
  if (!run.active) return ids;
  ids.add(run.id);
  const currentIdx = activeSteps.findIndex((step) => step.id === run.id);
  if (currentIdx >= 0) {
    for (const step of activeSteps.slice(currentIdx)) ids.add(step.id);
  }
  return ids;
}

function launchRunSteps(steps: RunStep[]): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.');
    return false;
  }
  if (!steps.length) {
    showToast('오늘 할 루틴이 남아 있지 않아요.');
    return false;
  }
  followAllowedApps();
  try {
    activeSteps = steps;
    guard.routineStart(JSON.stringify(steps), allowedPackages());
  } catch {
    activeSteps = [];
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

/** Starts a run at `habitId`. False, with a message on screen, when nothing could be started. */
export function startRoutineRun(habitId: string): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.');
    return false;
  }
  return launchRunSteps(stepsFrom(habitId));
}

/** Starts all open routines today in display order as one continuous native run. */
export function startAllOpenRoutines(): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.');
    return false;
  }
  return launchRunSteps(allOpenRunSteps(planHabits()));
}

/**
 * Appends `habitId` (and its chain) to the end of the active native run with zero interruption to the current step,
 * timer, or Do Not Disturb state.
 */
export function appendRoutineRun(habitId: string): boolean {
  if (!guard?.routineAppend) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.');
    return false;
  }
  const steps = stepsFrom(habitId);
  if (!steps.length) {
    showToast('오늘 할 루틴이 남아 있지 않아요.');
    return false;
  }
  const currentIdx = state.active ? activeSteps.findIndex((step) => step.id === state.id) : -1;
  const queuedIds = queuedRoutineIds(state);
  const toAdd = state.active ? steps.filter((step) => !queuedIds.has(step.id)) : steps;
  if (state.active && !toAdd.length) {
    showToast('이미 이어서 실행할 목록에 들어 있어요.');
    return false;
  }
  const prevTotal = state.active ? state.total : 0;
  followAllowedApps();
  try {
    guard.routineAppend(JSON.stringify(steps));
  } catch {
    showToast('루틴을 이어 붙이지 못했어요.', { tone: 'error' });
    return false;
  }
  if (!state.active) {
    activeSteps = steps;
  } else if (currentIdx >= 0) {
    activeSteps = [...activeSteps, ...toAdd];
  }
  refreshRun();
  if (prevTotal > 0 && state.active && state.total === prevTotal) {
    showToast('이미 이어서 실행할 목록에 들어 있어요.');
    return false;
  }
  const name = steps[0].name;
  showToast(`‘${name}’ 루틴을 뒤에 이어 붙였어요.`);
  return true;
}

/**
 * Switches immediately to `habitId` (and its chain) without ending the run first, so Do Not Disturb / quiet mode
 * stays continuously active across the transition.
 */
export function switchRoutineRun(habitId: string): boolean {
  return startRoutineRun(habitId);
}

export function finishRunStep(): void {
  try { guard?.routineDone?.(); } catch { /* Nothing to finish. */ }
  refreshRun();
}

/**
 * Skips the current step of an active routine run without recording it as completed: restarts the engine on the
 * remaining steps in the chain, or stops the run cleanly if it was the last step.
 */
export function skipRunStep(run: RunState): void {
  if (!run.active) return;
  const knownIdx = activeSteps.findIndex((step) => step.id === run.id);
  const remaining = knownIdx >= 0 ? activeSteps.slice(knownIdx + 1) : stepsFrom(run.id).slice(1);
  try {
    if (remaining.length > 0 && guard?.routineStart) {
      activeSteps = remaining;
      guard.routineStart(JSON.stringify(remaining), allowedPackages());
      showToast(`‘${run.name}’ 단계를 건너뛰었어요.`);
    } else {
      activeSteps = [];
      guard?.routineStop?.();
      showToast(`‘${run.name}’ 단계를 건너뛰고 루틴을 마쳤어요.`);
    }
  } catch {
    showToast('단계를 건너뛰지 못했어요.', { tone: 'error' });
  }
  refreshRun();
}

export function stopRoutineRun(): void {
  activeSteps = [];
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
