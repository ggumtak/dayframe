// Start conditions of tasks ("명상하기 완료 후"). The app and the MCP server share these rules.

/** What a task waits for before it starts: another task or a habit being finished for the day. */
export interface TaskLink { kind: 'task' | 'habit'; id: string }
export type TaskLinks = Readonly<Record<string, TaskLink | undefined>>;

/** The stored start conditions. A link in a shape this version does not know is left out. */
export function parseTaskLinks(value: unknown): Record<string, TaskLink> {
  const links: Record<string, TaskLink> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return links;
  for (const [id, link] of Object.entries(value as Record<string, Partial<TaskLink> | null>)) {
    if (link && (link.kind === 'task' || link.kind === 'habit') && typeof link.id === 'string') links[id] = { kind: link.kind, id: link.id };
  }
  return links;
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

/**
 * Repositions `movingKey` (and any `subtreeKeys` that follow it) inside a saved 직접 정렬 `order`.
 * - When `afterKey` is provided and present in `order`, pulls `[movingKey, ...subtreeKeys]` out of their old slot
 *   and places them immediately after `afterKey`.
 * - When `afterKey` is `null` (or absent from `order`), removes `[movingKey, ...subtreeKeys]` from stale slots so
 *   automatic ordering can place them cleanly instead of trapping them behind an old routine.
 */
export function repositionInTodayOrder(
  order: readonly string[],
  movingKey: string,
  afterKey: string | null,
  subtreeKeys: readonly string[] = [],
): string[] {
  if (!order.length) return [];
  const block: string[] = [];
  const blockSet = new Set<string>();
  for (const key of [movingKey, ...subtreeKeys]) {
    if (!key || key === afterKey || blockSet.has(key)) continue;
    blockSet.add(key);
    block.push(key);
  }
  if (!block.length) return [...order];
  const remaining = order.filter((key) => !blockSet.has(key));
  if (afterKey) {
    const afterIndex = remaining.indexOf(afterKey);
    if (afterIndex !== -1) {
      return [...remaining.slice(0, afterIndex + 1), ...block, ...remaining.slice(afterIndex + 1)];
    }
  }
  return remaining;
}
