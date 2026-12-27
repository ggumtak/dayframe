import { mutationTargetsTask, type PendingMutationLike } from '../../data/optimistic.ts';
import type { CreateTaskVars, SetTaskTagsVars } from '../../data/tasks.ts';
import { recurrence, type Task } from '../../lib/shared.ts';
import { sourceIds } from './taskKind.ts';

interface Lists {
  open?: readonly Task[];
  completed?: readonly Task[];
  pending?: readonly PendingMutationLike[];
  hidden?: (id: string) => boolean;
}

/** An overdue to-do as the screen showed it. It is never worked out anew, only checked against the lists of now. */
export interface OverdueRow {
  task: Task;
  effect: 'delete' | 'skip';
  /** What it takes along, each as it was. A skip takes nothing. */
  family: ReadonlyMap<string, string>;
  above: ReadonlySet<string>;
  /** The screen shows it under its parent: the picker only once that parent is unticked. */
  nested: boolean;
}

/** True: ticked. False: its data changed, so it is no longer ticked but was not unticked by the owner either. */
export type Ticks = ReadonlyMap<string, boolean>;

function saving(write: PendingMutationLike, id: string) {
  if (mutationTargetsTask(write, id)) return true;
  // A new child may not be in the list yet. Copies and tag edits also refer to tasks by other keys.
  if (write.mutationKey?.[1] !== 'task') return false;
  const v = write.variables as Partial<CreateTaskVars & SetTaskTagsVars> | undefined;
  return v?.taskId === id || v?.copyOf === id || v?.notesOf === id || v?.input?.parent_task_id === id;
}

function tree({ open = [], completed = [], hidden }: Lists) {
  const known = new Map([...completed, ...open].map(t => [t.id, t]));
  const children = new Map<string, Task[]>();
  for (const task of known.values()) {
    const parent = task.parent_task_id;
    if (!parent) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(task);
  }
  const above = (task: Task) => {
    const ids = new Set<string>();
    for (let up = task.parent_task_id; up && !ids.has(up); up = known.get(up)?.parent_task_id ?? null) ids.add(up);
    return ids;
  };
  return {
    known, above,
    // A hidden parent can leave completed descendants in the list.
    missing: [...children.keys()].some(id => !known.has(id) && !hidden?.(id)),
    family: (task: Task) => (task.recurrence_rule ? [task]
      : [...sourceIds([task], id => children.get(id) ?? [])].map(id => known.get(id) ?? task)),
  };
}

const state = (task: Task) => [task.due_at && Date.parse(task.due_at), !!task.completed_at,
  task.recurrence_rule, task.recurrence_rule && task.recurrence_mode].join();

/** The rows of the section and, for the picker, the overdue ones it shows under them, each after its parent. */
export function overdueRows(shown: readonly Task[], lists: Lists, overdue?: (task: Task) => boolean): OverdueRow[] {
  const { above, family } = tree(lists);
  const row = (task: Task, nested: boolean): OverdueRow => ({
    task, nested, effect: task.recurrence_rule ? 'skip' : 'delete', above: above(task),
    family: new Map(family(task).map(t => [t.id, state(t)])),
  });
  const placed = new Set(shown.map(t => t.id));
  const rest = overdue ? (lists.open ?? []).filter(t => t.parent_task_id && !placed.has(t.id) && overdue(t)).map(t => row(t, true))
    .sort((a, b) => a.above.size - b.above.size) : [];
  return shown.flatMap(task => {
    const under = rest.filter(r => r.above.has(task.id) && !placed.has(r.task.id));
    for (const r of under) placed.add(r.task.id);
    return [row(task, false), ...under];
  });
}

/**
 * How many tasks a row still takes, itself included, or 0 when it can no longer do what it showed: one of them was
 * moved, finished, added, repeats differently or is being saved.
 */
export function rowCheck(lists: Lists) {
  const { known, missing, above, family } = tree(lists);
  const busy = (id: string) => !!lists.pending?.some(write => saving(write, id));
  return (row: OverdueRow): number => {
    const { id } = row.task;
    const task = known.get(id);
    if (!task || (row.effect === 'delete' && missing) || [...above(task)].some(busy)) return 0;
    const taken = family(task);
    if (!taken.every(t => row.family.get(t.id) === state(t) && !busy(t.id) && (t.id === id || !t.recurrence_rule))) return 0;
    if (task.recurrence_rule) {
      try { recurrence(task.recurrence_rule); } catch { return 0; }
    }
    return taken.length;
  };
}

export const visibleRows = (rows: readonly OverdueRow[], ticks: Ticks) =>
  rows.filter(row => !row.nested || ![...row.above].some(id => ticks.has(id)));

/** Everything that can go. What a ticked parent hides is not ticked by itself. */
export function tickAll(rows: readonly OverdueRow[], can: (row: OverdueRow) => boolean): Ticks {
  const next = new Map<string, boolean>();
  for (const row of rows) if (can(row) && !(row.nested && [...row.above].some(id => next.has(id)))) next.set(row.task.id, true);
  return next;
}

/** The owner's tap. A delete takes its descendants along, so their ticks follow it, and unticking one of them frees it. */
export function toggleRow(rows: readonly OverdueRow[], ticks: Ticks, row: OverdueRow): Ticks {
  const next = new Map(ticks), { id } = row.task, on = !ticks.get(id);
  if (on) next.set(id, true);
  else next.delete(id);
  for (const other of rows) {
    if (other.above.has(id)) {
      if (other.nested) next.delete(other.task.id);
      else if (row.effect === 'delete') {
        if (on) next.set(other.task.id, true);
        else next.delete(other.task.id);
      }
    } else if (!on && other.effect === 'delete' && row.above.has(other.task.id)) next.delete(other.task.id);
  }
  return next;
}
