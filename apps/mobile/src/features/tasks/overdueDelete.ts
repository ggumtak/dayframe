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
 * One that counts from its completion counts from now, as when it is completed or skipped by hand.
 */
export function missedTarget(task: Task, now: Temporal.Instant, dayStartHour: number): string | null {
  if (task.recurrence_mode === 'completion') return skipTarget(task, now);
  const today = logicalToday(task.timezone, dayStartHour, now).toZonedDateTime(task.timezone).toInstant();
  return skipTarget(task, today.subtract({ nanoseconds: 1 }));
}

const openById = (open: readonly Task[]) => new Map(open.filter((task) => !task.completed_at).map((task) => [task.id, task]));
const knownById = (open: readonly Task[], completed: Lists['completed']) => new Map([...(completed ?? []), ...open].map((task) => [task.id, task]));

/**
 * Whether `task` is beneath `id`, as far as can be told: once a parent is in neither list (finished on another phone, or
 * the finished ones are not loaded), anything may stand above it.
 */
function mayBeBeneath(task: Task | undefined, id: string, known: ReadonlyMap<string, Task>): boolean {
  const seen = new Set<string>();
  for (let at = task; at?.parent_task_id && !seen.has(at.id); at = known.get(at.parent_task_id)) {
    if (at.parent_task_id === id || !known.has(at.parent_task_id)) return true;
    seen.add(at.id);
  }
  return false;
}

/** Tells for an id whether deleting it would end a series: it repeats, or something repeating is or may be beneath it. */
export function seriesGuard({ open, completed }: Pick<Lists, 'open' | 'completed'>): (id: string) => boolean {
  const known = knownById(open, completed);
  const repeating = open.filter((task) => task.recurrence_rule && !task.completed_at);
  return (id) => repeating.some((task) => task.id === id || mayBeBeneath(task, id, known));
}

/**
 * The rows for `ids`, read from the lists as they are now: what is gone, finished or no longer overdue drops out, and
 * so does a subtask beneath one that is deleted, which is part of that row.
 */
export function overdueRows(ids: readonly string[], { open, completed, now, dayStartHour }: Lists): OverdueRow[] {
  const byId = openById(open);
  const nested = [...byId.values(), ...(completed ?? [])].filter((task) => task.parent_task_id);
  const endsSeries = seriesGuard({ open, completed });
  const rows: OverdueRow[] = [];
  const covered = new Set<string>();
  for (const id of new Set(ids)) {
    const task = byId.get(id);
    if (!task || !isOverdue(task, now.epochMilliseconds, dayStartHour)) continue;
    const family = withDescendants(nested, id);
    const effect = task.recurrence_rule ? (missedTarget(task, now, dayStartHour) ? 'skip' : 'keep')
      : endsSeries(id) ? 'keep' : 'delete';
    if (effect === 'delete') for (const other of family) if (other !== id) covered.add(other);
    rows.push({ task, effect, family });
  }
  return rows.filter((row) => !covered.has(row.task.id));
}

/** What confirming does with the `listed` ids, of which `ticked` were left chosen. */
export function overduePlan(listed: readonly string[], ticked: ReadonlySet<string>, lists: Lists): { remove: Task[]; skip: Task[]; left: number } {
  const kept = listed.filter((id) => !ticked.has(id));
  const rows = overdueRows(listed, lists).filter((row) => ticked.has(row.task.id));
  const known = knownById(lists.open, lists.completed);
  // One left out may prove to be beneath a chosen one, once the finished task between them is known: then neither goes.
  const remove = rows.filter((row) => row.effect === 'delete' && !kept.some((id) => mayBeBeneath(known.get(id), row.task.id, known)));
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

/** How soon after the finger lifts its press arrives, at the latest. */
const RELEASE_MS = 500;

/**
 * The handlers of a button that acts on what it showed when the finger went down, not on what came under it: `run` as it
 * was then. Sliding off and back presses in again, but is still the same touch. A screen reader's tap has no such moment
 * and runs the latest.
 */
export function heldPress() {
  let held: { run: () => void } | null = null;
  let touching = false;
  const release = () => {
    const mine = held;
    setTimeout(() => { if (held === mine && !touching) held = null; }, RELEASE_MS);
  };
  const lift = () => {
    touching = false;
    release();
  };
  return (run: () => void) => ({
    onTouchStart: (event: { nativeEvent: { touches: ArrayLike<unknown> } }) => {
      // A second finger is not a new touch.
      if (touching && event.nativeEvent.touches.length > 1) return;
      touching = true;
      held = { run };
    },
    onTouchEnd: lift,
    onTouchCancel: lift,
    onPressIn: () => { if (!touching) held = { run }; },
    onPressOut: () => { if (!touching) release(); },
    onPress: () => {
      const now = held?.run ?? run;
      held = null;
      now();
    },
  });
}
