import type { Task, TaskPatch } from '../../lib/shared.ts';

// Selection and undo bookkeeping for multi-select (BatchBar), free of React Native so node:test can check it.

/** Fields a batch action may change and its undo restores as they were. */
export type UndoableField = 'priority' | 'project_id' | 'section_id' | 'duration_minutes';

export interface FieldSnapshot { id: string; patch: TaskPatch }

/**
 * What each task had in `fields` before a batch change, as the patch that puts it back. Tasks that `include` rejects
 * (a subtask cannot change list) are left out, so undo never touches a task the action skipped.
 */
export function snapshotFields(
  tasks: readonly Task[], fields: readonly UndoableField[], include: (task: Task) => boolean = () => true,
): FieldSnapshot[] {
  return tasks.filter(include).map((task) => {
    const patch: Record<string, unknown> = {};
    for (const field of fields) patch[field] = task[field];
    return { id: task.id, patch: patch as TaskPatch };
  });
}

/** Whether the change would alter anything at all for these tasks (no toast or undo for a no-op). */
export function changesAny(snapshot: readonly FieldSnapshot[], next: TaskPatch): boolean {
  return snapshot.some((entry) => Object.entries(next).some(([key, value]) => (entry.patch as Record<string, unknown>)[key] !== value));
}

/** The set after tapping `id` in selection mode. */
export function toggleSelected(prev: ReadonlySet<string> | null, id: string): Set<string> {
  const next = new Set(prev ?? []);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** How long after a long press started selection a tap on that same task is taken as the release, not a toggle (ms). */
export const START_TAP_GUARD_MS = 300;

/** Whether a toggle of `id` at `now` is just the release of the long press that selected it at `startedAt`. */
export function isStartRelease(started: { id: string; at: number } | null, id: string, now: number): boolean {
  return !!started && started.id === id && now - started.at < START_TAP_GUARD_MS;
}

/** "모두 선택" / "모두 해제": everything in view, or nothing when everything in view is already selected. */
export function toggleSelectAll(prev: ReadonlySet<string> | null, ids: readonly string[]): Set<string> {
  const all = ids.length > 0 && ids.every((id) => prev?.has(id));
  return all ? new Set() : new Set(ids);
}

/** What stays selected when the list shows `rows`: only what is itself a row there. The same set when nothing left. */
export function keepSelected(prev: Set<string> | null, rows: readonly string[]): Set<string> | null {
  if (!prev?.size) return prev;
  const shown = new Set(rows);
  const kept = [...prev].filter((id) => shown.has(id));
  return kept.length === prev.size ? prev : new Set(kept);
}

/** The same, and no selection mode when that was all of it. */
export function keepShown(prev: Set<string> | null, rows: readonly string[]): Set<string> | null {
  const kept = keepSelected(prev, rows);
  return prev?.size && !kept?.size ? null : kept;
}

/** The selected tasks that still exist, in the order of `ids`; ids of tasks that are gone (done, deleted) drop out. */
export function resolveSelected<T>(ids: ReadonlySet<string>, byId: ReadonlyMap<string, T>): T[] {
  const out: T[] = [];
  for (const id of ids) {
    const task = byId.get(id);
    if (task) out.push(task);
  }
  return out;
}

/**
 * The tasks a batch delete removes: each selected root plus everything under it. `rootIds` are the ones to delete on
 * the server (the server cascades), `hiddenIds` the ones to hide while the undo toast is up.
 */
export function deletePlan(
  selected: readonly Pick<Task, 'id' | 'parent_task_id'>[], descendantsOf: (id: string) => Iterable<string>,
): { rootIds: string[]; hiddenIds: string[] } {
  // A selected task nested (at any depth) under another selected one goes with it.
  const under = new Map<string, string[]>();
  const covered = new Set<string>();
  for (const task of selected) {
    const family = [...descendantsOf(task.id)];
    under.set(task.id, family);
    for (const id of family) if (id !== task.id) covered.add(id);
  }
  const rootIds = selected.filter((task) => !covered.has(task.id)).map((task) => task.id);
  const hidden = new Set<string>(rootIds);
  for (const id of rootIds) for (const descendant of under.get(id) ?? []) hidden.add(descendant);
  return { rootIds, hiddenIds: [...hidden] };
}
