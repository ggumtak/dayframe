import { normalizePomodoro, type PomodoroStep } from '../routineRun/durations.ts';
import { MAX_ROTATION_FOCUS_STEPS } from '../routineRun/plan.ts';
import { FOCUS_LIMITS, type FocusMode } from './model.ts';

/**
 * Pure launch configuration resolver for quick Focus entry (task swipe/menu/detail and habit focus/swipe).
 * Kept free of React Native so Node can unit-test every task/habit duration & Pomodoro mode transition directly.
 */

export interface TaskFocusLaunch {
  mode?: FocusMode;
  minutes: number | null;
}

export interface HabitFocusLaunch {
  mode?: FocusMode;
  minutes: number | null;
  shortBreakMinutes: number | null;
  totalSets: number | null;
  remainingSets: number | null;
  resumedFromSets: number;
  isMultiSubject: boolean;
}

function clampMinutes(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < FOCUS_LIMITS.focus.min) return null;
  return Math.max(FOCUS_LIMITS.focus.min, Math.min(FOCUS_LIMITS.focus.max, Math.round(value)));
}

/**
 * Resolves how Focus should start for a task:
 * - A task with its own 뽀모도로 leaves both unset: the focus runtime fills in the plan and the sets still left today.
 * - If the task has a configured `duration_minutes` (e.g. 25분), always start in `timer` mode for that exact length.
 * - Otherwise leave `mode` undefined so the user's current Focus mode stays in effect.
 */
export function resolveTaskFocusLaunch(task: { duration_minutes?: number | null } | null | undefined, planned = false): TaskFocusLaunch {
  if (planned) return { mode: undefined, minutes: null };
  const minutes = clampMinutes(task?.duration_minutes);
  if (minutes !== null) {
    return { mode: 'timer', minutes };
  }
  return { mode: undefined, minutes: null };
}

/** The mode that came with the task or habit chosen in 집중 (`saved`: the owner's own mode at that moment). */
export interface TargetMode { id: string; mode: FocusMode; saved: FocusMode }

/** That mode, for as long as the same one is linked and the owner has not picked another mode; else null. */
export function targetModeFor(chosen: TargetMode | null, targetId: string | undefined, saved: FocusMode): FocusMode | null {
  return chosen && chosen.id === targetId && chosen.saved === saved && chosen.mode !== saved ? chosen.mode : null;
}

/**
 * Resolves how Focus should start for a habit given its metadata (`minutes` / `pomodoro`) and how many
 * Pomodoro sets have already been completed today:
 * - Habit with `meta.pomodoro`: starts in `pomodoro` mode with its focus & short-break minutes and, when finite
 *   `rounds` are set, runs only the remaining sets (`totalSets - completedSetsToday`).
 * - Habit with plain `meta.minutes`: starts in `timer` mode for `meta.minutes`.
 * - Habit with neither: leaves `mode` undefined so the user's current Focus mode stays in effect.
 */
export function resolveHabitFocusLaunch(
  meta: { minutes?: number; pomodoro?: PomodoroStep } | null | undefined,
  completedSetsToday = 0,
): HabitFocusLaunch {
  const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
  if (pomodoro) {
    const subjects = pomodoro.subjects && pomodoro.subjects.length >= 2 ? pomodoro.subjects : null;
    const isMultiSubject = subjects !== null;
    const totalSets = pomodoro.rounds !== undefined
      ? (subjects ? Math.min(MAX_ROTATION_FOCUS_STEPS, subjects.length * pomodoro.rounds) : pomodoro.rounds)
      : null;
    const safeCompleted = Math.max(0, Math.floor(Number.isFinite(completedSetsToday) ? completedSetsToday : 0));
    const resumedFromSets = totalSets !== null && safeCompleted > 0 && safeCompleted < totalSets ? safeCompleted : 0;
    const remainingSets = totalSets !== null
      ? (resumedFromSets > 0 ? totalSets - resumedFromSets : totalSets)
      : null;
    const nextSubjectMinutes = subjects
      ? subjects[resumedFromSets % subjects.length]?.minutes
      : undefined;
    const minutes = clampMinutes(nextSubjectMinutes ?? pomodoro.focus) ?? pomodoro.focus;
    const shortBreakMinutes = pomodoro.rest >= FOCUS_LIMITS.shortBreak.min
      ? Math.min(FOCUS_LIMITS.shortBreak.max, pomodoro.rest)
      : null;
    return {
      mode: 'pomodoro',
      minutes,
      shortBreakMinutes,
      totalSets,
      remainingSets,
      resumedFromSets,
      isMultiSubject,
    };
  }

  const minutes = clampMinutes(meta?.minutes);
  if (minutes !== null) {
    return {
      mode: 'timer',
      minutes,
      shortBreakMinutes: null,
      totalSets: null,
      remainingSets: null,
      resumedFromSets: 0,
      isMultiSubject: false,
    };
  }

  return {
    mode: undefined,
    minutes: null,
    shortBreakMinutes: null,
    totalSets: null,
    remainingSets: null,
    resumedFromSets: 0,
    isMultiSubject: false,
  };
}
