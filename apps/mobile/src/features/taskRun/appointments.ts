import type { Task } from '../../lib/shared.ts';
import { splitToday } from '../tasks/todayList.ts';
import { occurrence, type Step, type TaskRun } from './model.ts';

export { occurrence };

type Item = Pick<Task, 'id' | 'due_at' | 'all_day' | 'completed_at' | 'parent_task_id'>;
export type Appointment = Step & { at: number };
// Match the strip and card, including a child whose parent has no Today bucket.
export function dayAppointments(tasks: Iterable<Task>, checks: ReadonlySet<string>, start: number, end: number,
  now: number, dayStartHour: number) {
  if (!checks.size) return [];
  const { due, overdue } = splitToday([...tasks].filter(t => !t.completed_at), () => 0, now, dayStartHour);
  return appointments([...overdue, ...due], checks, start, end);
}

export function appointments(tasks: Iterable<Item>, checks: ReadonlySet<string>, start: number, end: number) {
  const result: Appointment[] = [];
  for (const task of tasks) {
    if (!checks.has(task.id) || !task.due_at || task.all_day || task.completed_at) continue;
    const at = Date.parse(task.due_at);
    if (at >= start && at < end) result.push({ id: task.id, due: task.due_at, at });
  }
  return result.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

// An edit to a time already in the past is not a clock crossing. On cold restore the
// owned session start is the lower bound, so a suspended app can still catch up.
export function observeAppointments(items: Appointment[], now: number, previous?: ReadonlySet<string>) {
  return items.filter(item => !previous || item.at >= now || previous.has(occurrence(item)));
}

// Even an empty observation is meaningful: past edits rejected before suspension
// must not turn into a first observation on restart. Only write a changed set.
export function observeRun(run: TaskRun, current: Appointment[], now: number) {
  const previous = run.observed?.session === run.session ? run.observed.keys : undefined;
  const items = observeAppointments(current, now, previous && new Set(previous));
  const keys = items.map(occurrence);
  if (!run.session || (previous?.length === keys.length && previous.every((key, i) => key === keys[i]))) {
    return { items, run };
  }
  return { items, run: { ...run, observed: { session: run.session, keys } } };
}

export function nextAppointment(items: Appointment[], run: TaskRun, after: number) {
  const seen = new Set(run.pausedAlerts);
  return items.find(item => item.at > after && !seen.has(occurrence(item)));
}

/** Only the owned session's open interval can cross an appointment. An expired timer wins. */
export function appointmentDecision(previous: number, now: number, run: TaskRun,
  session: { id: string; date: string; paused: boolean; endsAt: number | null }, items: Appointment[],
  day?: { start: number; end: number }) {
  if (session.id !== run.session || session.date !== run.date || now <= previous
    || (session.endsAt !== null && now >= session.endsAt)) return;
  // Keep fired occurrences for this logical day even across A → B → A edits or an undo.
  const seen = new Set(run.pausedAlerts?.filter(key => {
    const at = Date.parse(key.slice(key.indexOf('|') + 1));
    return !day || (at >= day.start && at < day.end);
  }));
  const crossed = items.filter(item => item.at > previous && item.at <= now && !seen.has(occurrence(item)));
  if (!crossed.length) return;
  const { id, due } = crossed[0];
  for (const item of crossed) seen.add(occurrence(item));
  return { pause: !session.paused, run: { ...run, pausedAlerts: [...seen], appointment: { id, due } } };
}
