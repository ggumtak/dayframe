// The ids of deletes still waiting behind an undo toast, kept free of React Native so node:test can check them.

import type { OverdueChange } from './overdueDelete.ts';
import type { TaskLink } from './taskChain.ts';

export type PendingDelete = string | OverdueChange;
const idOf = (item: PendingDelete) => typeof item === 'string' ? item : item.id;

/** `pending` with `ids` added once each, in order. */
export function withPending(pending: readonly PendingDelete[], ids: readonly string[]): PendingDelete[] {
  const next = [...pending];
  for (const id of ids) if (!next.includes(id)) next.push(id);
  return next;
}

/** `pending` without `ids`. */
export function withoutPending(pending: readonly PendingDelete[], ids: readonly string[]): PendingDelete[] {
  const gone = new Set(ids);
  return pending.filter(item => typeof item !== 'string' || !gone.has(item));
}

/** Old entries are ids. An overdue entry always needs its selection, even after a restart. */
export function readPending(raw: string): PendingDelete[] {
  const value: unknown = JSON.parse(raw);
  return Array.isArray(value) ? value.filter(item => typeof item === 'string' || (typeof item?.id === 'string'
    && typeof item.family?.[item.id] === 'string' && Array.isArray(item.above) && typeof item.due === 'string'
    && (item.next === null || typeof item.next === 'string'))) : [];
}

export function parsePending(raw: string): string[] {
  return readPending(raw).map(idOf);
}

/**
 * The start-after links once copies took the place of tasks. A task that is gone has none, and what followed it follows
 * its copy. One that stayed, since a copy was refused, keeps its own, and what was moved to its copy follows it again.
 */
export function linksAfterCopy(
  links: Record<string, TaskLink>, gone: readonly string[], stayed: ReadonlySet<string>, copies: ReadonlyMap<string, string>,
): Record<string, TaskLink> {
  const deleted = new Set(gone), goesTo = new Map<string, string>();
  for (const [original, copy] of copies) {
    if (stayed.has(original)) goesTo.set(copy, original);
    else if (deleted.has(original)) goesTo.set(original, copy);
  }
  let changed = false;
  const next: Record<string, TaskLink> = {};
  for (const [owner, link] of Object.entries(links)) {
    const target = link.kind === 'task' ? goesTo.get(link.id) : undefined;
    if (deleted.has(owner) || target) changed = true;
    if (!deleted.has(owner)) next[owner] = target ? { kind: 'task', id: target } : link;
  }
  return changed ? next : links;
}
