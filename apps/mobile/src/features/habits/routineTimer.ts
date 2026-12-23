import { normalizePomodoro, type PomodoroStep, type PomodoroSubject } from '../routineRun/durations.ts';
import type { LongBreakRule } from '../routineRun/plan.ts';

/**
 * Pure timer state machine for `RoutineRunner`: countdown, stopwatch, and full Pomodoro focus/rest/round
 * (plus multi-subject rotation) transitions. Kept free of React Native so every transition is covered directly by `node:test`.
 */

const MIN_FOCUS_BLOCK_SECONDS = 10 * 60;

export type TimerMode =
  | { kind: 'countdown'; totalSeconds: number }
  | { kind: 'stopwatch' }
  | {
      kind: 'pomodoro';
      focusSeconds: number;
      restSeconds: number;
      rounds?: number;
      phase: 'focus' | 'rest';
      round: number;
      subjects?: readonly PomodoroSubject[];
      subjectIndex?: number;
      cycle?: number;
      cycles?: number;
      longRestSeconds?: number;
      roundsBeforeLongBreak?: number;
      longBreakThresholdSeconds?: number;
      accumulatedFocusSeconds?: number;
      isLongRest?: boolean;
    };

export interface TimerMeta {
  minutes?: number;
  pomodoro?: PomodoroStep;
}

const hasRotationSubjects = (mode: TimerMode | null): mode is Extract<TimerMode, { kind: 'pomodoro' }> & { subjects: readonly PomodoroSubject[] } =>
  !!mode && mode.kind === 'pomodoro' && Array.isArray(mode.subjects) && mode.subjects.length >= 2;

const safeSubjectIndex = (index: number | undefined, length: number): number => {
  const raw = index ?? 0;
  return ((raw % length) + length) % length;
};

/** Korean directional particle (`로` / `으로`) for natural transition toasts. */
function roParticle(word: string): string {
  const trimmed = word.trim();
  if (!trimmed) return '로';
  const code = trimmed.charCodeAt(trimmed.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return '로';
  const jong = (code - 0xac00) % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

function longBreakFields(
  focusSeconds: number,
  longBreak?: LongBreakRule,
): Partial<Pick<
  Extract<TimerMode, { kind: 'pomodoro' }>,
  'longRestSeconds' | 'roundsBeforeLongBreak' | 'longBreakThresholdSeconds' | 'accumulatedFocusSeconds'
>> {
  if (!longBreak) return {};
  if (!Number.isFinite(longBreak.roundsBeforeLongBreak) || longBreak.roundsBeforeLongBreak <= 0) return {};
  if (!Number.isFinite(longBreak.longBreakMinutes) || longBreak.longBreakMinutes <= 0) return {};
  const rounds = Math.round(longBreak.roundsBeforeLongBreak);
  const baseFocusSeconds = typeof longBreak.focusMinutes === 'number' && Number.isFinite(longBreak.focusMinutes) && longBreak.focusMinutes > 0
    ? Math.round(longBreak.focusMinutes * 60)
    : focusSeconds;
  return {
    longRestSeconds: Math.round(longBreak.longBreakMinutes * 60),
    roundsBeforeLongBreak: rounds,
    longBreakThresholdSeconds: baseFocusSeconds * rounds,
    accumulatedFocusSeconds: 0,
  };
}

/** Pre-fills the step timer (paused, ready to start) when the habit has a duration or 뽀모도로 configured. */
export function defaultTimerFor(
  meta?: TimerMeta,
  options?: { longBreak?: LongBreakRule; startRound?: number; startSlot?: number },
): TimerMode | null {
  const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
  if (pomodoro) {
    const focusSeconds = pomodoro.focus * 60;
    const longBreak = longBreakFields(focusSeconds, options?.longBreak);
    if (pomodoro.subjects && pomodoro.subjects.length >= 2) {
      const subjectCount = pomodoro.subjects.length;
      const totalSlots = pomodoro.rounds ? subjectCount * pomodoro.rounds : undefined;
      const rawSlot = typeof options?.startSlot === 'number' && Number.isFinite(options.startSlot) && options.startSlot > 0
        ? Math.floor(options.startSlot)
        : 0;
      const startSlot = totalSlots !== undefined && rawSlot >= totalSlots ? 0 : rawSlot;
      const subjectIndex = startSlot % subjectCount;
      const cycle = Math.floor(startSlot / subjectCount) + 1;
      return {
        kind: 'pomodoro',
        focusSeconds,
        restSeconds: pomodoro.rest * 60,
        phase: 'focus',
        round: startSlot + 1,
        subjects: pomodoro.subjects,
        subjectIndex,
        cycle,
        ...(pomodoro.rounds ? { cycles: pomodoro.rounds } : {}),
        ...longBreak,
      };
    }
    const rawRound = typeof options?.startRound === 'number' && Number.isFinite(options.startRound) && options.startRound >= 1
      ? Math.floor(options.startRound)
      : 1;
    const startRound = pomodoro.rounds && rawRound > pomodoro.rounds ? 1 : rawRound;
    return {
      kind: 'pomodoro',
      focusSeconds,
      restSeconds: pomodoro.rest * 60,
      ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}),
      phase: 'focus',
      round: startRound,
      ...longBreak,
    };
  }
  if (meta?.minutes && meta.minutes > 0) {
    return { kind: 'countdown', totalSeconds: Math.round(meta.minutes * 60) };
  }
  return null;
}

/** Builds a multi-subject rotation timer directly from a rotation group or custom item list (null if <2 valid items). */
export function rotationTimerFor(config: {
  items: readonly PomodoroSubject[];
  focus: number;
  rest: number;
  repeatMode: 'loop' | 'cycles';
  cycles?: number;
  longBreak?: LongBreakRule;
  startSlot?: number;
}): TimerMode | null {
  const cycles = config.repeatMode === 'cycles'
    ? Math.max(1, Math.min(12, Math.round(config.cycles ?? 1)))
    : undefined;
  const mode = defaultTimerFor(
    {
      pomodoro: {
        focus: config.focus,
        rest: config.rest,
        ...(cycles !== undefined ? { rounds: cycles } : {}),
        subjects: [...config.items],
      },
    },
    {
      ...(config.longBreak ? { longBreak: config.longBreak } : {}),
      ...(config.startSlot ? { startSlot: config.startSlot } : {}),
    },
  );
  return hasRotationSubjects(mode) ? mode : null;
}

/** Current subject when running a multi-subject Pomodoro rotation, or `null` otherwise. */
export function activePomodoroSubject(mode: TimerMode | null): PomodoroSubject | null {
  if (!hasRotationSubjects(mode)) return null;
  return mode.subjects[safeSubjectIndex(mode.subjectIndex, mode.subjects.length)] ?? null;
}

/**
 * Upcoming subject in a multi-subject Pomodoro rotation (wraps to index 0 when looping or when another cycle
 * remains; `null` only on the very last focus slot of the final finite cycle or outside rotation mode).
 */
export function nextPomodoroSubject(mode: TimerMode | null): PomodoroSubject | null {
  if (!hasRotationSubjects(mode)) return null;
  const len = mode.subjects.length;
  const idx = safeSubjectIndex(mode.subjectIndex, len);
  const cycle = mode.cycle ?? 1;
  if (idx < len - 1) return mode.subjects[idx + 1] ?? null;
  if (mode.cycles !== undefined && cycle >= mode.cycles) return null;
  return mode.subjects[0] ?? null;
}

/** Total seconds of the current countdown phase, or `null` for a stopwatch. */
export function phaseDurationSeconds(mode: TimerMode | null): number | null {
  if (!mode || mode.kind === 'stopwatch') return null;
  if (mode.kind === 'countdown') return mode.totalSeconds;
  if (mode.phase === 'rest') return mode.isLongRest && mode.longRestSeconds ? mode.longRestSeconds : mode.restSeconds;
  const activeSubject = activePomodoroSubject(mode);
  if (activeSubject?.minutes !== undefined) return activeSubject.minutes * 60;
  return mode.focusSeconds;
}

/**
 * Short Korean label for the active Pomodoro phase:
 * - single-subject: `집중 2/4`, `집중 2회차`, `휴식`, `긴 휴식`
 * - multi-subject: `1/3바퀴 · 2/3`, `2바퀴 · 1/2`, `휴식`, `긴 휴식`
 */
export function timerPhaseLabel(mode: TimerMode | null): string {
  if (!mode || mode.kind !== 'pomodoro') return '';
  if (mode.phase === 'rest') return mode.isLongRest ? '긴 휴식' : '휴식';
  if (hasRotationSubjects(mode)) {
    const idx = safeSubjectIndex(mode.subjectIndex, mode.subjects.length);
    const cycle = mode.cycle ?? 1;
    return mode.cycles
      ? `${cycle}/${mode.cycles}바퀴 · ${idx + 1}/${mode.subjects.length}`
      : `${cycle}바퀴 · ${idx + 1}/${mode.subjects.length}`;
  }
  return mode.rounds ? `집중 ${mode.round}/${mode.rounds}` : `집중 ${mode.round}회차`;
}

/**
 * Whether the next step's timer starts by itself once this step is done or skipped: the timer was running, or this
 * step has none and the routine was already going. A paused, reset or never started timer stops the going.
 */
export const keepsGoing = (step: { hasTimer: boolean; running: boolean; going: boolean }): boolean =>
  step.hasTimer ? step.running : step.going;

export type TimerAdvanceResult =
  | { action: 'complete_step'; completedSubject?: PomodoroSubject }
  | { action: 'next_phase'; nextMode: TimerMode; toast: string; completedSubject?: PomodoroSubject };

/**
 * Advances a finished countdown or Pomodoro phase:
 * - plain countdown: completes the step;
 * - single-subject Pomodoro: focus at final round completes, else rest/long-rest (when cumulative focus hits threshold) or next round;
 * - multi-subject Pomodoro: alternates subjects across cycles (looping endlessly when `cycles` is omitted),
 *   returning `completedSubject` whenever a focus slot finishes so callers can check in linked habits.
 */
export function advanceTimerPhase(mode: TimerMode): TimerAdvanceResult {
  if (mode.kind !== 'pomodoro') return { action: 'complete_step' };

  const longRestSeconds = typeof mode.longRestSeconds === 'number' && mode.longRestSeconds > 0
    ? mode.longRestSeconds
    : 0;
  const thresholdSeconds = typeof mode.longBreakThresholdSeconds === 'number' && mode.longBreakThresholdSeconds > 0
    ? mode.longBreakThresholdSeconds
    : (typeof mode.roundsBeforeLongBreak === 'number' && mode.roundsBeforeLongBreak > 0
        ? mode.focusSeconds * mode.roundsBeforeLongBreak
        : 0);
  const longBreakEnabled = longRestSeconds > 0 && thresholdSeconds > 0;
  const completedFocusSeconds = mode.phase === 'focus' ? (phaseDurationSeconds(mode) ?? mode.focusSeconds) : 0;
  const minCountedSeconds = Math.min(MIN_FOCUS_BLOCK_SECONDS, mode.focusSeconds);
  const countsForBudget = mode.phase === 'focus' && completedFocusSeconds >= minCountedSeconds;
  const nextAccumulated = longBreakEnabled && mode.phase === 'focus'
    ? (mode.accumulatedFocusSeconds ?? 0) + (countsForBudget ? completedFocusSeconds : 0)
    : undefined;
  const triggersLongBreak = longBreakEnabled && countsForBudget && nextAccumulated !== undefined && nextAccumulated >= thresholdSeconds;

  if (hasRotationSubjects(mode)) {
    const subjects = mode.subjects;
    const len = subjects.length;
    const idx = safeSubjectIndex(mode.subjectIndex, len);
    const cycle = mode.cycle ?? 1;
    const currentSubject = subjects[idx];
    const isLastInCycle = idx === len - 1;
    const nextIndex = isLastInCycle ? 0 : idx + 1;
    const nextCycle = isLastInCycle ? cycle + 1 : cycle;
    const nextSubject = subjects[nextIndex];

    if (mode.phase === 'focus') {
      if (mode.cycles !== undefined && cycle >= mode.cycles && isLastInCycle) {
        return { action: 'complete_step', completedSubject: currentSubject };
      }
      if (triggersLongBreak) {
        return {
          action: 'next_phase',
          nextMode: {
            ...mode,
            phase: 'rest',
            subjectIndex: idx,
            cycle,
            accumulatedFocusSeconds: 0,
            isLongRest: true,
          },
          toast: `‘${currentSubject.name}’ 집중 완료 · 긴 휴식 후 ‘${nextSubject.name}’${roParticle(nextSubject.name)} 넘어가요.`,
          completedSubject: currentSubject,
        };
      }
      if (mode.restSeconds > 0) {
        return {
          action: 'next_phase',
          nextMode: {
            ...mode,
            phase: 'rest',
            subjectIndex: idx,
            cycle,
            ...(longBreakEnabled ? { accumulatedFocusSeconds: nextAccumulated, isLongRest: false } : {}),
          },
          toast: `‘${currentSubject.name}’ 집중 완료 · 잠시 휴식 후 ‘${nextSubject.name}’${roParticle(nextSubject.name)} 넘어가요.`,
          completedSubject: currentSubject,
        };
      }
      return {
        action: 'next_phase',
        nextMode: {
          ...mode,
          phase: 'focus',
          round: mode.round + 1,
          subjectIndex: nextIndex,
          cycle: nextCycle,
          ...(longBreakEnabled ? { accumulatedFocusSeconds: nextAccumulated, isLongRest: false } : {}),
        },
        toast: `‘${currentSubject.name}’ 집중 완료 · ‘${nextSubject.name}’ 집중을 시작합니다.`,
        completedSubject: currentSubject,
      };
    }

    if (mode.cycles !== undefined && cycle >= mode.cycles && isLastInCycle) {
      return { action: 'complete_step' };
    }
    const restLabel = mode.isLongRest ? '긴 휴식' : '휴식';
    return {
      action: 'next_phase',
      nextMode: {
        ...mode,
        phase: 'focus',
        round: mode.round + 1,
        subjectIndex: nextIndex,
        cycle: nextCycle,
        ...(mode.isLongRest !== undefined ? { isLongRest: false } : {}),
      },
      toast: `${restLabel} 끝 · ‘${nextSubject.name}’ 집중을 시작합니다.`,
    };
  }

  if (mode.phase === 'focus') {
    if (mode.rounds !== undefined && mode.round >= mode.rounds) {
      return { action: 'complete_step' };
    }
    if (triggersLongBreak) {
      return {
        action: 'next_phase',
        nextMode: {
          ...mode,
          phase: 'rest',
          accumulatedFocusSeconds: 0,
          isLongRest: true,
        },
        toast: '긴 휴식 시간입니다. 충분히 쉬고 다음으로 넘어가세요.',
      };
    }
    if (mode.restSeconds > 0) {
      return {
        action: 'next_phase',
        nextMode: {
          ...mode,
          phase: 'rest',
          ...(longBreakEnabled ? { accumulatedFocusSeconds: nextAccumulated, isLongRest: false } : {}),
        },
        toast: '집중을 마쳤습니다. 잠시 휴식하세요.',
      };
    }
    const nextRound = mode.round + 1;
    return {
      action: 'next_phase',
      nextMode: {
        ...mode,
        phase: 'focus',
        round: nextRound,
        ...(longBreakEnabled ? { accumulatedFocusSeconds: nextAccumulated, isLongRest: false } : {}),
      },
      toast: mode.rounds ? `집중 ${nextRound}/${mode.rounds}회차를 시작합니다.` : `집중 ${nextRound}회차를 시작합니다.`,
    };
  }
  const nextRound = mode.round + 1;
  const restLabel = mode.isLongRest ? '긴 휴식' : '휴식';
  return {
    action: 'next_phase',
    nextMode: {
      ...mode,
      phase: 'focus',
      round: nextRound,
      ...(mode.isLongRest !== undefined ? { isLongRest: false } : {}),
    },
    toast: mode.rounds ? `${restLabel} 끝 · 집중 ${nextRound}/${mode.rounds}회차를 시작합니다.` : `${restLabel} 끝 · 집중 ${nextRound}회차를 시작합니다.`,
  };
}
