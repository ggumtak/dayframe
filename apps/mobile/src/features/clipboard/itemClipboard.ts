import { setTaskApp, taskApps } from '@/features/appLink/taskApps';
import { setTaskPomo, taskPomos } from '@/features/tasks/taskPomo';
import { kindReader, refreshKinds } from '@/features/tasks/useTaskKinds';
import { useSyncExternalStore } from 'react';

import type { useHabitActions } from '@/data/habits';
import type { useTaskActions } from '@/data/tasks';
import { type HabitMeta, setHabitMeta } from '@/features/habits/habitMeta';
import { saveHabitReminder } from '@/features/reminders/ReminderChips';
import { haptic } from '@/lib/haptics';
import { noteOpen } from '@/lib/inUse';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { Habit, Task } from '@/lib/shared';
import { say } from '@/lib/say';
import { showToast } from '@/lib/toast';

import {
  type ClipboardPayload,
  type HabitPasteTarget,
  resolveHabitPasteSpec,
  resolveTaskPasteSpec,
  snapshotHabit,
  snapshotTask,
  type TaskPasteTarget,
} from './itemClipboardModel';

export {
  type ClipboardPayload,
  clipboardSummaryLabel,
  type CopiedHabitItem,
  type CopiedHabitMeta,
  type CopiedSubtask,
  type CopiedTaskItem,
  type HabitPasteTarget,
  pasteAutoHint,
  pasteLocationLabel,
  type ResolvedHabitPasteSpec,
  type ResolvedTaskPasteSpec,
  resolveHabitPasteSpec,
  resolveTaskPasteSpec,
  snapshotHabit,
  snapshotTask,
  type TaskPasteTarget,
  type TaskPasteTimeSlot,
} from './itemClipboardModel';

// In-app clipboard for copying & pasting tasks and habits across dates, time slots, lists, and day kinds.
let payload: ClipboardPayload | null = null;
let letGo: (() => void) | undefined;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function setPayload(next: ClipboardPayload | null): void {
  if (Object.is(payload, next)) return;
  payload = next;
  letGo?.();
  letGo = next ? noteOpen() : undefined;
  notify();
}

/** Paste bars on the screen in front that always stay in view (목록, 예정 · 주). The other lists scroll theirs away. */
let barsInView = 0;

export function countBarInView(): () => void {
  barsInView += 1;
  return () => { barsInView -= 1; };
}

export function getItemClipboard(): ClipboardPayload | null {
  return payload;
}

export function subscribeItemClipboard(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useItemClipboard(): ClipboardPayload | null {
  return useSyncExternalStore(subscribeItemClipboard, getItemClipboard, getItemClipboard);
}

export function clearItemClipboard(): void {
  setPayload(null);
}

registerAccountStoreReset(() => clearItemClipboard());

export interface CopyTasksLookup {
  tagsOf?: (taskId: string) => readonly string[];
  childrenOf?: (taskId: string) => readonly Task[];
}

/** Snapshots one or more tasks into the in-app clipboard and confirms with haptic + toast. */
export function copyTasksToClipboard(
  tasks: readonly Task[],
  lookup?: CopyTasksLookup,
): void {
  const unique: Task[] = [];
  const selectedIds = new Set<string>();
  for (const task of tasks) {
    if (selectedIds.has(task.id)) continue;
    selectedIds.add(task.id);
    unique.push(task);
  }
  if (unique.length === 0) return;

  const selectedChildren = new Map<string, Task[]>();
  const topTasks: Task[] = [];
  for (const task of unique) {
    if (task.parent_task_id && selectedIds.has(task.parent_task_id)) {
      const list = selectedChildren.get(task.parent_task_id);
      if (list) list.push(task);
      else selectedChildren.set(task.parent_task_id, [task]);
    } else {
      topTasks.push(task);
    }
  }

  const sourceTasks = topTasks.length > 0 ? topTasks : unique;
  const sources = sourceTasks.map(task => ({ task,
    subtasks: (lookup?.childrenOf?.(task.id) ?? selectedChildren.get(task.id) ?? []).filter(t => !t.completed_at),
  }));
  const kindOf = kindReader(sources.flatMap(({ task, subtasks }) => [task, ...subtasks]));
  if (!kindOf) return;
  const items = sources.map(({ task, subtasks }) => snapshotTask(task, {
    kindOf, appOf: id => taskApps.get()[id], pomoOf: id => taskPomos.get()[id], tagNames: lookup?.tagsOf?.(task.id),
    subtasks,
  }));

  setPayload({ kind: 'tasks', items, copiedAt: Date.now() });
  haptic.light();
  const message = items.length === 1 ? `‘${items[0].title}’ 할 일을 복사했어요.` : `할 일 ${items.length}개를 복사했어요.`;
  if (barsInView) say(message);
  else showToast(message, { why: 'unseen' });
}

/** Snapshots one or more habits (with metadata and reminder times) into the in-app clipboard. */
export function copyHabitsToClipboard(
  habits: readonly Habit[],
  metaMap: Readonly<Record<string, HabitMeta>>,
  reminderOf?: (habitId: string) => string | null,
): void {
  const unique: Habit[] = [];
  const seen = new Set<string>();
  for (const habit of habits) {
    if (seen.has(habit.id)) continue;
    seen.add(habit.id);
    unique.push(habit);
  }
  if (unique.length === 0) return;

  const items = unique.map((habit) => snapshotHabit(habit, metaMap[habit.id], reminderOf?.(habit.id) ?? null));
  setPayload({ kind: 'habits', items, copiedAt: Date.now() });
  haptic.light();
  showToast(
    items.length === 1
      ? `‘${items[0].name}’ 습관을 복사했어요.`
      : `습관 ${items.length}개를 복사했어요.`,
    { why: 'unseen' },
  );
}

export interface PasteTasksDeps {
  create: ReturnType<typeof useTaskActions>['create'];
  remove: ReturnType<typeof useTaskActions>['remove'];
  locationLabel?: string;
}

/**
 * Pastes copied tasks (including tags and subtasks) adapted to `target`, leaving the clipboard populated
 * for repeat pastes across multiple dates or lists, and offers a 1-tap Undo toast.
 */
export function pasteTasksFromClipboard(
  target: TaskPasteTarget,
  deps: PasteTasksDeps,
): string[] {
  const current = payload;
  if (!current || current.kind !== 'tasks' || current.items.length === 0) return [];

  // The portable snapshot already owns its kinds, even after the source disappears.
  if (current.items.some(item => !item.taskKind || item.subtasks.some(child => !child.taskKind))) {
    refreshKinds();
    return [];
  }
  const createdParentIds: string[] = [];
  for (const item of current.items) {
    const spec = resolveTaskPasteSpec(item, target);
    const parentId = deps.create({
      input: spec.input, taskKind: item.taskKind,
      tagNames: spec.tagNames.length > 0 ? spec.tagNames : undefined,
    });
    createdParentIds.push(parentId);
    if (item.app) setTaskApp(parentId, item.app);
    if (item.pomo) setTaskPomo(parentId, item.pomo);

    spec.subtasks.forEach((sub, index) => {
      const subtaskId = deps.create({
        taskKind: sub.taskKind,
        input: {
          title: sub.title,
          notes: sub.notes,
          priority: sub.priority,
          duration_minutes: sub.duration_minutes,
          timezone: spec.input.timezone,
          position: (index + 1) * 1024,
          parent_task_id: parentId,
          project_id: null,
          section_id: null,
        },
      });
      if (sub.app) setTaskApp(subtaskId, sub.app);
      if (sub.pomo) setTaskPomo(subtaskId, sub.pomo);
    });
  }

  haptic.success();
  const location = deps.locationLabel?.trim();
  const suffix = location ? ` (${location})` : '';
  const message = current.items.length === 1
    ? `‘${current.items[0].title}’ 할 일을 붙여넣었어요${suffix}.`
    : `할 일 ${current.items.length}개를 붙여넣었어요${suffix}.`;

  showToast(message, {
    actionLabel: '실행 취소',
    onAction: () => {
      for (const id of createdParentIds) deps.remove(id);
    },
  });

  return createdParentIds;
}

export interface PasteHabitsDeps {
  create: ReturnType<typeof useHabitActions>['create'];
  remove: ReturnType<typeof useHabitActions>['remove'];
  locationLabel?: string;
}

/**
 * Pastes copied habits (including adapted time-of-day / day-kind metadata and reminder times),
 * leaving the clipboard populated for repeat pastes, and offers a 1-tap Undo toast.
 */
export function pasteHabitsFromClipboard(
  target: HabitPasteTarget,
  deps: PasteHabitsDeps,
): string[] {
  const current = payload;
  if (!current || current.kind !== 'habits' || current.items.length === 0) return [];

  const createdIds: string[] = [];
  for (const item of current.items) {
    const spec = resolveHabitPasteSpec(item, target);
    const id = deps.create(spec.input);
    createdIds.push(id);
    if (Object.values(spec.meta).some((value) => value !== undefined && value !== '')) {
      setHabitMeta(id, spec.meta);
    }
    if (spec.reminder) {
      saveHabitReminder(id, spec.reminder);
    }
  }

  haptic.success();
  const location = deps.locationLabel?.trim();
  const suffix = location ? ` (${location})` : '';
  const message = current.items.length === 1
    ? `‘${current.items[0].name}’ 습관을 붙여넣었어요${suffix}.`
    : `습관 ${current.items.length}개를 붙여넣었어요${suffix}.`;

  showToast(message, {
    actionLabel: '실행 취소',
    onAction: () => {
      for (const id of createdIds) deps.remove(id);
    },
  });

  return createdIds;
}
