import { mutationTargetsTask, type PendingMutationLike } from '../../data/optimistic.ts';
import type { CreateTaskVars, SetTaskTagsVars } from '../../data/tasks.ts';
import { recurrence, type Task } from '../../lib/shared.ts';
import { sourceIds } from './taskKind.ts';

interface Lists {
  open: readonly Task[];
  completed?: readonly Task[];
  pending?: readonly PendingMutationLike[];
  hidden?: (id: string) => boolean;
}

export interface OverdueRow {
  task: Task;
  effect: 'delete' | 'skip' | 'keep';
  family: ReadonlySet<string>;
}

export type OverduePlan = ReturnType<typeof overduePlan>;
export type Selection = { listed: ReadonlySet<string>; ticked: ReadonlySet<string> };

function saving(write: PendingMutationLike, id: string) {
  if (mutationTargetsTask(write, id)) return true;
  // A new child may not be in the list yet. Copies and tag edits also refer to tasks by other keys.
  if (write.mutationKey?.[1] !== 'task') return false;
  const v = write.variables as Partial<CreateTaskVars & SetTaskTagsVars> | undefined;
  return v?.taskId === id || v?.copyOf === id || v?.notesOf === id || v?.input?.parent_task_id === id;
}

function tree({ open, completed = [], hidden }: Lists) {
  const known = new Map([...completed, ...open].map(t => [t.id, t]));
  const children = new Map<string, Task[]>();
  for (const task of known.values()) {
    const parent = task.parent_task_id;
    if (!parent) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(task);
  }
  // A hidden parent can leave completed descendants in the list.
  const missing = [...children.keys()].some(id => !known.has(id) && !hidden?.(id));
  const familyOf = (task: Task) => sourceIds([task], id => children.get(id) ?? []);
  return { known, missing, familyOf };
}

/** Only the screen decides what is overdue. A checked parent covers its descendants without losing their ticks. */
export function overduePlan(overdue: readonly Task[], lists: Lists, selection?: Selection, checks?: ReadonlySet<string>) {
  const { known, missing, familyOf } = tree(lists);
  const busy = (id: string) => lists.pending?.some(write => saving(write, id));
  const candidates: OverdueRow[] = [];
  const covered = new Set<string>();
  const checked = new Set<string>();
  for (const task of overdue) {
    const { id, recurrence_rule: rule } = task;
    if (selection && !selection.listed.has(id)) continue;
    const family = familyOf(task);
    let blocked = !rule && missing;
    const seen = new Set<string>();
    for (let up = task.parent_task_id; up && !blocked; up = known.get(up)?.parent_task_id ?? null) {
      blocked = !known.has(up) || seen.has(up) || !!busy(up);
      seen.add(up);
    }
    for (const key of family) {
      const unticked = selection?.listed.has(key) && !selection.ticked.has(key);
      if (busy(key) || (key !== id && (known.get(key)?.recurrence_rule || unticked))) blocked = true;
    }
    if (rule && !blocked) {
      try { recurrence(rule); } catch { blocked = true; }
    }
    const effect = blocked ? 'keep' : rule ? 'skip' : 'delete';
    if (!blocked && (!selection || selection.ticked.has(id))) {
      checked.add(id);
      for (const key of family) if (key !== id) covered.add(key);
    }
    candidates.push({ task, family, effect });
  }
  const visible = candidates.filter(row => !covered.has(row.task.id));
  // Today shows check-only tasks separately unless the whole overdue list is check-only.
  const focus = checks && visible.filter(row => !checks.has(row.task.id));
  const rows = focus?.length ? focus : visible;
  return { tasks: visible.map(row => row.task), rows, checked, chosen: rows.filter(row => checked.has(row.task.id)),
    left: rows.filter(row => row.effect === 'keep').length };
}

/** A release can only remove rows from the displayed plan. Edits that leave the action unchanged are fine. */
export function onRelease(plan: OverduePlan, lists: Lists) {
  const { known, familyOf } = tree(lists);
  const remove: Task[] = [], skip: Task[] = [];
  for (const { task, effect, family } of plan.chosen) {
    const current = known.get(task.id);
    if (!current || current.completed_at || !!current.recurrence_rule !== (effect === 'skip')) continue;
    if ([...familyOf(task)].some(id => !family.has(id) || (id !== task.id && known.get(id)?.recurrence_rule))) continue;
    (effect === 'skip' ? skip : remove).push(current);
  }
  return { remove, skip };
}
