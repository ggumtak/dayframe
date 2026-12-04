import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordDisk } from '@/features/sync/disk';
import { recordKeys } from '@/features/sync/records';
import { acceptRecordRestore, recordStorage } from '@/features/sync/storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { invalidateAppQueries } from '@/data/client';
import { writePreference } from '@/features/settings/accountPreferences';
import { preferenceKeys } from '@/features/settings/preferenceFields';
import { appInfo } from '@/features/diagnostics/appInfo';
import { api, ApiFailure, rejectsField } from '@/lib/api';
import { uuid } from '@/lib/ids';
import { reloadAccountLocalStores } from '@/lib/localStore';
import type { HabitLog, Project, Section, Tag } from '@/lib/shared';

import {
  type BackupFile, type BackupServerData, backupFileName, buildBackup, completeTaskInputFor, habitLogInputFor,
  isAbortingRestoreError, isDeviceStoreKey, parseBackup, type ParseResult, plannedSecondsFor, planRestore, planSize,
  profilePatchFor, type RestorePlan, type ServerSnapshot, taskInputFor,
} from './format';

const FOLDER_KEY = 'dayframe-backup-folder';
const EPOCH = '1970-01-01T00:00:00Z';

/** Every row the server keeps for this account. Needs a connection. */
async function serverData(): Promise<BackupServerData> {
  const [profile, projects, sections, tags, open, completed, taskTags, completions, habits, focusSessions] = await Promise.all([
    api.me(), api.projects(), api.sections(), api.tags(), api.openTasks(), api.completedTasks(), api.taskTags(),
    api.completionsSince(EPOCH), api.habits(), api.focusSessions(),
  ]);
  const habitLogs: HabitLog[] = [];
  for (const habit of habits) habitLogs.push(...await api.habitLogs(habit.id));
  return {
    profile, projects, sections, tags, tasks: [...open, ...completed], task_tags: taskTags, task_completions: completions,
    habits, habit_logs: habitLogs, focus_sessions: focusSessions,
  };
}

async function deviceData(): Promise<Record<string, string>> {
  const keys = (await AsyncStorage.getAllKeys()).filter(isDeviceStoreKey);
  const pairs = await recordDisk.multiGet(keys);
  return Object.fromEntries(pairs.filter((pair): pair is [string, string] => pair[1] !== null));
}

const cancelled = (error: unknown) => error instanceof Error && /cancel/i.test(error.message);

export type ExportResult = { saved: true; name: string } | { saved: false };

/**
 * Writes the backup as one JSON file. On Android the owner picks the folder (the system's folder picker, so the
 * file lands where a file manager or Drive can reach it); the folder is offered again next time.
 */
export async function exportBackup(): Promise<ExportResult> {
  const now = new Date();
  const backup = buildBackup(await serverData(), await deviceData(), appInfo(), now);
  const text = JSON.stringify(backup);
  const name = backupFileName(now);
  if (Platform.OS !== 'android') {
    await new File(Paths.document, name).write(text);
    return { saved: true, name };
  }
  let folder: Directory;
  try {
    const last = await AsyncStorage.getItem(FOLDER_KEY).catch(() => null);
    folder = await Directory.pickDirectoryAsync(last ?? undefined);
  } catch (error) {
    if (cancelled(error)) return { saved: false };
    throw error;
  }
  AsyncStorage.setItem(FOLDER_KEY, folder.uri).catch(() => {});
  const file = folder.createFile(name, 'application/json');
  await file.write(text);
  return { saved: true, name };
}

export type PickResult = ParseResult | { ok: false; reason: 'cancelled' | 'unreadable' };

/** Lets the owner choose a backup file and checks it. Nothing is changed yet. */
export async function pickBackup(): Promise<PickResult> {
  const picked = await File.pickFileAsync({ mimeTypes: ['application/json', 'text/plain', 'application/octet-stream'] });
  if (picked.canceled) return { ok: false, reason: 'cancelled' };
  let text: string;
  try {
    text = await picked.result.text();
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  return parseBackup(text);
}

/** Short summary for the confirmation: "11월 28일 백업 · 할 일 120개 · 습관 5개 · 일기 10개". */
export function describeBackup(backup: BackupFile): string {
  const date = new Date(backup.exported_at);
  const parts = [Number.isNaN(date.getTime()) ? '백업' : `${date.getMonth() + 1}월 ${date.getDate()}일 백업`];
  const { tasks, habits } = backup.server;
  if (tasks.length) parts.push(`할 일 ${tasks.length}개`);
  if (habits.length) parts.push(`습관 ${habits.length}개`);
  const diaryRaw = backup.device['dayframe-diary-entries-v1'];
  if (diaryRaw) {
    try {
      const parsed = JSON.parse(diaryRaw) as Record<string, unknown>;
      const count = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed).length : 0;
      if (count) parts.push(`일기 ${count}개`);
    } catch {
      // Ignore malformed device backup value.
    }
  }
  const mistakeRaw = backup.device['dayframe-mistake-notes-v1'];
  if (mistakeRaw) {
    try {
      const parsed = JSON.parse(mistakeRaw) as { entries?: unknown[] };
      const count = Array.isArray(parsed?.entries) ? parsed.entries.length : 0;
      if (count) parts.push(`실수노트 ${count}개`);
    } catch {
      // Ignore malformed device backup value.
    }
  }
  return parts.join(' · ');
}

export interface RestoreResult {
  /** Server rows created and device settings written. */
  restored: number;
  /** Rows the server refused (for example a link to something deleted since). */
  skipped: number;
  deviceRestored: boolean;
}

/** A row that is already there, or that the server will never accept, is passed over; anything else stops the run. */
async function attempt(run: () => Promise<unknown>, tally: { done: number; skipped: number }): Promise<boolean> {
  try {
    await run();
    tally.done += 1;
    return true;
  } catch (error) {
    if (isAbortingRestoreError(error)) throw error;
    if (!(error instanceof ApiFailure && error.status === 409)) tally.skipped += 1;
    return false;
  }
}

async function createNamed<T extends Project | Section | Tag>(
  create: () => Promise<T>, findExisting: () => Promise<T | undefined>, tally: { done: number; skipped: number },
): Promise<T | undefined> {
  try {
    const row = await create();
    tally.done += 1;
    return row;
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 409) return findExisting();
    if (isAbortingRestoreError(error)) throw error;
    tally.skipped += 1;
    return undefined;
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function restoreServer(plan: RestorePlan, serverTaskIds: Set<string>, serverHabitIds: Set<string>) {
  const tally = { done: 0, skipped: 0 };
  for (const project of plan.projects) {
    const row = await createNamed(() => api.createProject({ name: project.name, position: project.position }),
      async () => (await api.projects()).find((item) => sameName(item.name, project.name)), tally);
    if (row) plan.projectIds.set(project.id, row.id);
  }
  for (const section of plan.sections) {
    const projectId = plan.projectIds.get(section.project_id) ?? section.project_id;
    const row = await createNamed(() => api.createSection({ project_id: projectId, name: section.name, position: section.position }),
      async () => (await api.sections()).find((item) => item.project_id === projectId && sameName(item.name, section.name)), tally);
    if (row) plan.sectionIds.set(section.id, row.id);
  }
  for (const tag of plan.tags) {
    const row = await createNamed(() => api.createTag(tag.name),
      async () => (await api.tags()).find((item) => sameName(item.name, tag.name)), tally);
    if (row) plan.tagIds.set(tag.id, row.id);
  }

  const taskIds = new Set(serverTaskIds);
  for (const task of plan.tasks) {
    const created = await attempt(async () => {
      const row = await api.createTask(taskInputFor(task, plan, taskIds));
      // Completed one-off tasks come back completed; fall back without `completed_at` if rejected by the server.
      if (task.completed_at && !task.recurrence_rule) {
        const requestId = uuid();
        const input = completeTaskInputFor(task.completed_at, row.updated_at, requestId);
        try {
          await api.completeTask(row.id, input);
        } catch (error) {
          if (!input.completed_at || !rejectsField(error, 'completed_at')) throw error;
          await api.completeTask(row.id, { request_id: requestId, expected_updated_at: row.updated_at });
        }
      }
    }, tally);
    if (created) taskIds.add(task.id);
  }
  for (const link of plan.taskTags) {
    const tagId = plan.tagIds.get(link.tag_id);
    if (!tagId || !taskIds.has(link.task_id)) continue;
    await attempt(() => api.attachTag(link.task_id, tagId), tally);
  }

  const habitIds = new Set(serverHabitIds);
  for (const habit of plan.habits) {
    const created = await attempt(async () => {
      await api.createHabit({
        id: habit.id, name: habit.name, cadence: habit.cadence, timezone: habit.timezone,
        target_count: habit.target_count, start_date: habit.start_date,
      });
      if (habit.archived_at) await api.updateHabit(habit.id, { archive: true });
    }, tally);
    if (created) habitIds.add(habit.id);
  }
  for (const log of plan.habitLogs) {
    if (!habitIds.has(log.habit_id)) continue;
    await attempt(() => api.setHabitLog(log.habit_id, log.log_date, habitLogInputFor(log)), tally);
  }

  for (const session of plan.focusSessions) {
    await attempt(async () => {
      await api.startFocus({
        id: session.id, started_at: session.started_at, planned_seconds: plannedSecondsFor(session),
        task_id: session.task_id && taskIds.has(session.task_id) ? session.task_id : null,
        habit_id: !session.task_id && session.habit_id && habitIds.has(session.habit_id) ? session.habit_id : null,
      });
      if (session.status !== 'running') {
        await api.finishFocus(session.id, { status: session.status, ...(session.ended_at ? { ended_at: session.ended_at } : {}) });
      }
    }, tally);
  }
  return tally;
}

/**
 * Restores a checked backup: verifies server reachability and auth first, restores missing server rows and
 * profile fields, and only then applies device settings so an offline or unauthenticated attempt never
 * mutates local storage. Nothing on the server is deleted, so running it twice adds nothing the second time.
 */
export async function restoreBackup(backup: BackupFile): Promise<RestoreResult> {
  // Verify auth & server reachability before modifying any local or remote state.
  const current = await serverData();
  const snapshot: ServerSnapshot = {
    projects: current.projects, sections: current.sections, tags: current.tags, tasks: current.tasks, task_tags: current.task_tags,
    habits: current.habits, habit_logs: current.habit_logs, focus_sessions: current.focus_sessions,
  };
  const plan = planRestore(backup.server, snapshot);
  const tally = planSize(plan) > 0
    ? await restoreServer(plan, new Set(current.tasks.map((task) => task.id)), new Set(current.habits.map((habit) => habit.id)))
    : { done: 0, skipped: 0 };

  const profilePatch = profilePatchFor(backup.server.profile, current.profile);
  if (profilePatch) {
    await attempt(() => api.updateMe(profilePatch), tally);
  }

  const devicePairs = Object.entries(backup.device).filter(([key]) => isDeviceStoreKey(key));
  if (devicePairs.length) {
    const deviceOnly = devicePairs.filter(([key]) => !recordKeys.includes(key));
    if (deviceOnly.length) await AsyncStorage.multiSet(deviceOnly);
    await Promise.all(devicePairs.filter(([key]) => recordKeys.includes(key)).map(([key, raw]) => recordStorage.setItem(key, raw)));
    for (const [key, value] of devicePairs) {
      if (preferenceKeys.includes(key)) await writePreference(key, value);
    }
    devicePairs.forEach(([key, raw]) => { if (recordKeys.includes(key)) acceptRecordRestore(key, raw); });
    await reloadAccountLocalStores();
  }

  await invalidateAppQueries();
  return { restored: tally.done + devicePairs.length, skipped: tally.skipped, deviceRestored: devicePairs.length > 0 };
}
