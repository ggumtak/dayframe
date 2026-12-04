import { Temporal } from '@js-temporal/polyfill';

import { instantFor } from '../../lib/dayMath.ts';
import type { TaskToken } from '../../lib/shared.ts';

/** Matches relative time offsets like "30분 후", "2시간 뒤", "in 30 mins". */
export const RELATIVE_TIME_PATTERN = /(?:시간|분)\s*(?:후|뒤)|\bin\s+\d/i;

/** True when parsed tokens already fix the date (explicit date token or relative time offset from now). */
export function hasAnchoredDate(tokens: readonly Pick<TaskToken, 'kind' | 'text'>[] | undefined): boolean {
  if (!tokens) return false;
  return tokens.some((token) => token.kind === 'date' || (token.kind === 'time' && RELATIVE_TIME_PATTERN.test(token.text)));
}

/**
 * Quick add on 할 일 showing another day: a time typed without a date ("3시 회의") means that time on the day shown,
 * not today or tomorrow as the parser reads it on its own. Returns the due instant to save: `dueAt` moved to `day`
 * at the same wall-clock time, or `dueAt` unchanged when a date or relative time was typed, the task is all-day, or no day is shown.
 */
export function onShownDay(
  dueAt: string | null,
  allDay: boolean,
  hasDateToken: boolean,
  day: Temporal.PlainDate | null,
  timeZone: string,
  isRelativeTime = false,
): string | null {
  if (!dueAt || allDay || hasDateToken || isRelativeTime || !day) return dueAt;
  const at = Temporal.Instant.from(dueAt).toZonedDateTimeISO(timeZone);
  return instantFor(day, at.hour * 60 + at.minute, timeZone);
}
