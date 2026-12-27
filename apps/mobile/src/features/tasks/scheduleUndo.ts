import { Temporal } from '@js-temporal/polyfill';

import type { Task, TaskPatch } from '../../lib/shared.ts';

// Pure: how to put a task's schedule back after a move (no React Native), so it can be tested with node:test.

export interface ScheduleUndo {
  patch: TaskPatch;
  /** A second patch to send after it (see `restoredSchedule` and `occurrenceBack`). */
  then?: TaskPatch;
  /** The occurrence slot to put back in the cache when only this occurrence was moved. */
  occurrenceAt?: string | null;
}

const same = (a: string, b: string) => Date.parse(a) === Date.parse(b);

/**
 * The moves, in order, that take one occurrence of a repeat from `at` back to where `before` had it. A skip, a completion
 * or a move onto another slot of the series forgets the slot this occurrence came from. Moved straight back, "every
 * Friday, this week on Wednesday" would take next Friday for that slot, and completing it would skip that Friday too. So a
 * moved occurrence goes back over its own slot, which is remembered again as it leaves it.
 */
export function occurrenceBack(before: Pick<Task, 'occurrence_at'> & { due_at: string }, at: string): Extract<TaskPatch, { preserve_recurrence: true }>[] {
  const { due_at, occurrence_at: slot } = before;
  const move = (to: string, from: string) => ({ due_at: to, expected_due_at: from, preserve_recurrence: true as const });
  if (!slot || same(slot, due_at) || same(slot, at)) return [move(due_at, at)];
  return [move(slot, at), move(due_at, slot)];
}

type ScheduleFields = Pick<Task, 'due_at' | 'all_day' | 'recurrence_rule' | 'recurrence_mode' | 'recurrence_local_time' | 'occurrence_at'>;

const sameSeries = (a: ScheduleFields, b: ScheduleFields) =>
  a.recurrence_rule === b.recurrence_rule
  && (a.recurrence_mode ?? 'schedule') === (b.recurrence_mode ?? 'schedule')
  && (a.recurrence_local_time ?? null) === (b.recurrence_local_time ?? null);

/**
 * The patches, in order, that put back every schedule field. Setting a repeat's date starts its series there, so an
 * occurrence that had been moved goes back in two steps: the series on its own slot, then the move. In one step
 * "every Monday, this week on Tuesday" would come back as every Tuesday.
 */
export function restoredSchedule(before: ScheduleFields): TaskPatch[] {
  const fields = {
    all_day: before.all_day, recurrence_rule: before.recurrence_rule, recurrence_mode: before.recurrence_mode,
    recurrence_local_time: before.recurrence_local_time,
  };
  const { due_at, occurrence_at: slot } = before;
  if (!before.recurrence_rule || !due_at || !slot || Date.parse(slot) === Date.parse(due_at)) return [{ due_at, ...fields }];
  return [{ due_at: slot, ...fields }, { due_at, expected_due_at: slot, preserve_recurrence: true }];
}

/**
 * The patches, in order, for a change of a repeat's time that keeps its date. With the current occurrence moved off its
 * own day, one patch would start the series on the moved day: "every Monday, this week on Tuesday" given a new time
 * would become every Tuesday. The series gets its time on its own day first, then the move is made again.
 */
export function seriesPatches(task: ScheduleFields & Pick<Task, 'timezone'>, patch: TaskPatch): TaskPatch[] {
  if (patch.preserve_recurrence || !patch.due_at || !task.recurrence_rule || !task.due_at || !task.occurrence_at) return [patch];
  if (patch.recurrence_rule !== undefined && patch.recurrence_rule !== task.recurrence_rule) return [patch];
  const local = (at: string) => Temporal.Instant.from(at).toZonedDateTimeISO(task.timezone);
  const due = local(patch.due_at);
  const slotDay = local(task.occurrence_at).toPlainDate();
  if (!due.toPlainDate().equals(local(task.due_at).toPlainDate()) || due.toPlainDate().equals(slotDay)) return [patch];
  const slot = slotDay.toZonedDateTime({ timeZone: task.timezone, plainTime: due.toPlainTime() }).toInstant().toString();
  return [{ ...patch, due_at: slot }, { due_at: patch.due_at, expected_due_at: slot, preserve_recurrence: true }];
}

/**
 * An edit that may set schedule fields next to others (에일리's), and the way back: `revert` holds the old values of the
 * other fields it sets. A repeat whose current occurrence is moved keeps its own day both ways, and only a new day moves
 * this occurrence alone, as in the date sheet.
 */
export function scheduleEdit(
  before: ScheduleFields & Pick<Task, 'timezone'>, patch: TaskPatch, revert: TaskPatch,
): { patches: TaskPatch[]; back: TaskPatch[] } {
  if (before.recurrence_rule && before.due_at && !patch.preserve_recurrence && patch.due_at && patch.all_day === before.all_day
    && patch.recurrence_rule === undefined && patch.recurrence_mode === undefined) {
    const from = Temporal.Instant.from(before.due_at).toZonedDateTimeISO(before.timezone);
    const to = Temporal.Instant.from(patch.due_at).toZonedDateTimeISO(before.timezone);
    if (from.toPlainTime().equals(to.toPlainTime()) && !from.toPlainDate().equals(to.toPlainDate())) {
      const { due_at, all_day: _, recurrence_local_time: __, ...rest } = patch;
      const others = (fields: TaskPatch) => (Object.keys(fields).length ? [fields] : []);
      const move = (at: string, expected_due_at: string): TaskPatch => ({ due_at: at, expected_due_at, preserve_recurrence: true });
      return {
        patches: [...others(rest), move(due_at, before.due_at)],
        back: [...others(revert), ...occurrenceBack({ due_at: before.due_at, occurrence_at: before.occurrence_at }, due_at)],
      };
    }
  }
  const [schedule, ...then] = restoredSchedule(before);
  return { patches: seriesPatches(before, patch), back: [{ ...revert, ...schedule } as TaskPatch, ...then] };
}

/**
 * The patch that takes a task from `current` back to `before`. A repeating task whose series was left alone (only this
 * occurrence moved, such as 오늘로 or a spread of 지난 일) moves that occurrence back with `preserve_recurrence`, so the
 * series keeps its anchor; anything else restores every schedule field, repeat included.
 */
export function scheduleUndo(before: ScheduleFields, current: ScheduleFields | undefined): ScheduleUndo {
  if (before.recurrence_rule && before.due_at && current?.due_at && sameSeries(before, current)) {
    const [patch, then] = occurrenceBack({ due_at: before.due_at, occurrence_at: before.occurrence_at }, current.due_at);
    return { patch, ...(then && { then }), occurrenceAt: before.occurrence_at ?? null };
  }
  const [patch, then] = restoredSchedule(before);
  return then ? { patch, then } : { patch };
}

/**
 * How a new time for a repeating task lands when only this occurrence is meant (the timeline, 오늘 정리's 자동 배치):
 * `occurrence` moves this one only (the server's `preserve_recurrence`); `refuse` for an all-day series, which the
 * server cannot time for one day without timing every day; `series` otherwise (one-offs, no new time, or the whole
 * series asked for, as in the date sheet).
 */
export function timeChangeScope(
  task: Pick<Task, 'recurrence_rule' | 'due_at' | 'all_day'>, timeChanged: boolean, minutes: number | null | undefined,
  occurrenceOnly: boolean,
): 'series' | 'occurrence' | 'refuse' {
  if (!occurrenceOnly || !timeChanged || !task.recurrence_rule || !task.due_at || minutes === null || minutes === undefined) return 'series';
  return task.all_day ? 'refuse' : 'occurrence';
}

/**
 * Where 내일 (the swipe, the menu) puts a task: the day after its own date when that is still ahead (a task shown on a
 * later day of 할 일 moves one day on from there), otherwise tomorrow.
 */
export function postponeTarget(taskDate: Temporal.PlainDate | null, today: Temporal.PlainDate): Temporal.PlainDate {
  const from = taskDate && taskDate.until(today, { largestUnit: 'days' }).days < 0 ? taskDate : today;
  return from.add({ days: 1 });
}
