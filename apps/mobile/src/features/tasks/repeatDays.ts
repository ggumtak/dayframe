export const weekdayCodes = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export type DayCode = (typeof weekdayCodes)[number];

/**
 * The weekdays a weekly repeat falls on. A rule that names none falls on the weekday it starts from (`start`, 1 = 월),
 * so that day is the one lit. Counted from the day of completion it has no fixed weekday: `start` is null then.
 */
export function litRepeatDays(named: readonly DayCode[], start: number | null): readonly DayCode[] {
  return named.length || start === null ? named : [weekdayCodes[start - 1]!];
}

/** Adds or takes away a weekday, starting from the days that are lit. */
export function toggleRepeatDay(named: readonly DayCode[], start: number | null, code: DayCode): DayCode[] {
  const lit = litRepeatDays(named, start);
  return lit.includes(code) ? lit.filter((item) => item !== code) : [...lit, code];
}
