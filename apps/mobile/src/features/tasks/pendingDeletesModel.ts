// The ids of deletes still waiting behind an undo toast, kept free of React Native so node:test can check them.

import type { Task } from '../../lib/shared.ts';
import { cleanReminder, type TaskReminder } from '../reminders/lead.ts';
import type { TaskLink } from './taskChain.ts';

/** `pending` with `ids` added once each, in order. */
export function withPending(pending: readonly string[], ids: readonly string[]): string[] {
  const next = [...pending];
  for (const id of ids) if (!next.includes(id)) next.push(id);
  return next;
}

/** `pending` without `ids`. */
export function withoutPending(pending: readonly string[], ids: readonly string[]): string[] {
  const gone = new Set(ids);
  return pending.filter((id) => !gone.has(id));
}

/** Reads a stored list, keeping strings only. */
export function parsePending(raw: string): string[] {
  const value: unknown = JSON.parse(raw);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

/** By copy: the original that rings in its place, and the copy's own alert setting for when that ends. */
export type QuietCopies = Record<string, { original: string; reminder: TaskReminder | null }>;

export function parseQuiet(raw: string): QuietCopies {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([copy, row]) => (typeof row?.original === 'string'
    ? [[copy, { original: row.original, reminder: cleanReminder(row.reminder) ?? null }]] : [])));
}

/**
 * Which quiet copies ring again, now that the server gave `open`: those whose original is finished, deleted, without a
 * date or silent. One whose alert was set by hand since is left as it is.
 */
export function copiesToWake(
  quiet: QuietCopies, open: readonly Pick<Task, 'id' | 'due_at'>[], alerts: Readonly<Record<string, TaskReminder>>,
) {
  const due = new Map(open.map((task) => [task.id, task.due_at]));
  const wake: [copy: string, reminder: TaskReminder | null][] = [], left: QuietCopies = {};
  for (const [copy, row] of Object.entries(quiet)) {
    if (alerts[copy] !== 'off') continue;
    if (due.get(row.original) && alerts[row.original] !== 'off') left[copy] = row;
    else wake.push([copy, row.reminder]);
  }
  return { wake, left };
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
