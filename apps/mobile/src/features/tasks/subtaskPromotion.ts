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

/** The open top-level tasks a promoted subtask joins (same list, not nested), for its position. */
export function rootSiblingsIn<T extends Pick<Task, 'parent_task_id' | 'project_id'>>(
  openTasks: readonly T[], projectId: string | null,
): T[] {
  return openTasks.filter((task) => !task.parent_task_id && task.project_id === projectId);
}
