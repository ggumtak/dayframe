import type { Temporal } from '@js-temporal/polyfill';

import { isOverdue, rescheduledOccurrence } from '../../data/overdue.ts';
import { withDescendants } from '../../data/taskTree.ts';
import { logicalToday } from '../../lib/dayMath.ts';
import { repeatsOn } from '../../lib/occurrences.ts';
import { nextOccurrence, occurrenceFloor, type Task } from '../../lib/shared.ts';

interface Lists { open: readonly Task[]; completed: readonly Task[] | undefined; now: Temporal.Instant; dayStartHour: number }
type Tasks = ReadonlyMap<string, Task>;

export interface OverdueRow {
  task: Task;
  effect: 'delete' | 'skip' | 'keep';
  family: ReadonlySet<string>;
  above: string[];
  next: string | null;
}

/** Only ids, schedule fields and revisions need to survive a restart. A null target means delete. */
export interface OverdueChange {
  id: string;
  family: Record<string, string>;
  above: string[];
  due: string;
  next: string | null;
}

/** Preserve today's occurrence, even after its time. Other completion intervals count from now. */
export function missedTarget(task: Task, now: Temporal.Instant, dayStartHour: number): string | null {
  if (!task.recurrence_rule || !task.due_at) return null;
  try {
    const today = logicalToday(task.timezone, dayStartHour, now);
    const completion = task.recurrence_mode === 'completion';
    if (completion && repeatsOn([task], today, nextOccurrence).length) return rescheduledOccurrence(task, now.epochMilliseconds, dayStartHour);
    const after = completion ? now : today.toZonedDateTime(task.timezone).toInstant().subtract({ nanoseconds: 1 });
    return nextOccurrence(task.recurrence_rule, task.timezone, task.recurrence_anchor_at ?? task.due_at,
      occurrenceFloor(task, after), task.all_day, task.recurrence_local_time, task.recurrence_mode);
  } catch {
    return null;
  }
}

export const knownById = ({ open, completed }: Pick<Lists, 'open' | 'completed'>) =>
  new Map([...(completed ?? []), ...open].map(task => [task.id, task]));

export const taskVersion = (t: Task) => JSON.stringify([
  t.updated_at, t.kind, t.project_id, t.section_id, t.priority, t.position,
  t.parent_task_id, t.completed_at, t.due_at, t.all_day, t.timezone, t.duration_minutes,
  t.recurrence_rule, t.recurrence_mode, t.recurrence_anchor_at, t.recurrence_local_time, t.occurrence_at,
]);

/** A missing parent could hide either a pending edit or an unticked descendant. */
function ancestors(task: Task, known: Tasks): string[] | null {
  const above: string[] = [];
  for (let id = task.parent_task_id; id; id = known.get(id)!.parent_task_id) {
    if (!known.has(id) || above.includes(id)) return null;
    above.push(id);
  }
  return above;
}

/** A cascading delete needs exactly the same descendants, including completed ones. */
export function unchanged({ id, family, above }: OverdueChange, known: Tasks, source: 'cache' | 'server') {
  // Only the cache includes the parents. A changed path could put us below a different pending edit.
  if (source === 'cache' && above.some((key, i) => known.get(key)?.parent_task_id !== (above[i + 1] ?? null))) return false;
  const ids = withDescendants([...known.values()], id);
  return ids.size === Object.keys(family).length && [...ids].every(key => {
    const task = known.get(key);
    return task && taskVersion(task) === family[key];
  });
}

/** A one-off task takes its whole tree. A series beneath it, even across an unknown parent, must survive. */
export function overdueRows(ids: readonly string[], lists: Lists, known = knownById(lists)): OverdueRow[] {
  const { open, now, dayStartHour } = lists;
  const repeats = open.filter(task => task.recurrence_rule && !task.completed_at).map(task => ancestors(task, known));
  const nested = [...known.values()].filter(task => task.parent_task_id);
  const rows: OverdueRow[] = [];
  const covered = new Set<string>();
  for (const id of new Set(ids)) {
    const task = known.get(id);
    if (!task || task.completed_at || !isOverdue(task, now.epochMilliseconds, dayStartHour)) continue;
    const family = withDescendants(nested, id);
    const above = ancestors(task, known);
    const next = missedTarget(task, now, dayStartHour);
    const effect = !above ? 'keep' : task.recurrence_rule ? (next ? 'skip' : 'keep')
      : repeats.some(path => !path || path.includes(id)) ? 'keep' : 'delete';
    if (effect === 'delete') for (const other of family) if (other !== id) covered.add(other);
    rows.push({ task, effect, family, above: above ?? [], next });
  }
  return rows.filter(row => !covered.has(row.task.id));
}

/** Count and snapshot exactly what the button can take. Never take an unticked task through its parent. */
export function overduePlan(listed: readonly string[], ticked: ReadonlySet<string>, lists: Lists) {
  const known = knownById(lists);
  const rows = overdueRows(listed, lists, known);
  const kept = listed.filter(id => !ticked.has(id) && known.has(id)).map(id => ancestors(known.get(id)!, known));
  const remove: OverdueChange[] = [], skip: OverdueChange[] = [];
  let left = 0;
  for (const { task, effect, family, above, next } of rows) {
    if (!ticked.has(task.id)) continue;
    if (effect === 'keep' || (effect === 'delete' && kept.some(path => !path || path.includes(task.id)))) {
      left++;
      continue;
    }
    const versions = Object.fromEntries([...family].map(id => [id, taskVersion(known.get(id)!)]));
    (next ? skip : remove).push({ id: task.id, family: versions, above, due: task.due_at!, next });
  }
  return { rows, remove, skip, left };
}

/**
 * The `listed` ids of an open sheet without the ticked ones that left its `rows` (moved or finished elsewhere): should one
 * be overdue again, as after midnight, it must not go unseen. An unticked one stays, still never taken along.
 */
export function stillListed(listed: readonly string[], ticked: ReadonlySet<string>, rows: readonly OverdueRow[]): readonly string[] {
  const shown = new Set(rows.map((row) => row.task.id));
  const left = listed.filter((id) => shown.has(id) || !ticked.has(id));
  return left.length === listed.length ? listed : left;
}

/** How soon after the finger lifts its press arrives, at the latest. */
const RELEASE_MS = 500;

/**
 * The handlers of a button that acts on what it showed when the finger went down, not on what came under it: `run` as it
 * was then. Sliding off and back presses in again, but is still the same touch. A screen reader's tap has no such moment
 * and runs the latest.
 */
export function heldPress() {
  let held: { run: () => void } | null = null;
  let touching = false;
  const release = () => {
    const mine = held;
    setTimeout(() => { if (held === mine && !touching) held = null; }, RELEASE_MS);
  };
  const lift = () => {
    touching = false;
    release();
  };
  return (run: () => void) => ({
    onTouchStart: (event: { nativeEvent: { touches: ArrayLike<unknown> } }) => {
      // A second finger is not a new touch.
      if (touching && event.nativeEvent.touches.length > 1) return;
      touching = true;
      held = { run };
    },
    onTouchEnd: lift,
    onTouchCancel: lift,
    onPressIn: () => { if (!touching) held = { run }; },
    onPressOut: () => { if (!touching) release(); },
    onPress: () => {
      const now = held?.run ?? run;
      held = null;
      now();
    },
  });
}
