import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalDayStart, logicalToday } from '@/lib/dates';

import { finishedRounds, type Round, type TaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';

/** Sets of this pass finished today (the owner's day, from `dayStartHour`). */
export function roundsToday(plan: TaskPomo, id: string, sessions: readonly Round[]): number {
  const zone = deviceTimeZone(), hour = getPersonalPrefs().dayStartHour;
  const day = logicalToday(zone, hour);
  return finishedRounds(plan, id, sessions, logicalDayStart(day, zone, hour).epochMilliseconds,
    logicalDayStart(day.add({ days: 1 }), zone, hour).epochMilliseconds);
}
