import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { showToast } from '@/lib/toast';
import { useSyncExternalStore } from 'react';

import { cleanReminder, type TaskReminder } from './lead';
import { isReminderTime } from './plan';

export type { TaskReminder };

/**
 * Account-synced alert timing. Each device schedules its own notifications.
 */
export interface ReminderOverrides {
  tasks: Record<string, TaskReminder>;
  /** "HH:MM" in the habit's own time zone. */
  habits: Record<string, string>;
  /** Optional daily diary cue in device time. No writing is stored here. */
  rewriteTime?: string | null;
}

const KEY = 'dayframe-reminder-overrides';
let current: ReminderOverrides = { tasks: {}, habits: {} };
let lastRaw: string | null | undefined;
let loaded: Promise<ReminderOverrides> | undefined;
/** Whether `current` holds what is stored (or synced), not the empty value from before the first read. */
let ready = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function normalizeOverrides(raw: string | null): ReminderOverrides {
  if (raw === null) return { tasks: {}, habits: {} };
  const parsed = JSON.parse(raw) as Partial<ReminderOverrides> | null;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SyntaxError('Unreadable reminder overrides');
  // Values saved by older versions (0, 5, 10, 30, 60 or 'off') read back unchanged; anything unreadable is dropped.
  const tasks: Record<string, TaskReminder> = {};
  if (parsed.tasks && typeof parsed.tasks === 'object' && !Array.isArray(parsed.tasks)) {
    for (const [id, value] of Object.entries(parsed.tasks)) {
      const clean = cleanReminder(value);
      if (clean !== undefined) tasks[id] = clean;
    }
  }
  const habits: Record<string, string> = {};
  if (parsed.habits && typeof parsed.habits === 'object' && !Array.isArray(parsed.habits)) {
    for (const [id, value] of Object.entries(parsed.habits)) {
      if (isReminderTime(value)) habits[id] = value;
    }
  }
  const { rewriteTime } = parsed;
  return { tasks, habits, ...(rewriteTime === null || isReminderTime(rewriteTime) ? { rewriteTime } : {}) };
}

export function loadReminderOverrides(): Promise<ReminderOverrides> {
  const before = lastRaw;
  loaded ??= recordStorage.getItem(KEY)
    .then((stored) => {
      if (ready || before !== lastRaw) return current;
      current = normalizeOverrides(stored);
      lastRaw = stored;
      ready = true;
      notify();
      return current;
    })
    .catch(() => {
      if (!ready) loaded = undefined;
      return current;
    });
  return loaded;
}

/** For planning while no screen has read it: rejects when it cannot be read, so an alert turned off never rings by default. */
export async function storedReminderOverrides(): Promise<ReminderOverrides> {
  if (ready) return current;
  const before = lastRaw;
  const stored = await recordStorage.getWhole(KEY);
  if (ready) return current;
  if (before !== lastRaw) throw new Error('Reminder overrides changed during read');
  return normalizeOverrides(stored);
}

onRecordChange(KEY, raw => {
  if (ready && lastRaw !== undefined && raw === lastRaw) return;
  lastRaw = raw;
  try {
    current = normalizeOverrides(raw);
  } catch {
    ready = false;
    loaded = undefined;
    notify();
    return;
  }
  loaded = Promise.resolve(current);
  ready = true;
  notify();
});

const saveFailed = () => showToast('알림 설정을 저장하지 못했어요.', { tone: 'error' });

function save(next: ReminderOverrides) {
  const serialized = JSON.stringify(next);
  lastRaw = serialized;
  current = next;
  loaded = Promise.resolve(next);
  ready = true;
  notify();
  recordStorage.setItem(KEY, serialized).catch(() => {
    if (lastRaw === serialized) saveFailed();
  });
}

/**
 * Applies a change to what is stored. Before the first read finished it waits for it, so a change made on a cold start
 * is applied on top of the saved alerts instead of replacing them all with just this one.
 */
function change(apply: (value: ReminderOverrides) => ReminderOverrides): void {
  const commit = () => {
    if (!ready) {
      saveFailed();
      return;
    }
    const next = apply(current);
    if (next !== current) save(next);
  };
  if (ready) commit();
  else void loadReminderOverrides().then(commit);
}

export function setTaskReminder(taskId: string, value: TaskReminder | null): void {
  change((value0) => {
    if (value === null && !(taskId in value0.tasks)) return value0;
    const normalized = value === null ? null : (cleanReminder(value) ?? 'off');
    if (normalized !== null && value0.tasks[taskId] === normalized) return value0;
    const tasks = { ...value0.tasks };
    if (normalized === null) delete tasks[taskId];
    else tasks[taskId] = normalized;
    return { ...value0, tasks };
  });
}

export function setHabitReminder(habitId: string, time: string | null): void {
  change((value0) => {
    if (time === null && !(habitId in value0.habits)) return value0;
    if (time !== null && value0.habits[habitId] === time) return value0;
    const habits = { ...value0.habits };
    if (time === null) delete habits[habitId];
    else habits[habitId] = time;
    return { ...value0, habits };
  });
}

export function setRewriteReminder(time: string | null): void {
  change(prev => prev.rewriteTime === time ? prev : { ...prev, rewriteTime: time });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  void loadReminderOverrides();
  return () => { listeners.delete(listener); };
};
const getReadySnapshot = () => ready;
const getOverridesSnapshot = () => current;

/** Whether the saved alert timing has been read: until then nothing may be planned from the empty default. */
export function useReminderOverridesReady(): boolean {
  return useSyncExternalStore(subscribe, getReadySnapshot, getReadySnapshot);
}

export function useReminderOverrides(): ReminderOverrides {
  return useSyncExternalStore(subscribe, getOverridesSnapshot, getOverridesSnapshot);
}
