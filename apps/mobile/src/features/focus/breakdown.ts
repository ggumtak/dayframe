import type { Temporal } from '@js-temporal/polyfill';

import { logicalDateForInstant } from '../../lib/dayMath.ts';
import { logicalDateRangeBoundsMs } from './model.ts';

export interface FocusShare { key: string; seconds: number; count: number }

/** Completed focus time from `first` to `last` (logical days, both included), and its share per `keyOf`, longest first. */
export function focusBreakdown<S extends { status: string; started_at: string; ended_at: string | null }>(
  sessions: readonly S[], first: Temporal.PlainDate, last: Temporal.PlainDate, timeZone: string, dayStartHour: number,
  keyOf: (session: S) => string,
): { seconds: number; count: number; shares: FocusShare[] } {
  const { startMs, endMs } = logicalDateRangeBoundsMs(first, last, timeZone, dayStartHour);
  const from = first.toString(), to = last.toString();
  const shares = new Map<string, FocusShare>();
  let total = 0, count = 0;
  for (const session of sessions) {
    if (session.status !== 'completed' || !session.ended_at) continue;
    const startedMs = Date.parse(session.started_at);
    if (!Number.isFinite(startedMs) || startedMs < startMs || startedMs > endMs) continue;
    const date = logicalDateForInstant(session.started_at, timeZone, dayStartHour)?.toString();
    if (!date || date < from || date > to) continue;
    const seconds = Math.max(0, (Date.parse(session.ended_at) - startedMs) / 1000);
    const key = keyOf(session);
    const share = shares.get(key) ?? { key, seconds: 0, count: 0 };
    share.seconds += seconds;
    share.count += 1;
    shares.set(key, share);
    total += seconds;
    count += 1;
  }
  return { seconds: total, count, shares: [...shares.values()].sort((a, b) => b.seconds - a.seconds || b.count - a.count) };
}
