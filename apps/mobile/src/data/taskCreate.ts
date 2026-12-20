import { ApiFailure, rejectsField } from '../lib/apiErrors.ts';
import type { Task, TaskInput } from '../lib/shared.ts';
import { isHiddenTag } from '../features/tasks/taskKind.ts';

type TaskApi = { createTask(input: TaskInput): Promise<Task>; task(id: string): Promise<Task> };

/** A conflict may follow a lost reply and a newer kind edit. Read only, including on legacy responses. */
export async function createOnce(api: TaskApi, input: TaskInput & { id: string }, created = false) {
  if (created) return { task: await api.task(input.id), repair: false };
  try {
    const task = await api.createTask(input);
    return { task, repair: input.kind === 'check' && task.kind !== 'check' };
  } catch (error) {
    // A strict older API cannot perform an atomic check insert. Keep the outbox until rollout.
    if (input.kind && rejectsField(error, 'kind')) throw new ApiFailure(503, 'SERVER', 'Waiting for kind support');
    if (!(error instanceof ApiFailure && error.status === 409)) throw error;
    return { task: await api.task(input.id), repair: false };
  }
}

export type TagProgress = { remainingTags?: string[] };

export async function finishTags(progress: TagProgress, names: readonly string[],
  attach: (name: string) => Promise<void>, checkpoint: () => Promise<unknown>) {
  const pending = (progress.remainingTags ?? names).filter(name => !isHiddenTag(name));
  for (const [index, name] of pending.entries()) {
    await attach(name);
    progress.remainingTags = pending.slice(index + 1);
    await checkpoint();
  }
}
