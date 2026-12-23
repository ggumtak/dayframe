import type { QueryClient } from '@tanstack/react-query';

import { canonicalTagName, CHECK_ONLY_TAG, isHiddenTag, type TaskKind } from '../../../../../packages/shared/taskKind.ts';
import { keys } from '../../data/keys.ts';
import { ApiFailure, MutationAbortedError } from '../../lib/apiErrors.ts';
import type { Tag, Task, TaskTag } from '../../lib/shared.ts';

export * from '../../../../../packages/shared/taskKind.ts';
export type KindChange = { taskId: string; kind: TaskKind };

export function pendingKind(action: unknown, variables: unknown): (KindChange & { initial?: boolean }) | undefined {
  const v = variables as { id?: string; created?: boolean; taskKind?: TaskKind; tagNames?: string[] } & Partial<KindChange> | undefined;
  if (action === 'tags' && v?.taskId && v.kind) return { taskId: v.taskId, kind: v.kind };
  if (action === 'create' && v?.id && !v.created) {
    const kind = v.taskKind ?? (v.tagNames?.some(isHiddenTag) ? 'check' : undefined);
    if (kind) return { taskId: v.id, kind, initial: true };
  }
}

export function projectKinds(tags: readonly Tag[] | undefined, links: readonly TaskTag[] | undefined,
  pending: readonly ReturnType<typeof pendingKind>[], tasks?: readonly { id: string; kind?: TaskKind; user_id?: string }[],
  /** The last refresh failed: good enough to start a focus session, not to copy a kind. */
  stale = false) {
  const hidden = new Set(tags?.filter(tag => isHiddenTag(tag.name)).map(tag => tag.id));
  const checks = new Set<string>();
  const focusable = new Set<string>();
  const kinds = new Map<string, TaskKind>();
  const ids = new Set<string>();
  const known = new Set(tags?.map(t => t.id));
  const unclassifiedLinks = new Set<string>();
  const ready = !!tags && !!links && !stale;
  for (const link of links ?? []) {
    if (!known.has(link.tag_id)) unclassifiedLinks.add(link.task_id);
    if (!tasks && hidden.has(link.tag_id)) checks.add(link.task_id);
  }
  // Unclassified duplicates never erase a joined answer. The most recent joined row wins.
  for (const task of tasks ?? []) {
    ids.add(task.id);
    if (task.kind === 'check' || task.kind === 'focus') kinds.set(task.id, task.kind);
  }
  for (const change of pending) {
    if (!change || (tasks && !ids.has(change.taskId))) continue;
    if (change.initial && kinds.has(change.taskId)) continue;
    kinds.set(change.taskId, change.kind);
  }
  for (const [id, kind] of kinds) {
    if (kind === 'check') checks.add(id);
    else {
      checks.delete(id);
      focusable.add(id);
    }
  }
  // Rows saved by 3.6.0, or answered by a server that does not send the kind yet: the marker link decides, so they can be
  // started offline. `kinds` stays without them. A draft still waiting for its list's default has no answer.
  if (tags && links && tasks?.some(task => !kinds.has(task.id))) {
    const marked = new Set(links.filter(link => hidden.has(link.tag_id)).map(link => link.task_id));
    for (const { id, user_id } of tasks) {
      if (kinds.has(id) || unclassifiedLinks.has(id) || user_id === '') continue;
      (marked.has(id) ? checks : focusable).add(id);
    }
  }
  return { checks, focusable, kinds, ready, unclassifiedLinks };
}

export function readKinds({ ready, kinds, unclassifiedLinks }: ReturnType<typeof projectKinds>, ids: Iterable<string>) {
  if (!ready) return null;
  for (const id of ids) if (!kinds.has(id) || unclassifiedLinks.has(id)) return null;
  return (id: string): TaskKind => kinds.get(id)!;
}

export function sourceIds(roots: readonly Pick<Task, 'id'>[], children?: (id: string) => readonly Task[]) {
  const ids = new Set(roots.map(row => row.id));
  if (children) for (const id of ids) for (const child of children(id)) ids.add(child.id);
  return ids;
}

// Parent-specific and full completed reads can overlap. Apply newer joined answers last.
export function completedRows(client: QueryClient) {
  return client.getQueryCache().findAll({ queryKey: keys.completedTasks })
    .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)
    .flatMap(q => (q.state.data as Task[] | undefined) ?? []);
}

export const tagKey = (name: string) => canonicalTagName(name).trim().toLowerCase();

export function reopenedTask(task: Task, completed: readonly Task[]) {
  let kind = task.kind;
  for (const row of completed) if (row.id === task.id && row.kind) kind = row.kind;
  return { ...task, completed_at: null, kind };
}

/** A second device can win creation. Always use the server's ID, including after a lost reply. */
export async function resolveTag(name: string, api: { createTag: (name: string) => Promise<Tag>; tags: () => Promise<Tag[]> },
  current: () => boolean) {
  try {
    return await api.createTag(canonicalTagName(name));
  } catch (error) {
    if (!current()) throw new MutationAbortedError();
    if (!(error instanceof ApiFailure && error.status === 409)) throw error;
    const tag = (await api.tags()).find(t => tagKey(t.name) === tagKey(name));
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
