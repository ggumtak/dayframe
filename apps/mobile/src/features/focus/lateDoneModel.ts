// Tasks finished from the focus timer before the list of tasks was there, kept free of React Native so node:test can check them.

import { completionPlan } from '../../../../../packages/shared/completionPlan.ts';

/** 완료 on the timer's notification or pill, waiting for the list to check its task off. */
export interface LateDone {
  taskId: string;
  /** When it was tapped, which is when the task counts as done. */
  at: number;
  /** When the set began, or was linked to this task. */
  since: number;
}

/** `waiting` with `done` added, once for each task. */
export const withLateDone = (waiting: readonly LateDone[], done: LateDone): LateDone[] =>
  [...waiting.filter((item) => item.taskId !== done.taskId), done];

export const withoutLateDone = (waiting: readonly LateDone[], done: LateDone): LateDone[] =>
  waiting.filter((item) => item.taskId !== done.taskId || item.at !== done.at);

export function parseLateDone(raw: string): LateDone[] {
  const value: unknown = JSON.parse(raw);
  return Array.isArray(value) ? value.filter((item): item is LateDone => !!item && typeof item.taskId === 'string' && !!item.taskId
    && Number.isFinite(item.at) && Number.isFinite(item.since)) : [];
}

interface Row { id: string; parent_task_id: string | null; updated_at: string; completed_at: string | null; recurrence_rule: string | null }

/**
 * The task to check off, or undefined when it is no longer sure that it is the one that was meant: it is gone (done or
 * deleted elsewhere), or it was changed after the tap. A repeating task keeps its ID, and any change since the set began
 * may have moved it to its next day. An open subtask added or changed after the tap would be checked off along with it.
 */
export function lateDoneTask<T extends Row>(done: LateDone, open: readonly T[]): T | undefined {
  const task = open.find((item) => item.id === done.taskId && !item.completed_at);
  if (!task || !(Date.parse(task.updated_at) <= (task.recurrence_rule ? Math.min(done.since, done.at) : done.at))) return undefined;
  return completionPlan([task], open, []).complete.every((item) => Date.parse(item.updated_at) <= done.at) ? task : undefined;
}
