import { hashKey } from '@tanstack/react-query';

import { mutationTargetsTask, type PendingMutationLike } from '../../data/optimistic.ts';
import { isOverdue } from '../../data/overdue.ts';
import type { CreateTaskVars, SetTaskTagsVars } from '../../data/tasks.ts';
import { withDescendants } from '../../data/taskTree.ts';
import { recurrence, type Tag, type Task, type TaskTag } from '../../lib/shared.ts';

interface Lists {
  open: readonly Task[];
  completed?: readonly Task[];
  now: number;
  dayStartHour: number;
  pending?: readonly PendingMutationLike[];
  hidden?: ReadonlySet<string>;
  tags?: readonly Tag[];
  taskTags?: readonly TaskTag[];
  details?: readonly Readonly<Record<string, unknown>>[];
}

export interface OverdueRow {
  task: Task;
  effect: 'delete' | 'skip' | 'keep';
  family: ReadonlySet<string>;
  version: string;
}

function saving(write: PendingMutationLike, id: string) {
  if (write.status !== 'pending') return false;
  if (mutationTargetsTask(write, id)) return true;
  // A new child may not be in the list yet. Copying and tag edits also refer to tasks by other keys.
  if (write.mutationKey?.[1] !== 'task') return false;
  const v = write.variables as Partial<CreateTaskVars & SetTaskTagsVars> | undefined;
  return v?.taskId === id || v?.copyOf === id || v?.notesOf === id || v?.input?.parent_task_id === id;
}

function ancestors(task: Task, known: ReadonlyMap<string, Task>) {
  const path: string[] = [];
  for (let id = task.parent_task_id; id; id = known.get(id)!.parent_task_id) {
    if (!known.has(id) || path.includes(id)) return null;
    path.push(id);
  }
  return path;
}

/** The sheet can disable an unsupported rule. Only batch skip computes a date. */
function canSkip(rule: string) {
  try { recurrence(rule); return true; } catch { return false; }
}

/** A choice in the current cache, including finished descendants. Nothing here is written to disk. */
export function overduePlan(listed: readonly string[], ticked: ReadonlySet<string>, cache: Lists, before?: ReadonlySet<string>) {
  const { open, completed, now, dayStartHour, pending, hidden } = cache;
  const known = new Map([...(completed ?? []), ...open].map(t => [t.id, t]));
  const nested = [...known.values()].filter(t => t.parent_task_id);
  // An unplaced subtree could be below any one-off. If a known parent just vanished, only its old tree changed.
  const missingParent = nested.some(t => !known.has(t.parent_task_id!) && !before?.has(t.parent_task_id!));
  const ids = new Set(listed);
  const unticked = (id: string) => ids.has(id) && !ticked.has(id);
  const busy = (id: string) => hidden?.has(id) || pending?.some(write => saving(write, id));
  const names = new Map(cache.tags?.map(t => [t.id, t.name]));
  const tags = new Map<string, Record<string, string | null>>();
  for (const { task_id, tag_id } of cache.taskTags ?? []) {
    if (!tags.has(task_id)) tags.set(task_id, {});
    tags.get(task_id)![tag_id] = names.get(tag_id) ?? null;
  }

  const rows: OverdueRow[] = [];
  const covered = new Set<string>();
  for (const id of ids) {
    const task = known.get(id);
    if (!task || task.completed_at || !isOverdue(task, now, dayStartHour)) continue;
    const family = withDescendants(nested, id);
    const above = ancestors(task, known);
    const below = [...family].filter(key => key !== id);
    const blocked = (!task.recurrence_rule && missingParent) || !above || above.some(busy) || busy(id) ||
      below.some(key => busy(key) || unticked(key) || known.get(key)!.recurrence_rule);
    let effect: OverdueRow['effect'] = 'keep';
    if (!blocked) {
      if (!task.recurrence_rule) effect = 'delete';
      else if (canSkip(task.recurrence_rule)) effect = 'skip';
    }
    if (effect === 'delete' && ticked.has(id)) for (const key of below) covered.add(key);
    // Compare the full task, its tags and separately stored details, even when updated_at didn't change.
    const version = hashKey([above, [...family].sort().map(key =>
      [known.get(key), tags.get(key), cache.details?.map(byId => byId[key])])]);
    rows.push({ task, effect, family, version });
  }
  const visible = rows.filter(row => !covered.has(row.task.id));
  const selected = visible.filter(row => ticked.has(row.task.id));
  const chosen = selected.filter(row => row.effect !== 'keep');
  return { rows: visible, chosen, left: selected.length - chosen.length };
}

/** Release and toast dismissal can only narrow the selection made on press-down. */
export function unchanged(rows: readonly OverdueRow[], cache: Lists) {
  const before = new Map(rows.map(row => [row.task.id, row.version]));
  const ids = [...before.keys()];
  const known = new Set(rows.flatMap(row => [...row.family]));
  return overduePlan(ids, new Set(ids), cache, known).chosen.filter(row => row.version === before.get(row.task.id));
}

/** A ticked row that moved away must not come back unseen at midnight. Keep unticked ids to protect them. */
export function stillListed(listed: readonly string[], ticked: ReadonlySet<string>, rows: readonly OverdueRow[]): readonly string[] {
  const shown = new Set(rows.map(row => row.task.id));
  const left = listed.filter(id => shown.has(id) || !ticked.has(id));
  return left.length === listed.length ? listed : left;
}
