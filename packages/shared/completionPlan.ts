// What completing tasks does to their subtasks, for the app and the MCP tool. Kept free of React Native so node:test can check it.

interface PlanTask { id: string; parent_task_id: string | null; recurrence_rule: string | null }

export interface CompletionPlan<T extends PlanTask> {
  /** Every task to complete: the ones asked for and, for a one-off, its open subtasks at every depth. */
  complete: T[];
  /** Completed subtasks of a repeating checklist, reopened for its next round (and checked again on 실행 취소). */
  reopen: T[];
  /** The open subtasks completed along with a one-off parent, for the toast. */
  carried: number;
}

/**
 * Completing `tasks` (one, or a selection): a one-off parent takes its open subtasks along, so none is left loose; a
 * repeating checklist reopens its completed subtasks for the next round. A task that is itself under another one of
 * `tasks` is completed once. `open` and `completed` are the cached open and completed tasks.
 */
export function completionPlan<T extends PlanTask>(tasks: readonly T[], open: readonly T[], completed: readonly T[]): CompletionPlan<T> {
  const done = new Set<string>();
  const complete: T[] = [];
  const reopen: T[] = [];
  let carried = 0;
  const add = (task: T) => {
    if (done.has(task.id)) return false;
    done.add(task.id);
    complete.push(task);
    return true;
  };
  for (const task of tasks) {
    add(task);
    if (task.recurrence_rule) {
      for (const child of completed) if (child.parent_task_id === task.id && !reopen.includes(child)) reopen.push(child);
      continue;
    }
    // Open tasks under this one, depth first by parent.
    const under = new Set([task.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const item of open) {
        if (item.parent_task_id && under.has(item.parent_task_id) && !under.has(item.id)) {
          under.add(item.id);
          grew = true;
          if (add(item)) carried += 1;
        }
      }
    }
  }
  return { complete, reopen, carried };
}
