import type { TimeFormat } from '@/features/settings/prefs';
import type { Task } from '@/lib/shared';

import type { ReminderOverrides } from './overrides';
import type { ReminderSettings, ReminderTarget } from './plan';

// Scheduled alerts need the device's notification service, which the web build does not have.
export type PermissionState = 'granted' | 'denied' | 'undetermined';
export interface ReminderContext {
  projectName: (task: Task) => string | undefined;
  openSubtasks: (task: Task) => number;
}
export const LOG_HABIT = 'log';
export const SNOOZE_HABIT = 'snooze-habit';
export const COMPLETE = 'complete';
export const SNOOZE = 'snooze';
export const POSTPONE = 'postpone';
export async function prepareReminders(): Promise<void> {}
export async function reminderPermission(): Promise<PermissionState> { return 'denied'; }
export async function alertsAllowedSincePlan(): Promise<boolean> { return false; }
export const alertsHeldForFetch = () => false;
export async function requestReminderPermission(_force?: boolean): Promise<PermissionState> { return 'denied'; }
export interface HabitReminderInfo {
  id: string; name: string; time: string; timezone: string; doneThrough: string | null; progress: string; dayStartHour?: number;
}
export async function syncReminders(
  _tasks: Task[] | undefined, _settings: ReminderSettings, _context: ReminderContext,
  _extra?: { overrides?: ReminderOverrides; habits?: HabitReminderInfo[]; timeFormat?: TimeFormat; dayStartHour?: number; rewriteDoneOn?: string | null;
    list?: { at: number; known: ReadonlySet<string> } },
): Promise<void> {}
export async function clearReminders(): Promise<boolean> { return true; }
export async function handleReminderAction(_response: unknown): Promise<void> {}
export function listenForReminders(
  _open: (target: ReminderTarget) => void,
  _changed: () => void,
): () => void { return () => {}; }
export async function openNotificationSettings(): Promise<void> {}
