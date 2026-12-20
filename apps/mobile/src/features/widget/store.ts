import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Capture } from './capture';
import type { Task } from '@/lib/shared';

import { adjustCalendar, snapshotTasks, type WidgetSnapshot } from './items';

const KEY = 'dayframe-widget';
export const PENDING_ADDS_KEY = 'dayframe-widget-pending-adds';
const empty: WidgetSnapshot = { signedIn: false, tasks: [] };

/** A widget quick add the server has not taken yet, kept until it does (retried by retryPendingQuickAdds). */
export interface PendingQuickAdd extends Capture {
  owner: string;
  /** The task id, the same on every try, so a try that did reach the server is not added twice. */
  id: string;
  text: string;
  defaultDate: string;
  priority: number | null;
  /** When it was typed: "내일" and the default date mean the day it was typed, not the day it is retried. */
  at: string;
}

let pendingAddsQueue: Promise<unknown> = Promise.resolve();

export function changePendingAdds(change: (items: PendingQuickAdd[]) => PendingQuickAdd[], strict = false): Promise<void> {
  const run = pendingAddsQueue.then(async () => {
    let items: PendingQuickAdd[] = [];
    try {
      const raw = await AsyncStorage.getItem(PENDING_ADDS_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        items = parsed.filter((item): item is PendingQuickAdd => !!item && typeof item.id === 'string'
          && typeof item.text === 'string' && typeof item.defaultDate === 'string' && typeof item.at === 'string');
      }
    } catch (error) {
      if (strict) throw error;
      // A malformed list is dropped.
    }
    const next = change(items);
    if (next.length) await AsyncStorage.setItem(PENDING_ADDS_KEY, JSON.stringify(next));
    else await AsyncStorage.removeItem(PENDING_ADDS_KEY);
  });
  pendingAddsQueue = run.catch(() => {});
  return strict ? run : run.catch(() => {});
}

export async function readPendingAdds(): Promise<PendingQuickAdd[]> {
  await pendingAddsQueue;
  try {
    const raw = await AsyncStorage.getItem(PENDING_ADDS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingQuickAdd[]) : [];
  } catch {
    return [];
  }
}

/** Wipes queued widget quick-adds on sign-out or account switch so another account never inherits them. */
export function clearPendingQuickAdds(): Promise<void> {
  return changePendingAdds(() => []);
}

export async function readSnapshot(): Promise<WidgetSnapshot> {
  try {
    const stored = await AsyncStorage.getItem(KEY);
    return stored ? { ...empty, ...JSON.parse(stored) as WidgetSnapshot } : empty;
  } catch {
    return empty;
  }
}

export async function writeSnapshot(snapshot: WidgetSnapshot): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(snapshot)).catch(() => {});
}

/** The snapshot after one task changed: a finished task leaves, a repeating one returns with its next date. */
export function withTask(
  snapshot: WidgetSnapshot, taskId: string, task: Task | null, options?: { completedOnDate?: string },
): WidgetSnapshot {
  const previous = snapshot.tasks.find((item) => item.id === taskId);
  const others = snapshot.tasks.filter((item) => item.id !== taskId);
  const active = task && !task.completed_at ? {
    ...task,
    ...(previous?.projectName ? { projectName: previous.projectName } : {}),
    ...(previous?.subtaskLabel ? { subtaskLabel: previous.subtaskLabel } : {}),
  } : null;
  const next = active ? snapshotTasks([active], Date.now()) : [];
  const completedDate = options?.completedOnDate;
  const doneToday = completedDate
    ? { date: completedDate, count: (snapshot.doneToday?.date === completedDate ? snapshot.doneToday.count : 0) + 1 }
    : snapshot.doneToday;
  return {
    ...snapshot, notice: null,
    tasks: [...others, ...next].sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!)),
    calendar: adjustCalendar(snapshot.calendar, previous, active),
    ...(doneToday ? { doneToday } : {}),
  };
}
