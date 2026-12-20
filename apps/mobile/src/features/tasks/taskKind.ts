import { CHECK_ONLY_TAG, isHiddenTag, type TaskKind } from '../../../../../packages/shared/taskKind.ts';
import { ApiFailure, MutationAbortedError } from '../../lib/apiErrors.ts';
import type { Tag, TaskTag } from '../../lib/shared.ts';

export * from '../../../../../packages/shared/taskKind.ts';
export type KindChange = { taskId: string; kind: TaskKind };

export function pendingKind(action: unknown, variables: unknown): KindChange | undefined {
  const v = variables as { id?: string; created?: boolean; taskKind?: TaskKind; tagNames?: string[] } | undefined;
  if (action === 'kind') return variables as KindChange;
  if (action === 'create' && v?.id && !v.created) {
    const kind = v.taskKind ?? (v.tagNames?.some(isHiddenTag) ? 'check' : undefined);
    if (kind) return { taskId: v.id, kind };
  }
}

export function projectKinds(tags: readonly Tag[] | undefined, links: readonly TaskTag[] | undefined,
  pending: readonly (KindChange | undefined)[], tasks?: readonly { id: string; kind?: TaskKind }[]) {
  const hidden = new Set(tags?.filter(tag => isHiddenTag(tag.name)).map(tag => tag.id));
  const checks = new Set<string>();
  let ready = !!tags && !!links;
  const known = new Set(tags?.map(t => t.id));
  for (const link of links ?? []) {
    if (!known.has(link.tag_id)) ready = false; // A new tag on another device may still be loading.
    if (hidden.has(link.tag_id)) checks.add(link.task_id);
  }
  // The joined task snapshot takes precedence over an independently cached link page.
  // A pre-OTA cache or older response remains readable, but cannot authorize a start.
  const unknown = new Set<string>();
  for (const task of tasks ?? []) {
    if (task.kind === 'check') checks.add(task.id);
    else if (task.kind === 'focus') checks.delete(task.id);
    else unknown.add(task.id);
  }
  for (const change of pending) {
    if (!change) continue;
    unknown.delete(change.taskId);
    if (change.kind === 'check') checks.add(change.taskId);
    else checks.delete(change.taskId);
  }
  return { checks, ready: ready && !unknown.size };
}

export function readKinds({ ready, checks }: ReturnType<typeof projectKinds>) {
  if (!ready) return null;
  return (id: string): TaskKind => checks.has(id) ? 'check' : 'focus';
}

/** A second device can win creation. Always use the server's ID, including after a lost reply. */
export async function resolveTag(name: string, api: { createTag: (name: string) => Promise<Tag>; tags: () => Promise<Tag[]> },
  current: () => boolean) {
  try {
    return await api.createTag(name);
  } catch (error) {
    if (!current()) throw new MutationAbortedError();
    if (!(error instanceof ApiFailure && error.status === 409)) throw error;
    const tag = (await api.tags()).find(t => t.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (!tag) throw error;
    return tag;
  }
}

export async function attachCheck(taskId: string, ensure: (name: string) => Promise<Tag>,
  attach: (taskId: string, tagId: string) => Promise<unknown>, current: () => boolean) {
  const tag = await ensure(CHECK_ONLY_TAG);
  if (!current()) throw new MutationAbortedError();
  await attach(taskId, tag.id);
  if (!current()) throw new MutationAbortedError();
  return tag.id;
}
