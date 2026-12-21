import { catalogKey, isStepKey, readSteps } from '../../../../../packages/shared/habitSteps';
import { stepCopy } from '../habitSteps/copy';
import { exportSteps, importSteps } from '../habitSteps/state';
import { drainAccount } from '../sync/assistantSave';
import { remapBackup } from './stepMigration';
import { onlineManager } from '@tanstack/react-query';

import { claimedAccountId, invalidateAppQueries } from '@/data/client';
import { exportWishes, importWishes } from '@/features/bucket/bucket';
import { countRewrites, parseRewriteMap } from '@/features/diary/rewrite';
import { appInfo } from '@/features/diagnostics/appInfo';
import { fileSessionCount } from '@/features/growth/journal';
import { isGrowthKey, readPage } from '@/features/growth/model';
import { exportPages, importPage } from '@/features/growth/state';
import { exportPlanningDrafts, importPlanningDrafts } from '@/features/planning/draft';
import { exportPlanningExtras, importPlanningExtras, isPlanningDraftKey, isPlanningExtraKey } from '@/features/planning/extras';
import { exportPlanning, importPlanning, isPlanningKey } from '@/features/planning/state';
import { exportReading, importReading, isReadingKey } from '@/features/reading/state';
import { restorePreference } from '@/features/settings/accountPreferences';
import { preferenceKeys } from '@/features/settings/preferenceFields';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { exportWorkouts, importWorkout, isWorkoutKey } from '@/features/workout/state';
import { exportPrograms, isProgramBackupKey, restoreProgramBackup } from '@/features/workout/program/backup';
import { exportSkin, importSkin, isSkinKey, skinKey } from '@/features/skin/state';
import { recordDisk } from '@/features/sync/disk';
import { diaryKey, recordKeys, rewriteKey } from '@/features/sync/records';
import {
  accessSteps, stepProtection, accessGrowth, accessPlanning, accessPlanningDrafts, accessPlanningExtras, accessReading, accessSkin, accessWorkoutPair, accessWorkouts,
  restoreRecord,
} from '@/features/sync/storage';
import { isUnreachable } from '@/lib/apiErrors';
import { backupApi } from '@/lib/backupApi';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { reloadAccountLocalStores } from '@/lib/localStore';
import type { HabitLog } from '@/lib/shared';

import { mergeDevice } from './device';
import { type BackupFile, type BackupServerData, buildBackup, isDeviceStoreKey } from './format';
import { clearPendingRestore, mergeSnapshots, offlineSnapshot, pendingRestore, stageOffline } from './offline';
import { additions, assertOwner, countRows } from './offlineData';
import { insertMissing } from './serverRestore';
import { pickFile, saveFile } from './streamIO';

function checkAccount(owner: string) {
  if (!owner || claimedAccountId() !== owner) throw new Error('owner');
}

/** Only requested by a manual export or by the explicit "add to account" action. */
async function serverData(owner: string): Promise<BackupServerData> {
  checkAccount(owner);
  const api = backupApi(owner);
  const [profile, projects, sections, tags, tasks, taskTags, completions, habits, focusSessions] = await Promise.all([
    api.me(), api.projects(), api.sections(), api.tags(), api.tasks(), api.taskTags(),
    api.completionsSince('1970-01-01T00:00:00Z'), api.habits(), api.focusSessions(),
  ]);
  const habitLogs: HabitLog[] = [];
  for (const habit of habits) {
    checkAccount(owner);
    for (const row of await api.habitLogs(habit.id)) habitLogs.push(row);
  }
  checkAccount(owner);
  const snapshot = {
    profile, projects, sections, tags, tasks, task_tags: taskTags, task_completions: completions,
    habits, habit_logs: habitLogs, focus_sessions: focusSessions,
  };
  assertOwner(owner, snapshot);
  return snapshot;
}

async function deviceData(owner: string): Promise<Record<string, string>> {
  checkAccount(owner);
  const keys = (await recordDisk.getAllKeys()).filter(isDeviceStoreKey);
  const pairs = await recordDisk.multiGet(keys, true);
  const pair = await accessWorkoutPair(owner);
  const workouts = exportWorkouts(pair.workouts);
  const programs = exportPrograms(pair.programs);
  const skin = exportSkin(await accessSkin(owner));
  const growth = exportPages(await accessGrowth(owner));
  const planning = exportPlanning(await accessPlanning(owner));
  const planningExtras = exportPlanningExtras(await accessPlanningExtras(owner));
  const planningDrafts = exportPlanningDrafts(await accessPlanningDrafts(owner));
  const steps = exportSteps(await accessSteps(owner));
  if (stepProtection(owner)?.size) throw new Error(stepCopy.load);
  const reading = exportReading(await accessReading(owner));
  checkAccount(owner);
  return { ...Object.fromEntries(pairs.filter((pair): pair is [string, string] => pair[1] !== null)),
    ...growth, ...skin, ...workouts, ...programs, ...planning, ...planningExtras, ...planningDrafts, ...reading, ...steps };
}

export async function exportBackup(owner: string) {
  let remote: BackupServerData | null = null;
  let drained = false;
  if (onlineManager.isOnline()) {
    try {
      drained = await drainAccount(owner).catch(() => false);
      remote = await serverData(owner);
    } catch (error) {
      checkAccount(owner);
      if (!isUnreachable(error)) throw error;
    }
  }
  const cached = await offlineSnapshot(owner);
  const [device, list] = await Promise.all([deviceData(owner), exportWishes(owner)]);
  checkAccount(owner);
  const stepBook = await accessSteps(owner);
  const partial = !remote || !drained || [...stepBook.values()].some(row => row.pending);
  const backup = buildBackup(remote ? mergeSnapshots(remote, cached) : cached, device, appInfo(), new Date(), {
    owner, bucket: list.wishes, deletedIds: list.deletedIds, partial,
  });
  return { ...await saveFile(backup, () => checkAccount(owner)), partial };
}

export async function pickBackup(owner: string) {
  checkAccount(owner);
  const file = await pickFile();
  if (!file) return null;
  checkAccount(owner);
  if (owner !== file.owner) throw new Error('owner');
  assertOwner(owner, file.server);
  const [current, list, device] = await Promise.all([offlineSnapshot(owner), exportWishes(owner), deviceData(owner)]);
  checkAccount(owner);
  const known = new Set([...list.deletedIds, ...list.wishes.map(row => row.id)]);
  const newWishes = file.bucket.filter(row => !known.has(row.id)).length;
  const merged = mergeDevice(device, file.device);
  const changes = Object.keys(merged).length;
  const catalog = merged[catalogKey] ?? device[catalogKey];
  const rows = countRows(additions(current, remapBackup(current, file.server, catalog ? readSteps(catalogKey, JSON.parse(catalog)) : undefined)));
  const { tasks, habits, habit_logs, projects, task_completions, focus_sessions } = file.server;
  const diary = Object.keys(JSON.parse(file.device[diaryKey] ?? '{}')).length;
  const rewrites = countRewrites(parseRewriteMap(file.device[rewriteKey] ?? '{}'));
  const date = new Date(file.exported_at);
  const when = Number.isFinite(date.getTime()) ? date.toLocaleDateString('ko-KR') : '';
  const practices = fileSessionCount(file.device);
  const summary = [
    `DayFrame v${file.version} · ${when}${file.partial ? ' · 일부' : ''}`,
    `할 일 ${tasks.length} · 목록 ${projects.length} · 습관 ${habits.length}`,
    `생각일기 ${diary} · 우정잉 일기 ${rewrites}`,
    `완료 이력 ${task_completions.length} · 습관 기록 ${habit_logs.length} · 집중 ${focus_sessions.length}`,
    ...(Object.keys(file.device).some(key => isWorkoutKey(key) || isProgramBackupKey(key)) ? ['운동 기록 포함'] : []),
    ...(Object.keys(file.device).some(isStepKey) ? [stepCopy.included] : []),
    ...(file.device[skinKey] ? ['피부 루틴 포함'] : []),
    ...(practices ? [`연습 기록 ${practices}개`] : []),
    `버킷리스트 ${file.bucket.length}개 중 ${newWishes}개 추가 예정`,
    `그 외 새 자료 ${rows}개 · 설정과 기록 ${changes}묶음`,
  ].join('\n');
  return { file, summary };
}

async function restoreDevice(owner: string, incoming: BackupFile['device']) {
  const before = await deviceData(owner);
  const writes = Object.entries(mergeDevice(before, incoming));
  const planning = writes.filter(([key]) => isPlanningKey(key));
  if (planning.length) {
    checkAccount(owner);
    await accessPlanning(owner, book => planning.reduce((next, [key, raw]) => importPlanning(next, key, raw), book));
  }
  const extras = writes.filter(([key]) => isPlanningExtraKey(key) && !isPlanningDraftKey(key));
  if (extras.length) {
    checkAccount(owner);
    await accessPlanningExtras(owner, book => extras.reduce((next, [key, raw]) => importPlanningExtras(next, key, raw), book));
  }
  const drafts = writes.filter(([key]) => isPlanningDraftKey(key));
  if (drafts.length) {
    checkAccount(owner);
    // Only today's and later plans come back; past drafts are history and would only be uploaded again.
    const today = logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();
    await accessPlanningDrafts(owner, book => drafts.reduce((next, [key, raw]) => importPlanningDrafts(next, key, raw, today), book));
  }
  const workouts = writes.filter(([key]) => isWorkoutKey(key));
  if (workouts.length) {
    checkAccount(owner);
    await accessWorkouts(owner, book => workouts.reduce((next, [key]) => importWorkout(next, key, incoming[key]), book));
  }
  if (writes.some(([key]) => isProgramBackupKey(key))) {
    checkAccount(owner);
    await accessWorkoutPair(owner, pair => restoreProgramBackup(pair, incoming));
  }
  const skin = writes.filter(([key]) => isSkinKey(key));
  if (skin.length) {
    checkAccount(owner);
    await accessSkin(owner, book => skin.reduce((next, [key]) => importSkin(next, key, incoming[key]), book));
  }
  const growth = writes.filter(([key]) => isGrowthKey(key));
  if (growth.length) {
    checkAccount(owner);
    await accessGrowth(owner, book => growth.reduce((result, [key]) =>
      importPage(result, key, readPage(key, JSON.parse(incoming[key]))), book));
  }
  const reading = writes.filter(([key]) => isReadingKey(key));
  if (reading.length) {
    checkAccount(owner);
    await accessReading(owner, book => reading.reduce((next, [key, raw]) => importReading(next, key, raw), book));
  }
  for (const [key, raw] of writes) {
    if (isStepKey(key) || isGrowthKey(key) || isSkinKey(key) || isWorkoutKey(key) || isProgramBackupKey(key) || isPlanningKey(key) || isPlanningExtraKey(key) || isReadingKey(key)) continue;
    checkAccount(owner);
    const expected = before[key] ?? null;
    if (recordKeys.includes(key)) {
      await restoreRecord(owner, key, expected, raw);
    } else if (preferenceKeys.includes(key)) {
      await restorePreference(owner, key, expected, raw);
    } else {
      if (await recordDisk.getStrict(key) !== expected) throw new Error('changed');
      checkAccount(owner);
      await recordDisk.setItem(key, raw);
    }
  }
  checkAccount(owner);
  if (writes.length) await reloadAccountLocalStores();
  return writes.length;
}

/** The same path works without connectivity. Keep the file until every step succeeds.
 * Re-selecting it after interruption computes the remaining additions from disk. */
export async function restoreBackup(owner: string, file: BackupFile) {
  checkAccount(owner);
  if (owner !== file.owner) throw new Error('owner');
  assertOwner(owner, file.server);
  const entries = Object.entries(file.device).filter(([key]) => isStepKey(key));
  let stepChanges = 0;
  const book = await accessSteps(owner, book => {
    if (stepProtection(owner)?.has(catalogKey)) throw new Error(stepCopy.load);
    const next = importSteps(book, entries);
    stepChanges = entries.filter(([key]) => next.get(key) !== book.get(key)).length;
    return stepChanges ? next : book;
  });
  const current = await offlineSnapshot(owner);
  const catalog = book.get(catalogKey);
  const staged = await stageOffline(owner, remapBackup(current, file.server, catalog?.pending ?? catalog?.base));
  checkAccount(owner);
  const wishes = await importWishes(owner, file.bucket, file.deletedIds);
  const changes = await restoreDevice(owner, file.device) + stepChanges;
  return { added: staged.added + wishes.added + changes, changes };
}

export async function sendPending(owner: string) {
  const pending = await pendingRestore(owner);
  if (!pending) return { added: 0, failed: 0 };
  if (!onlineManager.isOnline()) throw new Error('offline');
  const current = await serverData(owner);
  if (!await drainAccount(owner)) throw new Error(stepCopy.load);
  const catalog = (await accessSteps(owner)).get(catalogKey);
  if (stepProtection(owner)?.has(catalogKey)) throw new Error(stepCopy.load);
  const result = await insertMissing(owner, remapBackup(current, pending, catalog?.pending ?? catalog?.base), current, backupApi(owner), () => checkAccount(owner));
  if (!result.failed) await clearPendingRestore(owner, pending);
  checkAccount(owner);
  void invalidateAppQueries();
  return result;
}
