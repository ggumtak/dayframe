import { Temporal } from '@js-temporal/polyfill';

import { dueDate, instantFor } from '../../lib/dayMath.ts';
import type { Priority, Task, TaskInput, TaskTag } from '../../lib/shared.ts';

// Pure helpers for multi-select grouping, checklist export, +1 day postpone, destination matching,
// and tag coverage in BatchBar — free of React Native so node:test can verify every edge case.
//
// Mirrors `subtaskPromotion.ts` in reverse: the server keeps a task's parent immutable (`Task parent is immutable`)
// and enforces `project_id IS NULL AND section_id IS NULL` whenever `parent_task_id IS NOT NULL`, so grouping
// tasks under a parent task clones each selected subtree into children of the target parent and defers deletion
// of the originals until the undo toast closes.

export interface ParentDefaults {
  project_id: string | null;
  section_id: string | null;
  due_at: string | null;
  all_day: boolean;
  priority: Priority;
}

/**
 * Defaults inherited by a newly created parent task when grouping `tasks`:
 * - `project_id`: inherited if all selected root tasks share the same project; otherwise null (미분류).
 * - `section_id`: inherited if all selected root tasks share the same non-null project and section; otherwise null.
 * - `due_at` / `all_day`: earliest due date among dated tasks as an all-day date, or null if none are dated.
 * - `priority`: highest urgency (smallest priority number) among `tasks`, defaulting to 4 (없음).
 */
export function sharedParentDefaults(tasks: readonly Task[]): ParentDefaults {
  if (tasks.length === 0) {
    return { project_id: null, section_id: null, due_at: null, all_day: false, priority: 4 };
  }

  const roots = tasks.filter((task) => !task.parent_task_id);
  const project_id = roots.length > 0 && roots.every((task) => task.project_id === roots[0].project_id)
    ? roots[0].project_id
    : null;
  const section_id = project_id !== null && roots.every((task) => task.section_id === roots[0].section_id)
    ? roots[0].section_id
    : null;

  let earliestDate: Temporal.PlainDate | null = null;
  let earliestZone = tasks[0].timezone;
  let priority: Priority = 4;
  for (const task of tasks) {
    if (task.priority < priority) priority = task.priority;
    const date = dueDate(task);
    if (!date) continue;
    if (!earliestDate || Temporal.PlainDate.compare(date, earliestDate) < 0) {
      earliestDate = date;
      earliestZone = task.timezone;
    }
  }

  return {
    project_id,
    section_id,
    due_at: earliestDate ? instantFor(earliestDate, null, earliestZone) : null,
    all_day: earliestDate !== null,
    priority,
  };
}

/** Fields a task carries over when placed as a child of `parentId` (subtasks never carry list/section). */
export function groupedChildInput(
  task: Task,
  parentId: string,
  position: number,
): Omit<TaskInput, 'id'> {
  return {
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    timezone: task.timezone,
    position,
    parent_task_id: parentId,
    project_id: null,
    section_id: null,
    ...(task.due_at ? { due_at: task.due_at, all_day: task.all_day } : {}),
    ...(task.recurrence_rule ? { recurrence_rule: task.recurrence_rule, recurrence_mode: task.recurrence_mode } : {}),
    ...(task.recurrence_local_time ? { recurrence_local_time: task.recurrence_local_time } : {}),
    ...(task.duration_minutes ? { duration_minutes: task.duration_minutes } : {}),
  };
}

export interface BatchGroupTargets {
  /** Top-most selected tasks whose ancestors are not also selected. */
  roots: Task[];
  /** Selected subtasks already covered because an ancestor is also selected. */
  skippedSubtasks: Task[];
  /** Other open root tasks available as an existing-parent target, same list first. */
  existingParents: Task[];
}

/**
 * Splits `selected` into top-level grouping roots vs. subtasks already covered by a selected ancestor,
 * and returns existing open root tasks that can adopt them (same list first, excluding selected tasks
 * and any task that is already the sole parent of all `roots`).
 */
export function batchGroupTargets(
  selected: readonly Task[],
  allOpenTasks: readonly Task[],
  completedTasks: readonly Task[] = [],
): BatchGroupTargets {
  const uniqueSelected: Task[] = [];
  const selectedIds = new Set<string>();
  for (const task of selected) {
    if (selectedIds.has(task.id)) continue;
    selectedIds.add(task.id);
    uniqueSelected.push(task);
  }

  const byId = new Map<string, Task>();
  // A finished subtask between two selected ones still makes the lower one part of the upper one.
  for (const task of completedTasks) byId.set(task.id, task);
  for (const task of allOpenTasks) byId.set(task.id, task);
  for (const task of uniqueSelected) byId.set(task.id, task);

  const hasSelectedAncestor = (task: Task): boolean => {
    let cursor = task.parent_task_id;
    const visited = new Set<string>([task.id]);
    while (cursor && !visited.has(cursor)) {
      if (selectedIds.has(cursor)) return true;
      visited.add(cursor);
      cursor = byId.get(cursor)?.parent_task_id ?? null;
    }
    return false;
  };

  const roots: Task[] = [];
  const skippedSubtasks: Task[] = [];
  for (const task of uniqueSelected) {
    if (hasSelectedAncestor(task)) skippedSubtasks.push(task);
    else roots.push(task);
  }

  const preferredProjects = new Set<string | null>();
  for (const root of roots) {
    if (!root.parent_task_id) {
      preferredProjects.add(root.project_id);
    } else {
      let ancestor: Task | undefined = byId.get(root.parent_task_id);
      const visited = new Set<string>([root.id]);
      while (ancestor && ancestor.parent_task_id && !visited.has(ancestor.id)) {
        visited.add(ancestor.id);
        ancestor = byId.get(ancestor.parent_task_id);
      }
      if (ancestor) preferredProjects.add(ancestor.project_id);
    }
  }

  const sameList: Task[] = [];
  const otherLists: Task[] = [];
  for (const candidate of allOpenTasks) {
    if (candidate.parent_task_id) continue;
    if (selectedIds.has(candidate.id)) continue;
    if (roots.length > 0 && roots.every((root) => root.parent_task_id === candidate.id)) continue;
    if (preferredProjects.size > 0 && preferredProjects.has(candidate.project_id)) {
      sameList.push(candidate);
    } else {
      otherLists.push(candidate);
    }
  }

  return {
    roots,
    skippedSubtasks,
    existingParents: [...sameList, ...otherLists],
  };
}

/**
 * Formats selected tasks as Markdown checklist lines (`- [ ] title`), including indented notes
 * and any subtasks (from `openChildrenByParent` / `completedChildrenByParent`, or nested within `tasks`).
 */
export function formatTasksAsChecklist(
  tasks: readonly Task[],
  openChildrenByParent?: ReadonlyMap<string, readonly Task[]>,
  completedChildrenByParent?: ReadonlyMap<string, readonly Task[]>,
): string {
  if (tasks.length === 0) return '';

  const selectedIds = new Set(tasks.map((task) => task.id));
  const selectedChildren = new Map<string, Task[]>();
  const topTasks: Task[] = [];
  for (const task of tasks) {
    if (task.parent_task_id && selectedIds.has(task.parent_task_id)) {
      const list = selectedChildren.get(task.parent_task_id);
      if (list) list.push(task);
      else selectedChildren.set(task.parent_task_id, [task]);
    } else {
      topTasks.push(task);
    }
  }

  const lines: string[] = [];
  const rendered = new Set<string>();

  const emit = (task: Task, depth: number) => {
    if (rendered.has(task.id)) return;
    rendered.add(task.id);
    const pad = '  '.repeat(depth);
    lines.push(`${pad}- [${task.completed_at ? 'x' : ' '}] ${task.title}`);
    if (task.notes?.trim()) {
      for (const noteLine of task.notes.trim().split('\n')) {
        lines.push(`${pad}  ${noteLine}`);
      }
    }

    const openSubs = openChildrenByParent?.get(task.id) ?? selectedChildren.get(task.id) ?? [];
    for (const child of openSubs) emit(child, depth + 1);
    const doneSubs = completedChildrenByParent?.get(task.id) ?? [];
    for (const child of doneSubs) emit(child, depth + 1);
  };

  for (const task of topTasks) emit(task, 0);
  // In case malformed cyclic parent links prevented a task from landing in `topTasks`.
  for (const task of tasks) emit(task, 0);

  return lines.join('\n');
}

/** Shifts a dated task's due date by +1 day, or sets an undated task to tomorrow (`today + 1`). */
export function shiftedPlusOneDay(
  task: Pick<Task, 'due_at' | 'timezone'>,
  today: Temporal.PlainDate,
): Temporal.PlainDate {
  const current = dueDate(task);
  return current ? current.add({ days: 1 }) : today.add({ days: 1 });
}

/**
 * The shared `(projectId, sectionId)` destination if every movable task sits in the exact same place;
 * otherwise null (mixed destinations or no movable tasks).
 */
export function sharedDestination(
  movable: readonly Pick<Task, 'project_id' | 'section_id'>[],
): { projectId: string | null; sectionId: string | null } | null {
  if (movable.length === 0) return null;
  const projectId = movable[0].project_id;
  const sectionId = projectId ? movable[0].section_id : null;
  for (let i = 1; i < movable.length; i += 1) {
    const task = movable[i];
    const taskSection = task.project_id ? task.section_id : null;
    if (task.project_id !== projectId || taskSection !== sectionId) return null;
  }
  return { projectId, sectionId };
}

export interface BatchTagCoverage {
  state: 'all' | 'some' | 'none';
  attachedCount: number;
  missingIds: string[];
}

/** Computes how many of `selectedIds` currently carry `tagId`, and which ones are missing it. */
export function batchTagCoverage(
  selectedIds: readonly string[],
  taskTags: readonly Pick<TaskTag, 'task_id' | 'tag_id'>[],
  tagId: string,
): BatchTagCoverage {
  if (selectedIds.length === 0) {
    return { state: 'none', attachedCount: 0, missingIds: [] };
  }
  const hasTag = new Set<string>();
  for (const link of taskTags) {
    if (link.tag_id === tagId) hasTag.add(link.task_id);
  }
  const missingIds: string[] = [];
  let attachedCount = 0;
  for (const id of selectedIds) {
    if (hasTag.has(id)) attachedCount += 1;
    else missingIds.push(id);
  }
  const state = attachedCount === selectedIds.length ? 'all' : attachedCount > 0 ? 'some' : 'none';
  return { state, attachedCount, missingIds };
}
