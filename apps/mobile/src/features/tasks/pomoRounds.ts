import { Temporal } from '@js-temporal/polyfill';

import { metaStore } from '@/features/focus/meta';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalDayStart, logicalToday } from '@/lib/dates';

import { finishedRounds, type Round, type TaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';

/** Sets of this pass finished today (the owner's day, from `dayStartHour`), or since the day `from` began on. */
export function roundsToday(plan: TaskPomo, id: string, sessions: readonly Round[], from?: Round): number {
  const zone = deviceTimeZone(), hour = getPersonalPrefs().dayStartHour;
  const day = logicalToday(zone, hour);
  const first = from ? logicalToday(zone, hour, Temporal.Instant.from(from.started_at)) : day;
  return finishedRounds(plan, id, sessions, logicalDayStart(first, zone, hour).epochMilliseconds,
    logicalDayStart(day.add({ days: 1 }), zone, hour).epochMilliseconds, metaStore.get().cut);
}

/** What the plan's next set needs, as a break keeps it. */
export function planSets(plan: TaskPomo, id: string, sessions: readonly Round[]) {
  return { nextFocusMinutes: plan.focus, shortBreakMinutes: plan.rest, remainingRounds: plan.rounds - roundsToday(plan, id, sessions),
    totalRounds: plan.rounds };
}
