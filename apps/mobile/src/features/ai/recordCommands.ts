import { logicalDateForInstant, parsedDue } from '../../lib/dayMath.ts';
import type { FocusSession } from '../../lib/shared.ts';
import { formatHHMM } from './time.ts';

/** One finished focus record, as the request and its card name it. */
export type FocusRecord = { id: string; date: string; time: string; minutes: number; name?: string; started_at: string; ended_at: string | null };

const SHARED = 20;

/** The newest records. A running timer is never among them. */
export function focusRecords(sessions: readonly FocusSession[], nameOf: (session: FocusSession) => string | undefined, zone: string, dayStart: number): FocusRecord[] {
  return sessions.filter(session => session.status !== 'running' && session.ended_at)
    .sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, SHARED).flatMap(session => {
      const { id, started_at, ended_at } = session, date = logicalDateForInstant(started_at, zone, dayStart);
      const clock = parsedDue({ due_at: started_at, timezone: zone });
      if (!date || !clock) return [];
      const minutes = Math.max(0, Math.round((Date.parse(ended_at!) - Date.parse(started_at)) / 60_000));
      return [{ id, date: date.toString(), time: formatHHMM(clock.minutes), minutes, name: nameOf(session), started_at, ended_at }];
    });
}
export const focusRecordView = ({ date, time, minutes, name }: FocusRecord) => [date + ' ' + time, minutes + '분', name].filter(Boolean).join(' · ');

/** The very record on the card: still there, ended, and unchanged. */
export const sameFocus = (record: FocusRecord, sessions: readonly FocusSession[]) => sessions.some(session => session.id === record.id
  && session.status !== 'running' && session.started_at === record.started_at && session.ended_at === record.ended_at);
