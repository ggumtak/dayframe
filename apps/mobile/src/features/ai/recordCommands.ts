import { logicalDateForInstant, parsedDue } from '../../lib/dayMath.ts';
import type { FocusSession } from '../../lib/shared.ts';
import { formatHHMM } from './time.ts';

/** One ended focus record (`counted`: its minutes are in the totals), as the request and its card name it. */
export type FocusRecord = { id: string; date: string; time: string; minutes: number; name?: string; counted: boolean;
  started_at: string; ended_at: string | null };

/** A finished task still names its records, so both kinds are needed. */
export type FocusNames = { open: readonly Named[]; completed: readonly Named[]; habits: readonly { id: string; name: string }[] };
type Named = { id: string; title: string };
const nameOf = ({ task_id, habit_id }: FocusSession, { open, completed, habits }: FocusNames) =>
  [...open, ...completed].find(task => task.id === task_id)?.title ?? habits.find(habit => habit.id === habit_id)?.name;

const SHARED = 20;

/** The newest records. A running timer is never among them. */
export function focusRecords(sessions: readonly FocusSession[], names: FocusNames, zone: string, dayStart: number): FocusRecord[] {
  return sessions.filter(session => session.status !== 'running' && session.ended_at)
    .sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, SHARED).flatMap(session => {
      const { id, started_at, ended_at } = session, date = logicalDateForInstant(started_at, zone, dayStart);
      const clock = parsedDue({ due_at: started_at, timezone: zone });
      if (!date || !clock) return [];
      const minutes = Math.max(0, Math.round((Date.parse(ended_at!) - Date.parse(started_at)) / 60_000));
      return [{ id, date: date.toString(), time: formatHHMM(clock.minutes), minutes, name: nameOf(session, names),
        counted: session.status === 'completed', started_at, ended_at }];
    });
}
export const focusRecordView = ({ date, time, minutes, name }: FocusRecord) => [date + ' ' + time, minutes + '분', name].filter(Boolean).join(' · ');

/** The very record on the card: still there, ended, and unchanged. */
export const sameFocus = (record: FocusRecord, sessions: readonly FocusSession[]) => sessions.some(session => session.id === record.id
  && session.status !== 'running' && session.started_at === record.started_at && session.ended_at === record.ended_at);
