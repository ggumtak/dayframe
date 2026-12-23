import { canFollowTask, type TaskLink, type TaskLinks } from '../../../../../packages/shared/taskLinks.ts';

export { canFollowTask, taskDescendantIds, type TaskLink, type TaskLinks } from '../../../../../packages/shared/taskLinks.ts';

/** `waiting`: what it follows is still open today. `ready`: that is done, so this one is next. */
export type ChainStatus = 'waiting' | 'ready';

/**
 * The state of every linked task among `ids`. `blocks` says whether the thing a link points at is still open
 * today; the caller knows that from the task index and today's habit logs.
 */
export function chainStatuses(
  ids: readonly string[], links: TaskLinks, blocks: (link: TaskLink) => boolean,
): Map<string, ChainStatus> {
  const result = new Map<string, ChainStatus>();
  for (const id of ids) {
    const link = links[id];
    if (link) result.set(id, blocks(link) ? 'waiting' : 'ready');
  }
  return result;
}

/** The same rows with each task that follows another task of the list moved to sit right after it. */
export function afterParents<T extends { id: string }>(rows: T[], links: TaskLinks): T[] {
  const inList = new Set(rows.map((row) => row.id));
  const children = new Map<string, T[]>();
  let moved = false;
  for (const row of rows) {
    const link = links[row.id];
    if (link?.kind !== 'task' || !inList.has(link.id) || !canFollowTask(row.id, link.id, links)) continue;
    const list = children.get(link.id) ?? [];
    list.push(row);
    children.set(link.id, list);
    moved = true;
  }
  if (!moved) return rows;
  const placed = new Set<string>();
  const result: T[] = [];
  const place = (row: T) => {
    if (placed.has(row.id)) return;
    placed.add(row.id);
    result.push(row);
    for (const child of children.get(row.id) ?? []) place(child);
  };
  for (const row of rows) {
    const link = links[row.id];
    const follows = link?.kind === 'task' && inList.has(link.id) && canFollowTask(row.id, link.id, links);
    if (!follows) place(row);
  }
  return result;
}

/** The tasks that start when `parentId` (a task or a habit) is finished, in the order of `ids`. */
export function followersOf(parentId: string, ids: readonly string[], links: TaskLinks): string[] {
  return ids.filter((id) => links[id]?.id === parentId);
}
