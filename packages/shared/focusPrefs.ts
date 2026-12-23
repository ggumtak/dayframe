// The focus settings that sync with the account, and their limits. Read by the app and the MCP server.
export type FocusMode = 'pomodoro' | 'timer' | 'stopwatch';

/**
 * Backend `focus_sessions.planned_seconds` accepts 60..28800 (1..480 minutes). Timers stop one minute short of that:
 * a planned 28800 seconds is how a stopwatch session is told apart.
 */
export const FOCUS_LIMITS = {
  focus: { min: 1, max: 479 },
  shortBreak: { min: 1, max: 60 },
  longBreak: { min: 1, max: 90 },
  rounds: { min: 2, max: 8 },
} as const;

export interface FocusPrefs {
  mode: FocusMode;
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  roundsBeforeLongBreak: number;
  timerMinutes: number;
  /** Automatically starts the next Pomodoro focus round when a break finishes. */
  autoNextFocus: boolean;
}

export const defaultFocusPrefs: FocusPrefs = {
  mode: 'pomodoro',
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  roundsBeforeLongBreak: 4,
  timerMinutes: 25,
  autoNextFocus: true,
};

export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function normalizeFocusPrefs(raw: Partial<FocusPrefs> | null | undefined): FocusPrefs {
  const input = raw ?? {};
  const mode: FocusMode = input.mode === 'timer' || input.mode === 'stopwatch' ? input.mode : 'pomodoro';
  return {
    mode,
    focusMinutes: clampInt(input.focusMinutes ?? defaultFocusPrefs.focusMinutes, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, defaultFocusPrefs.focusMinutes),
    shortBreakMinutes: clampInt(input.shortBreakMinutes ?? defaultFocusPrefs.shortBreakMinutes, FOCUS_LIMITS.shortBreak.min, FOCUS_LIMITS.shortBreak.max, defaultFocusPrefs.shortBreakMinutes),
    longBreakMinutes: clampInt(input.longBreakMinutes ?? defaultFocusPrefs.longBreakMinutes, FOCUS_LIMITS.longBreak.min, FOCUS_LIMITS.longBreak.max, defaultFocusPrefs.longBreakMinutes),
    roundsBeforeLongBreak: clampInt(input.roundsBeforeLongBreak ?? defaultFocusPrefs.roundsBeforeLongBreak, FOCUS_LIMITS.rounds.min, FOCUS_LIMITS.rounds.max, defaultFocusPrefs.roundsBeforeLongBreak),
    timerMinutes: clampInt(input.timerMinutes ?? defaultFocusPrefs.timerMinutes, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, defaultFocusPrefs.timerMinutes),
    autoNextFocus: typeof input.autoNextFocus === 'boolean' ? input.autoNextFocus : defaultFocusPrefs.autoNextFocus,
  };
}
