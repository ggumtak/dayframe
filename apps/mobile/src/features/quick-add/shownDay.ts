import { Temporal } from '@js-temporal/polyfill';

import { instantFor } from '../../lib/dayMath.ts';

/**
 * Quick add on 할 일 showing another day: a time typed without a date ("3시 회의") means that time on the day shown,
 * not today or tomorrow as the parser reads it on its own. Returns the due instant to save: `dueAt` moved to `day`
 * at the same wall-clock time, or `dueAt` unchanged when a date was typed, the task is all-day, or no day is shown.
 */
export function onShownDay(
  dueAt: string | null, allDay: boolean, hasDateToken: boolean, day: Temporal.PlainDate | null, timeZone: string,
): string | null {
  if (!dueAt || allDay || hasDateToken || !day) return dueAt;
  const at = Temporal.Instant.from(dueAt).toZonedDateTimeISO(timeZone);
  return instantFor(day, at.hour * 60 + at.minute, timeZone);
}
