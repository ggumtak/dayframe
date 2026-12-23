import { Temporal } from '@js-temporal/polyfill';

import { periodProgress, periodStart } from '../features/habits/goal.ts';
import { logicalDayStart } from '../lib/dayMath.ts';
import type {
  Habit, HabitLog, HabitLogStatus, HabitStats, RecurrenceMode, Task, TaskPatch, TaskTag,
} from '../lib/shared.ts';
import { writes } from './keys.ts';

// Pure optimistic cache reducers and guards for tasks and habits, kept free of React Native and backend runtime
// imports so `apps/mobile` node:test runs with only `apps/mobile/node_modules`.

export interface OptimisticScheduleEngine {
  movedOccurrenceSlot: (task: Task, dueAt: string) => string | null;
  occurrenceFloor: (task: Task, at: Temporal.Instant) => Temporal.Instant;
  nextOccurrence: (
    rule: string,
    timezone: string,
    anchorAt: string,
    after: Temporal.Instant,
    allDay: boolean,
    localTime: string | null,
    mode?: RecurrenceMode,
  ) => string;
}

/** Mirrors the server's task-update trigger, keeping `recurrence_anchor_at` and `occurrence_at` accurate offline. */
export function applyOptimisticTaskPatch(
  task: Task,
  patch: TaskPatch,
  movedOccurrenceSlot?: (task: Task, dueAt: string) => string | null,
): Task {
  if (patch.preserve_recurrence) {
    return {
      ...task,
      due_at: patch.due_at,
      occurrence_at: movedOccurrenceSlot ? movedOccurrenceSlot(task, patch.due_at) : (task.occurrence_at ?? task.due_at),
    };
  }
  const next: Task = { ...task, ...patch };
  const reanchors = 'due_at' in patch || 'recurrence_rule' in patch || 'timezone' in patch;
  if (reanchors) {
    next.recurrence_anchor_at = next.recurrence_rule ? next.due_at : null;
    next.occurrence_at = null;
  }
  if (!next.recurrence_rule) {
    next.recurrence_mode = 'schedule';
    next.recurrence_anchor_at = null;
    next.recurrence_local_time = null;
    next.occurrence_at = null;
  } else if (next.all_day) {
    next.recurrence_local_time = null;
  }
  return next;
}

/**
 * Where a repeating task moves when its current occurrence is completed; mirrors the server's completion rule.
 * Uses `completedAt` (when supplied) for completion-mode repeats so offline or backdated completions match the server.
 */
export function nextDueAfterCompleteWith(
  task: Task,
  engine: Pick<OptimisticScheduleEngine, 'occurrenceFloor' | 'nextOccurrence'>,
  completedAt?: string,
): string | null {
  if (!task.recurrence_rule || !task.recurrence_anchor_at) return null;
  try {
    const mode = task.recurrence_mode ?? 'schedule';
    let at: Temporal.Instant;
    try {
      at = completedAt ? Temporal.Instant.from(completedAt) : Temporal.Now.instant();
    } catch {
      at = Temporal.Now.instant();
    }
    const floor = mode === 'completion' ? at : engine.occurrenceFloor(task, at);
    return engine.nextOccurrence(
      task.recurrence_rule, task.timezone, task.recurrence_anchor_at,
      floor, task.all_day, task.recurrence_local_time, mode,
    );
  } catch {
    return null;
  }
}

/** Applies tag attach/detach edits optimistically while deduplicating `(task_id, tag_id)` rows. */
export function applyOptimisticTaskTags(
  links: TaskTag[],
  vars: { taskId: string; attach: string[]; detach: string[] },
): TaskTag[] {
  const detachSet = new Set(vars.detach);
  const kept = links.filter((link) => link.task_id !== vars.taskId || !detachSet.has(link.tag_id));
  const existingForTask = new Set(kept.filter((link) => link.task_id === vars.taskId).map((link) => link.tag_id));
  const added: TaskTag[] = [];
  for (const tag_id of vars.attach) {
    if (existingForTask.has(tag_id)) continue;
    existingForTask.add(tag_id);
    added.push({ user_id: '', task_id: vars.taskId, tag_id });
  }
  return [...kept, ...added];
}

export interface PendingMutationLike {
  mutationKey?: readonly unknown[];
  status: string;
  variables: unknown;
}

function sameKey(a: readonly unknown[] | undefined, b: readonly unknown[]): boolean {
  return !!a && a.length === b.length && a.every((item, index) => item === b[index]);
}

export function mutationTargetsTask(mutation: PendingMutationLike, taskId: string): boolean {
  const key = mutation.mutationKey;
  const vars = mutation.variables as Record<string, unknown> | string | { id?: string }[] | undefined;
  if (sameKey(key, writes.createTask) || sameKey(key, writes.updateTask)
    || sameKey(key, writes.completeTask) || sameKey(key, writes.reopenTask)) {
    return !!vars && typeof vars === 'object' && !Array.isArray(vars) && vars.id === taskId;
  }
  if (sameKey(key, writes.deleteTask)) {
    return typeof vars === 'string' && vars === taskId;
  }
  if (sameKey(key, writes.reorderTasks)) {
    return Array.isArray(vars) && vars.some((item) => item?.id === taskId);
  }
  // Bulk or cascading mutations can move, clear section_id on, or delete this task.
  if (sameKey(key, writes.rescheduleOverdue) || sameKey(key, writes.deleteProject) || sameKey(key, writes.deleteSection)) {
    return true;
  }
  return false;
}

/**
 * True when more than one pending mutation in the cache targets `taskId`. Because TanStack Query keeps the
 * currently-settling mutation in `status === 'pending'` during `onSuccess`, a count > 1 means a newer queued
 * optimistic edit is still waiting behind it and must not be clobbered.
 */
export function hasOtherPendingTaskMutation(mutations: readonly PendingMutationLike[], taskId: string): boolean {
  let count = 0;
  for (const mutation of mutations) {
    if (mutation.status !== 'pending') continue;
    if (mutationTargetsTask(mutation, taskId)) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

/** Computes the exact `[startMs, endMs)` bounds for one logical day (`endMs` is Infinity for today). */
export function logicalDayWindow(
  date: Temporal.PlainDate,
  timeZone: string,
  dayStartHour: number,
  isPast: boolean,
): { startMs: number; endMs: number } {
  const startMs = logicalDayStart(date, timeZone, dayStartHour).epochMilliseconds;
  const endMs = isPast ? logicalDayStart(date.add({ days: 1 }), timeZone, dayStartHour).epochMilliseconds : Infinity;
  return { startMs, endMs };
}

/** Optimistically applies a habit log write (or deletion when `status === null`), sorted newest date first. */
export function applyOptimisticHabitLog(
  before: HabitLog[],
  vars: { habitId: string; date: string; status: HabitLogStatus | null; count: number },
  nowIso = new Date().toISOString(),
): HabitLog[] {
  const rest = before.filter((log) => log.log_date !== vars.date);
  if (vars.status === null) return rest;
  return [...rest, {
    user_id: '',
    habit_id: vars.habitId,
    log_date: vars.date,
    status: vars.status,
    count: vars.count,
    created_at: nowIso,
  }].sort((a, b) => (a.log_date < b.log_date ? 1 : a.log_date > b.log_date ? -1 : 0));
}

/** Optimistically nudges habit streak and current-period count using logical today (`dayStartHour`-aware). */
export function applyOptimisticHabitStats(
  stats: (HabitStats & { longest_before?: number }) | undefined,
  habit: Habit,
  before: HabitLog[],
  after: HabitLog[],
  date: string,
  logicalTodayDate: string,
): (HabitStats & { longest_before?: number }) | undefined {
  if (!stats) return stats;
  const current = periodStart(habit, date) === periodStart(habit, logicalTodayDate);
  if (!current) return stats;
  const was = periodProgress(habit, before, date) >= habit.target_count;
  const now = periodProgress(habit, after, date) >= habit.target_count;
  const streak = Math.max(0, stats.current_streak + (now === was ? 0 : now ? 1 : -1));
  // The record before today's check raised it, so clearing the check takes it back; the server's figures carry none.
  const longest = stats.longest_before ?? stats.longest_streak;
  return {
    ...stats,
    current_streak: streak,
    longest_streak: Math.max(longest, streak),
    ...(streak > longest || stats.longest_before !== undefined ? { longest_before: longest } : {}),
    current_period_count: periodProgress(habit, after, date),
  };
}
