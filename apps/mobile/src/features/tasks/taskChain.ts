/** What a task waits for before it starts: another task or a habit being finished for the day. */
export interface TaskLink { kind: 'task' | 'habit'; id: string }
export type TaskLinks = Readonly<Record<string, TaskLink | undefined>>;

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

/** False when making `id` follow `parentId` would close a loop of tasks waiting on each other. */
export function canFollowTask(id: string, parentId: string, links: TaskLinks): boolean {
  const seen = new Set([id]);
  let cursor: string | undefined = parentId;
  while (cursor) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const next: TaskLink | undefined = links[cursor];
    cursor = next?.kind === 'task' ? next.id : undefined;
  }
  return true;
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

/** Task ids whose task-to-task chain starts after `rootId`, depth-first without cycles. */
export function taskDescendantIds(rootId: string, links: TaskLinks): string[] {
  const children = new Map<string, string[]>();
  for (const [id, link] of Object.entries(links)) {
    if (link?.kind !== 'task' || link.id === id) continue;
    const list = children.get(link.id) ?? [];
    list.push(id);
    children.set(link.id, list);
  }
  const result: string[] = [];
  const visited = new Set<string>([rootId]);
  const visit = (id: string) => {
    for (const child of children.get(id) ?? []) {
      if (visited.has(child)) continue;
      visited.add(child);
      result.push(child);
      visit(child);
    }
  };
  visit(rootId);
  return result;
}
