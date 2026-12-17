import { Temporal } from '@js-temporal/polyfill';

import { dueDate, dueMinutes, instantFor, logicalToday } from '../../lib/dayMath.ts';
import { occurrenceDates, type NextOccurrence } from '../../lib/occurrences.ts';
import type { Task } from '../../lib/shared.ts';
import { placementFits } from '../tasks/placement.ts';
import { previewStartMinutes } from '../tasks/timelineLayout.ts';

import type { Commitment, Plan } from './model.ts';
import { Changed, update, type Book } from './state.ts';

export type Slot = Plan & { day: string; start: number };
type Window = { zone: string; startHour: number; dayStart: number; dayEnd: number };
type Block = { from: number; to: number };

export function slotRange(slot: Slot, clock: (minutes: number) => string) {
  const end = slot.start + slot.minutes;
  return clock(slot.start) + ' – ' + (end === 1440 ? '자정' : clock(end));
}

// Reserve real instants, including repeat previews and a previous day's spill into this
// day. The 30-minute fallback protects space, never counts toward recorded practice.
function occupied(tasks: Task[], first: Temporal.PlainDate, last: Temporal.PlainDate, next: NextOccurrence) {
  const blocks: Block[] = [];
  for (const task of tasks) {
    if (task.completed_at || task.all_day || !task.due_at) continue;
    const duration = (task.duration_minutes ?? 30) * 60000;
    const real = Date.parse(task.due_at);
    blocks.push({ from: real, to: real + duration });
    if (!task.recurrence_rule) continue;
    const start = previewStartMinutes(task, dueMinutes(task));
    if (start === null) continue;
    const due = dueDate(task);
    for (const date of occurrenceDates(task, first.subtract({ days: 2 }), last.add({ days: 1 }), next)) {
      if (due?.equals(date)) continue;
      const from = Date.parse(instantFor(date, start, task.timezone));
      blocks.push({ from, to: from + duration });
    }
  }
  return blocks;
}

export function freeSlots(week: string, minutes: Plan['minutes'], tasks: Task[] | undefined, window: Window,
  now: Temporal.Instant, next: NextOccurrence, exact?: Slot): Slot[] {
  if (!tasks) return [];
  const { zone, startHour, dayStart, dayEnd } = window;
  const start = Temporal.PlainDate.from(week);
  const end = start.add({ days: 6 });
  const today = logicalToday(zone, startHour, now);
  const wall = now.toZonedDateTimeISO(zone);
  const first = Temporal.PlainDate.compare(start, today) > 0 ? start : today;
  const occupiedTime = occupied(tasks, first, end, next);
  const result: Slot[] = [];
  for (let day = first; Temporal.PlainDate.compare(day, end) <= 0; day = day.add({ days: 1 })) {
    if (exact && (day.toString() !== exact.day || zone !== exact.zone)) continue;
    if (Temporal.PlainDate.compare(day, wall.toPlainDate()) < 0) continue;
    const after = day.equals(wall.toPlainDate()) ? wall.hour * 60 + wall.minute + (exact ? 1 : 5) : 0;
    const floor = Math.max(after, startHour * 60, dayStart);
    for (let at = exact?.start ?? Math.ceil(floor / 5) * 5; at + minutes <= dayEnd; at += 5) {
      if (exact && at !== exact.start) break;
      if (at < floor || !placementFits(day, at, minutes, zone, startHour, now)) continue;
      const due = instantFor(day, at, zone);
      const ms = Date.parse(due);
      if (exact && exact.due !== due) continue;
      const overlap = occupiedTime.find(b => ms < b.to && ms + minutes * 60000 > b.from);
      if (overlap) {
        const skip = Math.max(1, Math.ceil((overlap.to - ms) / 300000));
        at += (skip - 1) * 5;
        continue;
      }
      // A local interval crossing a clock change can display a different
      // length or run past the owner's chosen evening cutoff.
      const finish = Temporal.Instant.fromEpochMilliseconds(ms + minutes * 60000).toZonedDateTimeISO(zone);
      if (finish.hour * 60 + finish.minute !== (at + minutes) % 1440) continue;
      result.push({ day: day.toString(), start: at, due, minutes, zone });
      break;
    }
  }
  return result;
}

// Never derive a task title, notes or prompt context from practice writing.
export const practiceTaskTitle = '이번 주 연습';
export function practiceTask(id: string, { due, minutes, zone }: Plan) {
  return { id, input: { title: practiceTaskTitle, due_at: due, timezone: zone, all_day: false, duration_minutes: minutes } };
}

export function reserveSlot(book: Book, week: Commitment, slot: Slot) {
  if (week.link?.kind === 'task' || week.plan?.queued || slot.day < week.week
    || slot.day > Temporal.PlainDate.from(week.week).add({ days: 6 }).toString()) throw new Changed();
  const { due, minutes, zone } = slot;
  const reserved = { ...week, updatedAt: Date.now(), plan: { due, minutes, zone } };
  return { next: update(book, week, reserved), reserved };
}

// The commitment's UUID is also its single task UUID. A crash between these stores may
// leave a retryable reservation. Never enqueue a task just by opening/restoring a file.
export async function placeOnce(week: Commitment, slot: Slot, ops: {
  valid: () => boolean;
  write: (fn: (book: Book) => Book) => Promise<Book>;
  exists: (id: string) => boolean;
  enqueue: (vars: ReturnType<typeof practiceTask>) => void;
  flush: () => Promise<boolean>;
}) {
  if (week.plan?.queued) return;
  if (ops.exists(week.id)) {
    if (!await ops.flush()) throw new Error('Task storage unavailable');
    return;
  }
  if (!ops.valid()) throw new Changed();
  let reserved: Commitment | undefined;
  await ops.write(book => {
    const reservation = reserveSlot(book, week, slot);
    reserved = reservation.reserved;
    return reservation.next;
  });
  if (!reserved || !ops.valid()) throw new Changed();
  if (!ops.exists(week.id)) ops.enqueue(practiceTask(week.id, slot));
  if (!await ops.flush()) throw new Error('Task storage unavailable');
  const accepted = reserved;
  await ops.write(book => update(book, accepted, { ...accepted, plan: { ...accepted.plan!, queued: true }, updatedAt: Date.now() }));
}
