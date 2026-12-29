import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Capture } from './capture';
import type { Task } from '@/lib/shared';

import { adjustCalendar, snapshotTasks, type WidgetSnapshot } from './items';

const KEY = 'dayframe-widget';
export const PENDING_ADDS_KEY = 'dayframe-widget-pending-adds';
/** Queue text that did not parse, set aside so new adds can be saved. Nothing reads it; the next account clear removes it. */
export const UNREADABLE_ADDS_KEY = PENDING_ADDS_KEY + '/unreadable';
/** What the widgets show to nobody. */
export const SIGNED_OUT_SNAPSHOT: WidgetSnapshot = { signedIn: false, tasks: [] };

/** A widget quick add the server has not taken yet, kept until it does (retried by retryPendingQuickAdds). */
export interface PendingQuickAdd extends Capture {
  /** Who typed it. Absent when typed while signed out, or by app 3.6.0 and older: see `unclaimedAdds`. */
  owner?: string;
  /** The task id, the same on every try, so a try that did reach the server is not added twice. */
  id: string;
  text: string;
  defaultDate: string;
  priority: number | null;
  /** When it was typed: "내일" and the default date mean the day it was typed, not the day it is retried. */
  at: string;
}

type StoredAdd = Partial<PendingQuickAdd> | null;
const usable = (item: StoredAdd): item is PendingQuickAdd => !!item && typeof item.id === 'string'
  && typeof item.text === 'string' && typeof item.defaultDate === 'string' && typeof item.at === 'string';

/** Rejects when the queue cannot be read. Only an absent key means it is empty. */
async function storedAdds(): Promise<StoredAdd[]> {
  const raw = await AsyncStorage.getItem(PENDING_ADDS_KEY);
  if (raw === null) return [];
  const items: unknown = JSON.parse(raw);
  if (!Array.isArray(items)) throw new SyntaxError('Unreadable widget queue');
  return items;
}

async function storeAdds(items: StoredAdd[]): Promise<void> {
  if (items.length) await AsyncStorage.setItem(PENDING_ADDS_KEY, JSON.stringify(items));
  else await AsyncStorage.removeItem(PENDING_ADDS_KEY);
}

let pendingAddsQueue: Promise<unknown> = Promise.resolve();
function queued<T>(run: () => Promise<T>): Promise<T> {
  const result = pendingAddsQueue.then(run);
  pendingAddsQueue = result.catch(() => {});
  return result;
}

/** Moves text that cannot be parsed aside, and only then starts an empty queue. */
async function startOver(error: unknown): Promise<StoredAdd[]> {
  if (!(error instanceof SyntaxError)) throw error;
  const older = await AsyncStorage.getItem(UNREADABLE_ADDS_KEY);
  await AsyncStorage.setItem(UNREADABLE_ADDS_KEY, (older === null ? '' : older + '\n') + await AsyncStorage.getItem(PENDING_ADDS_KEY));
  return [];
}

/**
 * Edits the stored queue. One that cannot be read is left as it is, since writing over it would erase adds the server
 * does not have yet: a strict edit rejects, any other is skipped and done by the next retry.
 */
export function changePendingAdds(change: (items: PendingQuickAdd[]) => PendingQuickAdd[], strict = false): Promise<void> {
  const run = queued(async () => {
    // Keep unreadable rows on disk without passing them to the sender or blocking other adds.
    const items = await storedAdds().catch(strict ? startOver : undefined);
    await storeAdds([...change(items.filter(usable)), ...items.filter(item => !usable(item))]);
  });
  return strict ? run : run.catch(() => {});
}

export async function readPendingAdds(): Promise<PendingQuickAdd[]> {
  await pendingAddsQueue;
  return storedAdds().then(items => items.filter(usable)).catch(() => []);
}

/**
 * The ids of this account's adds a sign-out would lose. Rejects when that cannot be told, never answering none.
 * One the server has already is not among them unless a typed tag is still waiting, nor is one without an owner, which a sign-out keeps.
 */
export function unsentAdds(owner: string): Promise<string[]> {
  return queued(async () => {
    if (await AsyncStorage.getItem(UNREADABLE_ADDS_KEY) !== null) throw new SyntaxError('Unreadable widget queue');
    return (await storedAdds()).filter((item) => item?.owner === owner && !(item.created && !item.remainingTags?.length))
      .map((item) => {
        if (typeof item?.id !== 'string') throw new SyntaxError('Unreadable widget queue');
        return item.id;
      });
  });
}

/**
 * Wipes queued widget quick-adds on sign-out or account switch so another account never inherits them. Those of
 * unknown owner stay: they are never sent until someone says whose they are, and this may be their only copy.
 */
export function clearPendingQuickAdds(): Promise<void> {
  return queued(async () => {
    const items = await storedAdds().catch((error: unknown) => {
      // Nothing can be recovered from text that does not parse; a failed read says nothing about it.
      if (error instanceof SyntaxError) return [];
      throw error;
    });
    await storeAdds(items.filter((item) => !item?.owner));
    await AsyncStorage.removeItem(UNREADABLE_ADDS_KEY);
  }).catch(() => {});
}

/** Quick adds typed while signed out, or left by app 3.6.0 or older, which saved no owner. The app asks before adding them to any account. */
export async function unclaimedAdds(): Promise<PendingQuickAdd[]> {
  return (await readPendingAdds()).filter((item) => !item.owner);
}

/** Hands the unclaimed adds to the account that confirmed them, everything else as typed. */
export function claimAdds(owner: string, ids: ReadonlySet<string>): Promise<void> {
  return changePendingAdds((items) => items.map((item) => (!item.owner && ids.has(item.id) ? { ...item, owner } : item)), true);
}

export function discardUnclaimedAdds(ids: ReadonlySet<string>): Promise<void> {
  return changePendingAdds((items) => items.filter((item) => item.owner || !ids.has(item.id)), true);
}

/** Undo of a discard. */
export function restoreUnclaimedAdds(adds: readonly PendingQuickAdd[]): Promise<void> {
  return changePendingAdds((items) => [...adds.filter((add) => !items.some((item) => item.id === add.id)), ...items], true);
}

const stored = () => AsyncStorage.getItem(KEY);

/** Null when it could not be read, which says nothing about what it holds: then it is neither drawn nor written over. */
export async function readSnapshot(): Promise<WidgetSnapshot | null> {
  let raw: string | null;
  try { raw = await stored().catch(stored); } catch { return null; }
  if (!raw) return SIGNED_OUT_SNAPSHOT;
  try {
    const snapshot = { ...SIGNED_OUT_SNAPSHOT, ...JSON.parse(raw) as WidgetSnapshot };
    if (!Array.isArray(snapshot.tasks)) snapshot.tasks = [];
    else if (snapshot.tasks.some(task => !task)) snapshot.tasks = snapshot.tasks.filter(Boolean);
    return snapshot;
  } catch {
    // Text that does not parse never will. The app fills it again.
    return SIGNED_OUT_SNAPSHOT;
  }
}

/** Rejects when it is not on disk. */
export async function writeSnapshot(snapshot: WidgetSnapshot): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(snapshot));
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
