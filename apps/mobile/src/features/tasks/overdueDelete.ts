import type { Temporal } from '@js-temporal/polyfill';

import { isOverdue } from '../../data/overdue.ts';
import { withDescendants } from '../../data/taskTree.ts';
import { logicalToday } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';
import { skipTarget } from './batchUndo.ts';

// What 지난 할 일 삭제 lists and does, free of React Native so node:test can check it.

export interface OverdueRow {
  task: Task;
  /**
   * `skip`: a repeating task only passes over the missed occurrence. `keep`: it cannot be chosen, since that would end
   * a series (no next occurrence to move to, or a repeating subtask beneath a one-off task, as far as can be told).
   */
  effect: 'delete' | 'skip' | 'keep';
  /** The task and everything beneath it, finished subtasks too: the server deletes the whole tree. */
  family: ReadonlySet<string>;
}

interface Lists { open: readonly Task[]; completed: readonly Task[] | undefined; now: Temporal.Instant; dayStartHour: number }

/**
 * Where a missed repeating task goes: to its first occurrence of the owner's today or later, also when that time has
 * passed, so that only what was missed before today is given up. Like `isOverdue`, an occurrence belongs to its date.
 */
export function missedTarget(task: Task, now: Temporal.Instant, dayStartHour: number): string | null {
  const today = logicalToday(task.timezone, dayStartHour, now).toZonedDateTime(task.timezone).toInstant();
  return skipTarget(task, today.subtract({ nanoseconds: 1 }));
}

const openById = (open: readonly Task[]) => new Map(open.filter((task) => !task.completed_at).map((task) => [task.id, task]));

/**
 * Whether what stands above `task` cannot be told: a parent is not open and the finished ones are not loaded. It may be
 * beneath any one-off task then.
 */
function strays(task: Task | undefined, byId: ReadonlyMap<string, Task>, completed: Lists['completed']): boolean {
  if (completed) return false;
  const seen = new Set<string>();
  for (let at = task; at?.parent_task_id && !seen.has(at.id); at = byId.get(at.parent_task_id)) {
    if (!byId.has(at.parent_task_id)) return true;
    seen.add(at.id);
  }
  return false;
}

/**
 * The rows for `ids`, read from the lists as they are now: what is gone, finished or no longer overdue drops out, and
 * so does a subtask beneath another of them, which is part of that row.
 */
export function overdueRows(ids: readonly string[], { open, completed, now, dayStartHour }: Lists): OverdueRow[] {
  const byId = openById(open);
  const nested = [...byId.values(), ...(completed ?? [])].filter((task) => task.parent_task_id);
  const unsure = [...byId.values()].some((task) => task.recurrence_rule && strays(task, byId, completed));
  const rows: OverdueRow[] = [];
  const covered = new Set<string>();
  for (const id of new Set(ids)) {
    const task = byId.get(id);
    if (!task || !isOverdue(task, now.epochMilliseconds, dayStartHour)) continue;
    const family = withDescendants(nested, id);
    for (const other of family) if (other !== id) covered.add(other);
    const effect = task.recurrence_rule ? (missedTarget(task, now, dayStartHour) ? 'skip' : 'keep')
      : unsure || [...family].some((other) => byId.get(other)?.recurrence_rule) ? 'keep' : 'delete';
    rows.push({ task, effect, family });
  }
  return rows.filter((row) => !covered.has(row.task.id));
}

/** What confirming does with the `listed` ids, of which `ticked` were left chosen. */
export function overduePlan(listed: readonly string[], ticked: ReadonlySet<string>, lists: Lists): { remove: Task[]; skip: Task[]; left: number } {
  const kept = listed.filter((id) => !ticked.has(id));
  const rows = overdueRows(listed, lists).filter((row) => ticked.has(row.task.id));
  const byId = openById(lists.open);
  const unsure = kept.some((id) => strays(byId.get(id), byId, lists.completed));
  // One left out may prove to be beneath a chosen one, once the finished task between them is known: then neither goes.
  const remove = unsure ? [] : rows.filter((row) => row.effect === 'delete' && !kept.some((id) => row.family.has(id)));
  const skip = rows.filter((row) => row.effect === 'skip');
  return {
    remove: remove.map((row) => row.task),
    skip: skip.map((row) => row.task),
    // Chosen, but kept for one of the reasons above.
    left: rows.length - remove.length - skip.length,
  };
}

/**
 * The `listed` ids of an open sheet without the ticked ones that left its `rows` (moved or finished elsewhere): should one
 * be overdue again, as after midnight, it must not go unseen. An unticked one stays, still never taken along.
 */
export function stillListed(listed: readonly string[], ticked: ReadonlySet<string>, rows: readonly OverdueRow[]): readonly string[] {
  const shown = new Set(rows.map((row) => row.task.id));
  const left = listed.filter((id) => shown.has(id) || !ticked.has(id));
  return left.length === listed.length ? listed : left;
}

/** How soon after the finger lifts its press arrives. */
const RELEASE_MS = 500;

/**
 * What a press acts on: `T` as it was when the finger went down, not as it became under it. A screen reader's tap has no
 * such moment and takes the latest.
 */
export function heldPress<T>() {
  let held: { value: T } | null = null;
  return {
    down: (value: T) => { held = { value }; },
    up: () => {
      const mine = held;
      setTimeout(() => { if (held === mine) held = null; }, RELEASE_MS);
    },
    take: (latest: T): T => {
      const value = held ? held.value : latest;
      held = null;
      return value;
    },
  };
}
