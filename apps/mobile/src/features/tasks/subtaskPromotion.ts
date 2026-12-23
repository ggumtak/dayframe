import type { Task, TaskInput } from '../../lib/shared.ts';

// "상위 할 일로 분리" without React Native, so node:test can check it.
//
// The server keeps a task's parent fixed (the `Task parent is immutable` trigger, and `parent_task_id` is not in the
// PATCH schema), so a subtask is promoted by creating a top-level copy and deleting the original once the undo toast
// has gone. The copy keeps everything the subtask had and takes its list from the parent (a subtask has none: the
// database requires `project_id` and `section_id` to be null under a parent).

/** Fields a subtask carries over to its top-level copy. */
export function promotedSubtaskInput(
  subtask: Task,
  parent: Pick<Task, 'project_id' | 'section_id'> | null | undefined,
  rootSiblings: readonly Pick<Task, 'position'>[],
): Omit<TaskInput, 'id'> {
  const position = rootSiblings.length ? Math.max(...rootSiblings.map((task) => task.position)) + 1024 : 1024;
  return {
    title: subtask.title,
    notes: subtask.notes,
    priority: subtask.priority,
    timezone: subtask.timezone,
    position,
    project_id: parent?.project_id ?? null,
    section_id: parent?.project_id ? parent.section_id ?? null : null,
    ...(subtask.due_at ? { due_at: subtask.due_at, all_day: subtask.all_day } : {}),
    ...(subtask.recurrence_rule ? { recurrence_rule: subtask.recurrence_rule, recurrence_mode: subtask.recurrence_mode } : {}),
    ...(subtask.recurrence_local_time ? { recurrence_local_time: subtask.recurrence_local_time } : {}),
    ...(subtask.duration_minutes ? { duration_minutes: subtask.duration_minutes } : {}),
  };
}

/**
 * The open tasks as a copied tree has to show them: one under a finished subtask stands under its nearest open ancestor.
 * The originals are deleted with everything below them, so a copy made without it would lose that task.
 * Null when a parent is in neither list: the finished ones are not loaded, or older than the open ones.
 */
export function openTree(open: readonly Task[], completed: readonly Task[] | undefined): Task[] | null {
  const openIds = new Set(open.map((task) => task.id));
  const parents = new Map((completed ?? []).map((task) => [task.id, task.parent_task_id]));
  const tree: Task[] = [];
  for (const task of open) {
    let parent = task.parent_task_id;
    if (parent && !openIds.has(parent)) {
      const seen = new Set<string>();
      while (parent && !openIds.has(parent) && !seen.has(parent)) {
        if (!parents.has(parent)) return null;
        seen.add(parent);
        parent = parents.get(parent) ?? null;
      }
    }
    tree.push(parent && parent !== task.parent_task_id && parent !== task.id ? { ...task, parent_task_id: parent } : task);
  }
  return tree;
}

/** The open top-level tasks a promoted subtask joins (same list, not nested), for its position. */
export function rootSiblingsIn<T extends Pick<Task, 'parent_task_id' | 'project_id'>>(
  openTasks: readonly T[], projectId: string | null,
): T[] {
  return openTasks.filter((task) => !task.parent_task_id && task.project_id === projectId);
}
