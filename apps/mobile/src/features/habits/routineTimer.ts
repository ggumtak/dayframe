import { normalizePomodoro, type PomodoroStep } from '../routineRun/durations.ts';

/**
 * Pure timer state machine for `RoutineRunner`: countdown, stopwatch, and full Pomodoro focus/rest/round
 * transitions. Kept free of React Native so every transition is covered directly by `node:test`.
 */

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
    };

export interface TimerMeta {
  minutes?: number;
  pomodoro?: PomodoroStep;
}

/** Pre-fills the step timer (paused, ready to start) when the habit has a duration or 뽀모도로 configured. */
export function defaultTimerFor(meta?: TimerMeta): TimerMode | null {
  const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
  if (pomodoro) {
    return {
      kind: 'pomodoro',
      focusSeconds: pomodoro.focus * 60,
      restSeconds: pomodoro.rest * 60,
      ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}),
      phase: 'focus',
      round: 1,
    };
  }
  if (meta?.minutes && meta.minutes > 0) {
    return { kind: 'countdown', totalSeconds: Math.round(meta.minutes * 60) };
  }
  return null;
}

/** Total seconds of the current countdown phase, or `null` for a stopwatch. */
export function phaseDurationSeconds(mode: TimerMode | null): number | null {
  if (!mode || mode.kind === 'stopwatch') return null;
  if (mode.kind === 'countdown') return mode.totalSeconds;
  return mode.phase === 'rest' ? mode.restSeconds : mode.focusSeconds;
}

/** Short Korean label for the active Pomodoro phase (`집중 2/4`, `집중 2회차`, `휴식`), or empty string. */
export function timerPhaseLabel(mode: TimerMode | null): string {
  if (!mode || mode.kind !== 'pomodoro') return '';
  if (mode.phase === 'rest') return '휴식';
  return mode.rounds ? `집중 ${mode.round}/${mode.rounds}` : `집중 ${mode.round}회차`;
}

export type TimerAdvanceResult =
  | { action: 'complete_step' }
  | { action: 'next_phase'; nextMode: TimerMode; toast: string };

/**
 * Advances a finished countdown or Pomodoro phase:
 * - plain countdown: completes the step;
 * - Pomodoro focus at its final configured round: completes the step;
 * - Pomodoro focus with rest > 0: transitions into rest;
 * - Pomodoro focus with rest === 0 or Pomodoro rest: transitions into the next focus round.
 */
export function advanceTimerPhase(mode: TimerMode): TimerAdvanceResult {
  if (mode.kind !== 'pomodoro') return { action: 'complete_step' };
  if (mode.phase === 'focus') {
    if (mode.rounds !== undefined && mode.round >= mode.rounds) {
      return { action: 'complete_step' };
    }
    if (mode.restSeconds > 0) {
      return {
        action: 'next_phase',
        nextMode: { ...mode, phase: 'rest' },
        toast: '집중을 마쳤습니다. 잠시 휴식하세요.',
      };
    }
    const nextRound = mode.round + 1;
    return {
      action: 'next_phase',
      nextMode: { ...mode, phase: 'focus', round: nextRound },
      toast: mode.rounds ? `집중 ${nextRound}/${mode.rounds}회차를 시작합니다.` : `집중 ${nextRound}회차를 시작합니다.`,
    };
  }
  const nextRound = mode.round + 1;
  return {
    action: 'next_phase',
    nextMode: { ...mode, phase: 'focus', round: nextRound },
    toast: mode.rounds ? `휴식 끝 · 집중 ${nextRound}/${mode.rounds}회차를 시작합니다.` : `휴식 끝 · 집중 ${nextRound}회차를 시작합니다.`,
  };
}
