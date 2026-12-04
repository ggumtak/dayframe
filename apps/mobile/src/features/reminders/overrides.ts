import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { useSyncExternalStore } from 'react';

import { cleanReminder, type TaskReminder } from './lead';

export type { TaskReminder };

/**
 * Account-synced alert timing. Each device schedules its own notifications.
 */
export interface ReminderOverrides {
  tasks: Record<string, TaskReminder>;
  /** "HH:MM" in the habit's own time zone. */
  habits: Record<string, string>;
}

const KEY = 'dayframe-reminder-overrides';
let current: ReminderOverrides = { tasks: {}, habits: {} };
let loaded: Promise<ReminderOverrides> | undefined;
/** Whether `current` holds what is stored (or synced), not the empty value from before the first read. */
let ready = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function loadReminderOverrides(): Promise<ReminderOverrides> {
  loaded ??= recordStorage.getItem(KEY)
    .then((stored) => {
      const parsed = stored ? JSON.parse(stored) as Partial<ReminderOverrides> : {};
      // Values saved by older versions (0, 5, 10, 30, 60 or 'off') read back unchanged; anything unreadable is dropped.
      const tasks: Record<string, TaskReminder> = {};
      for (const [id, value] of Object.entries(parsed.tasks ?? {})) {
        const clean = cleanReminder(value);
        if (clean !== undefined) tasks[id] = clean;
      }
      current = { tasks, habits: parsed.habits ?? {} };
      ready = true;
      notify();
      return current;
    })
    .catch(() => {
      ready = true;
      notify();
      return current;
    });
  return loaded;
}

onRecordChange(KEY, raw => {
  current = raw ? JSON.parse(raw) : { tasks: {}, habits: {} };
  loaded = Promise.resolve(current);
  ready = true;
  notify();
});

function save(next: ReminderOverrides) {
  current = next;
  loaded = Promise.resolve(next);
  ready = true;
  notify();
  recordStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

/**
 * Applies a change to what is stored. Before the first read finished it waits for it, so a change made on a cold start
 * is applied on top of the saved alerts instead of replacing them all with just this one.
 */
function change(apply: (value: ReminderOverrides) => ReminderOverrides): void {
  if (ready) save(apply(current));
  else void loadReminderOverrides().then(() => save(apply(current)));
}

export function setTaskReminder(taskId: string, value: TaskReminder | null): void {
  change((value0) => {
    const tasks = { ...value0.tasks };
    if (value === null) delete tasks[taskId];
    else tasks[taskId] = cleanReminder(value) ?? 'off';
    return { ...value0, tasks };
  });
}

export function setHabitReminder(habitId: string, time: string | null): void {
  change((value0) => {
    const habits = { ...value0.habits };
    if (time === null) delete habits[habitId];
    else habits[habitId] = time;
    return { ...value0, habits };
  });
}

/** Whether the saved alert timing has been read: until then nothing may be planned from the empty default. */
export function useReminderOverridesReady(): boolean {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    void loadReminderOverrides();
    return () => { listeners.delete(listener); };
  }, () => ready, () => ready);
}

export function useReminderOverrides(): ReminderOverrides {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    void loadReminderOverrides();
    return () => { listeners.delete(listener); };
  }, () => current, () => current);
}
