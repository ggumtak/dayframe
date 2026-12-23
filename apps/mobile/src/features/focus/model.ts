import { Temporal } from '@js-temporal/polyfill';

export type FocusMode = 'pomodoro' | 'timer' | 'stopwatch';

/**
 * Backend `focus_sessions.planned_seconds` accepts 60..28800 (1..480 minutes). Timers stop one minute short of that:
 * a planned 28800 seconds is how a stopwatch session is told apart (STOPWATCH_MAX_SECONDS).
 */
export const FOCUS_LIMITS = {
  focus: { min: 1, max: 479 },
  shortBreak: { min: 1, max: 60 },
  longBreak: { min: 1, max: 90 },
  rounds: { min: 2, max: 8 },
} as const;

/** Maximum session length sent to the backend for open-ended stopwatch sessions (8 hours). */
export const STOPWATCH_MAX_SECONDS = 28_800;
export const MIN_RECORD_SECONDS = 60;

/** End in focused time: ignore pauses, cap timed rounds, and keep even a very short session valid. */
export function completedFocusEnd(
  running: { startedAt: string; plannedSeconds: number },
  pause: { pausedAt: number | null; pausedMs: number },
  at: number,
  stopwatch = running.plannedSeconds === STOPWATCH_MAX_SECONDS,
): number {
  const start = Date.parse(running.startedAt);
  const netEnd = Math.min(at, pause.pausedAt ?? at) - pause.pausedMs;
  const limit = stopwatch ? Infinity : start + running.plannedSeconds * 1000;
  return Math.max(start + 1000, Math.min(netEnd, limit));
}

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

/** The round after `id`. Every device that finishes the same round or break derives the same one. */
export function nextRoundId(id: string): string {
  const tail = (parseInt(id.slice(-8), 16) + 1) >>> 0;
  return id.slice(0, -8) + tail.toString(16).padStart(8, '0');
}

/** Returns the earned break after completing a round, or `null` in single-timer or stopwatch mode. */
export function nextBreak(prefs: FocusPrefs, completedTodayBefore: number, finalRound = false): { minutes: number; seconds: number; long: boolean } | null {
  if (finalRound || prefs.mode !== 'pomodoro') return null;
  // 0 rounds: a task's own plan has one break length and never earns a long one.
  const long = prefs.roundsBeforeLongBreak > 0 && (completedTodayBefore + 1) % prefs.roundsBeforeLongBreak === 0;
  const minutes = long ? prefs.longBreakMinutes : prefs.shortBreakMinutes;
  return { minutes, seconds: minutes * 60, long };
}

/**
 * The title of the "session finished" notification: the session's planned length (with any +5분 extensions), not
 * the time that happened to be left when the alert was scheduled after a pause or an extension. Pomodoro rounds
 * say 집중 and single timers say 타이머, as the in-app toast does: "집중 25분 완료", "타이머 1시간 30분 완료".
 */
export function focusDoneTitle(mode: FocusMode, plannedSeconds: number): string {
  const minutes = Math.max(1, Math.round(plannedSeconds / 60));
  const length = minutes < 60 ? minutes + '분' : Math.floor(minutes / 60) + '시간' + (minutes % 60 ? ' ' + (minutes % 60) + '분' : '');
  return (mode === 'pomodoro' ? '집중 ' : '타이머 ') + length + ' 완료';
}

export interface FocusDayBar {
  date: string;
  weekday: string;
  minutes: number;
  count: number;
  isToday: boolean;
}

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];

/**
 * Conservative epoch-ms bounds `[startMs, endMs]` covering `[firstDate .. lastDate]` under `(timeZone, dayStartHour)`
 * with a ±1h DST margin, allowing cheap `Date.parse()` pre-filtering before Temporal zone conversion.
 */
export function logicalDateRangeBoundsMs(
  firstDate: Temporal.PlainDate,
  lastDate: Temporal.PlainDate,
  timeZone: string,
  dayStartHour = 0,
): { startMs: number; endMs: number } {
  const shift = Math.max(0, Math.min(5, Math.round(dayStartHour)));
  const plainTime = Temporal.PlainTime.from({ hour: shift });
  const startMs = firstDate.toZonedDateTime({ timeZone, plainTime }).epochMilliseconds - 3_600_000;
  const endMs = lastDate.add({ days: 1 }).toZonedDateTime({ timeZone, plainTime }).epochMilliseconds + 3_600_000;
  return { startMs, endMs };
}

/**
 * Aggregates completed focus sessions across the last 7 logical days (each starting at `dayStartHour`, as
 * `logicalToday` in lib/dates counts them) for the Focus analytics chart. `todayDate` is the logical today.
 */
export function weeklyFocusStats(
  sessions: { status: string; started_at: string; ended_at: string | null }[],
  todayDate: Temporal.PlainDate,
  timeZone: string,
  dayStartHour = 0,
): { days: FocusDayBar[]; totalSeconds: number; totalCount: number; maxMinutes: number } {
  const shift = Math.max(0, Math.min(5, Math.round(dayStartHour)));
  const buckets = new Map<string, { seconds: number; count: number }>();
  const dates = Array.from({ length: 7 }, (_, index) => todayDate.subtract({ days: 6 - index }));
  for (const d of dates) buckets.set(d.toString(), { seconds: 0, count: 0 });
  const { startMs: windowStartMs, endMs: windowEndMs } = logicalDateRangeBoundsMs(dates[0], todayDate, timeZone, shift);

  let totalSeconds = 0;
  let totalCount = 0;
  for (const session of sessions) {
    if (session.status !== 'completed' || !session.ended_at) continue;
    const startedMs = Date.parse(session.started_at);
    if (!Number.isFinite(startedMs) || startedMs < windowStartMs || startedMs > windowEndMs) continue;
    const dayKey = Temporal.Instant.fromEpochMilliseconds(startedMs).subtract({ hours: shift })
      .toZonedDateTimeISO(timeZone).toPlainDate().toString();
    const bucket = buckets.get(dayKey);
    if (!bucket) continue;
    const secs = Math.max(0, (Date.parse(session.ended_at) - startedMs) / 1000);
    bucket.seconds += secs;
    bucket.count += 1;
    totalSeconds += secs;
    totalCount += 1;
  }

  const days: FocusDayBar[] = dates.map((d) => {
    const entry = buckets.get(d.toString())!;
    return {
      date: d.toString(),
      weekday: WEEKDAYS[d.dayOfWeek - 1],
      minutes: Math.round(entry.seconds / 60),
      count: entry.count,
      isToday: d.equals(todayDate),
    };
  });
  const maxMinutes = Math.max(1, ...days.map((d) => d.minutes));
  return { days, totalSeconds, totalCount, maxMinutes };
}

export interface FocusRestState {
  endsAt: number;
  nextSessionId?: string;
  seconds: number;
  long: boolean;
  /** Automatically starts the next Pomodoro focus round when this break finishes (default true). */
  autoNextFocus?: boolean;
  /** Focus duration in minutes to preserve when auto-cycling into the next Pomodoro round. */
  nextFocusMinutes?: number;
  /** Custom short-break duration in minutes for a habit-launched Pomodoro run. */
  shortBreakMinutes?: number;
  /** Remaining finite Pomodoro rounds left after this break (absent: endless). */
  remainingRounds?: number;
  /** Total configured finite Pomodoro rounds for this run (used for progress recording). */
  totalRounds?: number;
  taskId?: string;
  habitId?: string;
  sessionStartedAt?: string;
}

/** Grace window for an expired break to still auto-start the next Pomodoro round after cold start. */
export const REST_EXPIRED_GRACE_MS = 30 * 60_000;

/** Parses persisted Pomodoro break state, preserving switched `taskId`/`habitId` even when `sessionStartedAt` is absent. */
export function parseFocusRestState(raw: string, now = Date.now()): FocusRestState | null {
  const parsed = JSON.parse(raw) as Partial<FocusRestState> | null;
  if (
    !parsed
    || typeof parsed.endsAt !== 'number'
    || !Number.isFinite(parsed.endsAt)
    || typeof parsed.seconds !== 'number'
    || !Number.isFinite(parsed.seconds)
    || typeof parsed.long !== 'boolean'
  ) {
    return null;
  }
  const autoNextFocus = parsed.autoNextFocus !== false;
  if (parsed.endsAt <= now && (!autoNextFocus || now - parsed.endsAt > REST_EXPIRED_GRACE_MS)) {
    return null;
  }
  const hasTaskId = typeof parsed.taskId === 'string' && parsed.taskId.length > 0;
  const hasSessionStartedAt = typeof parsed.sessionStartedAt === 'string' && Number.isFinite(Date.parse(parsed.sessionStartedAt));
  return {
    endsAt: parsed.endsAt,
    ...(typeof parsed.nextSessionId === 'string' ? { nextSessionId: parsed.nextSessionId } : {}),
    seconds: Math.max(1, parsed.seconds),
    long: parsed.long,
    autoNextFocus,
    ...(typeof parsed.nextFocusMinutes === 'number' && Number.isFinite(parsed.nextFocusMinutes) && parsed.nextFocusMinutes >= 1
      ? { nextFocusMinutes: Math.round(parsed.nextFocusMinutes) } : {}),
    ...(typeof parsed.shortBreakMinutes === 'number' && Number.isFinite(parsed.shortBreakMinutes) && parsed.shortBreakMinutes >= 1
      ? { shortBreakMinutes: Math.round(parsed.shortBreakMinutes) } : {}),
    ...(typeof parsed.remainingRounds === 'number' && Number.isFinite(parsed.remainingRounds) && parsed.remainingRounds >= 1
      ? { remainingRounds: Math.floor(parsed.remainingRounds) } : {}),
    ...(typeof parsed.totalRounds === 'number' && Number.isFinite(parsed.totalRounds) && parsed.totalRounds >= 1
      ? { totalRounds: Math.floor(parsed.totalRounds) } : {}),
    ...(hasTaskId ? { taskId: parsed.taskId } : {}),
    ...(hasTaskId && hasSessionStartedAt ? { sessionStartedAt: parsed.sessionStartedAt } : {}),
    ...(!hasTaskId && typeof parsed.habitId === 'string' && parsed.habitId ? { habitId: parsed.habitId } : {}),
  };
}

/**
 * The focus list a new start must not double. With no list yet, only a first read in flight (or the saved
 * cache still being restored) can reveal a running session; offline with nothing saved there is none to know.
 */
export function startableSessions<T>(
  state: { data?: T[]; fetchStatus: string } | undefined, restoring: boolean,
): T[] | undefined {
  if (state?.data) return state.data;
  return restoring || state?.fetchStatus === 'fetching' ? undefined : [];
}

/** Evaluate against the current open cache again when a delayed switch is confirmed. */
export function eligibleTaskTarget(id: string, tasks: readonly { id: string; completed_at: string | null }[] | undefined,
  focusable: ReadonlySet<string>, hidden: (id: string) => boolean) {
  return focusable.has(id) && !hidden(id) && !!tasks?.some(t => t.id === id && !t.completed_at);
}
