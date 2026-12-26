import type { Temporal } from '@js-temporal/polyfill';

import { isOverdue } from '../../data/overdue.ts';
import { withDescendants } from '../../data/taskTree.ts';
import type { Task } from '../../lib/shared.ts';
import { skipTarget } from './batchUndo.ts';

// What 지난 할 일 삭제 lists and does, free of React Native so node:test can check it.

export interface OverdueRow {
  task: Task;
  /**
   * `skip`: a repeating task only passes over the missed occurrence. `keep`: it cannot be chosen, since that would end
   * a series (no next occurrence to move to, or a repeating subtask beneath a one-off task).
   */
  effect: 'delete' | 'skip' | 'keep';
  /** The task and everything beneath it, finished subtasks too: the server deletes the whole tree. */
  family: ReadonlySet<string>;
}

interface Lists { open: readonly Task[]; completed: readonly Task[] | undefined; now: Temporal.Instant; dayStartHour: number }

/**
 * The rows for `ids`, read from the lists as they are now: what is gone, finished or no longer overdue drops out, and
 * so does a subtask beneath another of them, which is part of that row.
 */
export function overdueRows(ids: readonly string[], { open, completed, now, dayStartHour }: Lists): OverdueRow[] {
  const byId = new Map(open.filter((task) => !task.completed_at).map((task) => [task.id, task]));
  const nested = [...byId.values(), ...(completed ?? [])].filter((task) => task.parent_task_id);
  const rows: OverdueRow[] = [];
  const covered = new Set<string>();
  for (const id of new Set(ids)) {
    const task = byId.get(id);
    if (!task || !isOverdue(task, now.epochMilliseconds, dayStartHour)) continue;
    const family = withDescendants(nested, id);
    for (const other of family) if (other !== id) covered.add(other);
    const effect = task.recurrence_rule ? (skipTarget(task, now) ? 'skip' : 'keep')
      : [...family].some((other) => byId.get(other)?.recurrence_rule) ? 'keep' : 'delete';
    rows.push({ task, effect, family });
  }
  return rows.filter((row) => !covered.has(row.task.id));
}

/** What confirming does with the `listed` ids, of which `ticked` were left chosen. */
export function overduePlan(listed: readonly string[], ticked: ReadonlySet<string>, lists: Lists): { remove: Task[]; skip: Task[]; left: number } {
  const kept = listed.filter((id) => !ticked.has(id));
  const rows = overdueRows(listed, lists).filter((row) => ticked.has(row.task.id));
  return {
    // One left out may prove to be beneath a chosen one, once the finished task between them is known: then neither goes.
    remove: rows.filter((row) => row.effect === 'delete' && !kept.some((id) => row.family.has(id))).map((row) => row.task),
    skip: rows.filter((row) => row.effect === 'skip').map((row) => row.task),
    // Repeating ones whose rule gives no next occurrence.
    left: rows.filter((row) => row.effect === 'keep' && row.task.recurrence_rule).length,
  };
}
