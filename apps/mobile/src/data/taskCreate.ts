import { ApiFailure, rejectsField } from '../lib/apiErrors.ts';
import type { Task, TaskInput } from '../lib/shared.ts';
import { inferTaskKind, isHiddenTag, type TaskKind } from '../features/tasks/taskKind.ts';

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

type Draft = {
  input: TaskInput; projectName?: string | null; taskKind?: TaskKind; tagNames?: string[];
};

export function initialKind(draft: Draft, listDefault: boolean) {
  const { input, taskKind } = draft;
  if (!taskKind && draft.projectName && !input.parent_task_id && !input.project_id) return undefined;
  return inferTaskKind({ timed: !!input.due_at && !input.all_day, durationMinutes: input.duration_minutes ?? null,
    listDefault, override: taskKind });
}

/** Resolve once and checkpoint both the ID and choice. Retries must not consult a changed list default. */
export async function resolveNamedList(draft: Draft, project: (name: string) => Promise<{ id: string }>,
  listChecks: (id: string) => Promise<boolean>, checkpoint: () => Promise<void>) {
  if (!draft.projectName || draft.input.parent_task_id) return;
  const id = draft.input.project_id ?? (await project(draft.projectName)).id;
  const input = { ...draft.input, project_id: id };
  draft.taskKind ??= draft.tagNames?.some(isHiddenTag) ? 'check' : initialKind({ input }, await listChecks(id));
  draft.input = input;
  await checkpoint();
}
