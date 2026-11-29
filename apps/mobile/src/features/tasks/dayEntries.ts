import type { Task } from '@/lib/shared';

/**
 * A day's dated tasks without the subtasks whose parent is listed that day too: the parent's row already shows
 * them when it is expanded, so they would appear twice (`todayList` does the same for 오늘).
 */
export function withoutNestedSubtasks(tasks: readonly Task[]): Task[] {
  const ids = new Set(tasks.map((task) => task.id));
  return tasks.filter((task) => !task.parent_task_id || !ids.has(task.parent_task_id));
}
