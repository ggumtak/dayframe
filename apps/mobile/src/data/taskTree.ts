import type { Task } from '../lib/shared.ts';

type Node = Pick<Task, 'id' | 'parent_task_id'>;

/** A task together with every task nested beneath it. */
export function withDescendants(tasks: readonly Node[], id: string): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const task of tasks) {
      if (task.parent_task_id && ids.has(task.parent_task_id) && !ids.has(task.id)) {
        ids.add(task.id);
        grew = true;
      }
    }
  }
  return ids;
}

/**
 * The open tasks a delete takes: the task and every open one beneath it, also below a finished subtask, because the
 * server deletes the whole tree.
 */
export function withOpenDescendants(open: readonly Node[], completed: readonly Node[] | undefined, id: string): Set<string> {
  const openIds = new Set(open.map((task) => task.id));
  return new Set([...withDescendants([...open, ...(completed ?? [])], id)].filter((item) => item === id || openIds.has(item)));
}
