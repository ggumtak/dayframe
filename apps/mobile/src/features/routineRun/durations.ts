/**
 * The 루틴 실행 length row: 직접 완료, 25분 (always there), the owner's own saved lengths, and 뽀모도로. Kept free of
 * React Native so Node can test it.
 */

/** The one built-in length; never part of the saved list. */
export const BUILT_IN_MINUTES = 25;
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 8 * 60;

/** A routine run as a 뽀모도로: `focus` and `rest` minutes, for `rounds` focus rounds (absent: until 완료). */
export interface PomodoroStep { focus: number; rest: number; rounds?: number }

/** The patterns offered (more can be added later: a pattern is stored as its minutes, not as a name). */
export const POMODORO_PATTERNS: readonly PomodoroStep[] = [{ focus: 25, rest: 5 }, { focus: 50, rest: 10 }];
/** 계속 (absent), then a fixed number of focus rounds. */
export const POMODORO_ROUNDS: readonly (number | undefined)[] = [undefined, 1, 2, 3, 4];

const isMinutes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES;

/** The saved list as stored: whole minutes in range, no 25, no repeats, shortest first. Anything else is dropped. */
export function normalizeDurations(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isMinutes).filter((minutes) => minutes !== BUILT_IN_MINUTES))].sort((a, b) => a - b);
}

export function addDuration(list: readonly number[], minutes: number): number[] {
  return normalizeDurations([...list, minutes]);
}

export function removeDuration(list: readonly number[], minutes: number): number[] {
  return normalizeDurations(list.filter((value) => value !== minutes));
}

/**
 * What the owner typed, as minutes: "90", "1:30", "1시간 30분", "1h30m", "2시간" all read; null when it is not a length
 * between 1 minute and 8 hours.
 */
export function parseDurationInput(text: string): number | null {
  const value = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!value) return null;
  let minutes: number | null = null;
  const clock = /^(\d{1,2}):(\d{1,2})$/.exec(value);
  const words = /^(?:(\d{1,2})(?:시간|h))?(?:(\d{1,3})(?:분|m)?)?$/.exec(value);
  if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2]);
  else if (/^\d{1,3}$/.test(value)) minutes = Number(value);
  else if (words && (words[1] || words[2])) minutes = Number(words[1] ?? 0) * 60 + Number(words[2] ?? 0);
  return minutes !== null && isMinutes(minutes) ? minutes : null;
}

/** "25분", "1시간", "1시간 30분". */
export function minutesLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}분`;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

/**
 * The length chips after 직접 완료: 25분, the saved lengths (removable), and a length the habit uses that is in
 * neither (an older built-in such as 10분, or one taken off the list): shown where it falls, not removable, so a
 * habit never changes by itself.
 */
export function durationChips(saved: readonly number[], current: number | undefined): { minutes: number; removable: boolean }[] {
  const chips = [{ minutes: BUILT_IN_MINUTES, removable: false }, ...normalizeDurations(saved).map((minutes) => ({ minutes, removable: true }))];
  if (current !== undefined && current > 0 && !chips.some((chip) => chip.minutes === current)) {
    chips.push({ minutes: current, removable: false });
  }
  return chips.sort((a, b) => a.minutes - b.minutes);
}

/** A stored 뽀모도로 value made safe: lengths in range, rounds 1–12 or absent; null when it is not one. */
export function normalizePomodoro(value: unknown): PomodoroStep | null {
  if (!value || typeof value !== 'object') return null;
  const { focus, rest, rounds } = value as Partial<PomodoroStep>;
  if (!isMinutes(focus) || typeof rest !== 'number' || !Number.isInteger(rest) || rest < 0 || rest > 120) return null;
  const count = typeof rounds === 'number' && Number.isInteger(rounds) && rounds >= 1 && rounds <= 12 ? rounds : undefined;
  return count === undefined ? { focus, rest } : { focus, rest, rounds: count };
}

/** "25분 집중 · 5분 휴식", with " · 4회" when it stops by itself. */
export function pomodoroLabel(pomodoro: PomodoroStep): string {
  return `${minutesLabel(pomodoro.focus)} 집중 · ${minutesLabel(pomodoro.rest)} 휴식` + (pomodoro.rounds ? ` · ${pomodoro.rounds}회` : '');
}
