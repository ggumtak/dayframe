import { exportMeditation, importMeditation, meditationKey } from '@/features/meditation/state';
import { stepCopy } from '../habitSteps/copy';
import { exportSteps } from '../habitSteps/state';
import { drainAccount } from '../sync/assistantSave';
import { onlineManager } from '@tanstack/react-query';

import { claimedAccountId, invalidateAppQueries, queryClient } from '@/data/client';
import { exportWishes, importWishes } from '@/features/bucket/bucket';
import { countRewrites, parseRewriteMap } from '@/features/diary/rewrite';
import { readyDiary } from '@/features/diary/store';
import { appInfo } from '@/features/diagnostics/appInfo';
import { fileSessionCount } from '@/features/growth/journal';
import { isGrowthKey, readPage } from '@/features/growth/model';
import { exportPages, importPage } from '@/features/growth/state';
import * as noteCopy from '@/features/notes/copy';
import { exportNotes, importNotes, isNoteKey } from '@/features/notes/state';
import { flushWriters } from '@/features/notes/writer';
import { exportPlanningDrafts, importPlanningDrafts } from '@/features/planning/draft';
import { exportPlanningExtras, importPlanningExtras, isPlanningDraftKey, isPlanningExtraKey } from '@/features/planning/extras';
import { exportPlanning, importPlanning, isPlanningKey } from '@/features/planning/state';
import { exportEbooks, importEbook, isEbookKey } from '@/features/reading/ebook';
import { exportReading, importReading, isReadingKey } from '@/features/reading/state';
import { restorePreference } from '@/features/settings/accountPreferences';
import { preferenceKeys } from '@/features/settings/preferenceFields';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { exportWorkouts, importWorkout, isWorkoutKey } from '@/features/workout/state';
import { exportPrograms, isProgramBackupKey, restoreProgramBackup } from '@/features/workout/program/backup';
import { exportSkin, importSkin, isSkinKey, skinKey } from '@/features/skin/state';
import { recordDisk } from '@/features/sync/disk';
import { damagedLines, diaryKey, mistakeMemoKey, recordKeys, rewriteKey, unpack, weeklyMemoKey } from '@/features/sync/records';
import {
  accessNotes, notesProtection, accessEbooks, ebookProtection, accessSteps, stepProtection, accessGrowth, accessMeditation, accessPlanning, accessPlanningDrafts, accessPlanningExtras, accessReading, accessSkin, accessWorkoutPair, accessWorkouts,
  ownerKeys, recordStorage, restoreRecord, saveRecordEdits,
} from '@/features/sync/storage';
import { isUnreachable } from '@/lib/apiErrors';
import { backupApi } from '@/lib/backupApi';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { reloadAccountLocalStores } from '@/lib/localStore';
import type { HabitLog } from '@/lib/shared';

import { resolutionLinesKey } from '../../../../../packages/shared/resolutionLines';
import { feedbackDomain } from '../../../../../packages/shared/scheduleFeedback';
import { mergeDevice, planStepImport } from './device';
import { type BackupFile, type BackupServerData, buildBackup, isDeviceStoreKey } from './format';
import { clearPendingRestore, mergeSnapshots, offlineSnapshot, pendingRestore, stageOffline } from './offline';
import { additions, applyKindMetadata, assertOwner, countRows } from './offlineData';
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
  await flushWriters(owner);
  // What is still being typed, or failed to save, would be missing from the file without a word.
  const unsaved = await saveRecordEdits(owner);
  checkAccount(owner);
  // These live under their owner's key.
  const scoped = [...ownerKeys].filter(isDeviceStoreKey);
  const keys = (await recordDisk.getAllKeys()).filter(key => !scoped.includes(key) && isDeviceStoreKey(key));
  const pairs = await recordDisk.multiGet(keys, true);
  for (const key of scoped) pairs.push([key, await recordStorage.getItem(key)]);
  pairs.push(...unsaved.filter(([key]) => scoped.includes(key) || isDeviceStoreKey(key)));
  const pair = await accessWorkoutPair(owner);
  const workouts = exportWorkouts(pair.workouts);
  const programs = exportPrograms(pair.programs);
  const skin = exportSkin(await accessSkin(owner));
  const growth = exportPages(await accessGrowth(owner));
  const planning = exportPlanning(await accessPlanning(owner));
  const planningExtras = exportPlanningExtras(await accessPlanningExtras(owner));
  const planningDrafts = exportPlanningDrafts(await accessPlanningDrafts(owner));
  const steps = exportSteps(await accessSteps(owner));
  const reading = exportReading(await accessReading(owner));
  const meditation = exportMeditation(await accessMeditation(owner));
  const ebooks = exportEbooks(await accessEbooks(owner));
  const notes = exportNotes(await accessNotes(owner));
  checkAccount(owner);
  return { ...Object.fromEntries([...new Map(pairs)].filter((pair): pair is [string, string] => pair[1] !== null)),
    ...meditation, ...growth, ...skin, ...workouts, ...programs, ...planning, ...planningExtras, ...planningDrafts, ...reading, ...ebooks, ...notes, ...steps };
}

// The diary is asked by itself (`readyDiary`), day by day.
const writing = [rewriteKey, 'dayframe-mistake-notes-v1', mistakeMemoKey, weeklyMemoKey, feedbackDomain, resolutionLinesKey, 'dayframe-insights-v1'];

/** Whether any other writing on this device is broken or incomplete: such a row is left out of the file. */
async function writingLost(): Promise<boolean> {
  for (const key of writing) {
    try {
      const raw = await recordStorage.getWhole(key);
      if (raw !== null) JSON.parse(raw);
      if (Object.entries(unpack(key, raw)).some(([day, value]) => damagedLines(day, value))) return true;
    } catch {
      return true;
    }
  }
  return false;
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
  const incompleteSteps = !!stepProtection(owner)?.size;
  // A note or a diary day no one could read, or typed text the disk still refuses, is not in the file.
  const incompleteDiary = await readyDiary().then(diary => diary.unreadable.length > 0, () => true);
  const incompleteNotes = incompleteDiary || await writingLost() || !!notesProtection(owner)?.size || !await flushWriters(owner);
  const partial = incompleteSteps || incompleteNotes || !remote || !drained || [...stepBook.values()].some(row => row.pending);
  const snapshot = remote ? mergeSnapshots(remote, cached) : cached;
  if (remote) applyKindMetadata(queryClient, owner, snapshot);
  const backup = buildBackup(snapshot, device, appInfo(), new Date(), {
    owner, bucket: list.wishes, deletedIds: list.deletedIds, partial,
  });
  return { ...await saveFile(backup, () => checkAccount(owner)), partial, incompleteSteps, incompleteNotes };
}

export async function pickBackup(owner: string) {
  checkAccount(owner);
  const file = await pickFile();
  if (!file) return null;
  checkAccount(owner);
  if (owner !== file.owner) throw new Error('owner');
  assertOwner(owner, file.server);
  const [current, list, device] = await Promise.all([offlineSnapshot(owner, 'restore'), exportWishes(owner), deviceData(owner)]);
  checkAccount(owner);
  const known = new Set([...list.deletedIds, ...list.wishes.map(row => row.id)]);
  const newWishes = file.bucket.filter(row => !known.has(row.id)).length;
  const plan = planStepImport(await accessSteps(owner), file.device, stepProtection(owner), file.skippedSteps);
  const changes = Object.keys(mergeDevice(device, plan.device)).length + plan.changes;
  const rows = countRows(additions(current, file.server));
  const { tasks, habits, habit_logs, projects, task_completions, focus_sessions } = file.server;
  const diary = Object.keys(JSON.parse(file.device[diaryKey] ?? '{}')).length;
  const rewrites = countRewrites(parseRewriteMap(file.device[rewriteKey] ?? '{}'));
  const date = new Date(file.exported_at);
  const when = Number.isFinite(date.getTime()) ? date.toLocaleDateString('ko-KR') : '';
  const practices = fileSessionCount(file.device);
  const notes = Object.keys(file.device).filter(isNoteKey).length;
  const summary = [
    `DayFrame v${file.version} · ${when}${file.partial ? ' · 일부' : ''}`,
    `할 일 ${tasks.length} · 목록 ${projects.length} · 습관 ${habits.length}`,
    `관찰일기 ${diary} · 우정잉 일기 ${rewrites}`,
    `완료 기록 ${task_completions.length} · 습관 기록 ${habit_logs.length} · 집중 ${focus_sessions.length}`,
    ...(Object.keys(file.device).some(key => isWorkoutKey(key) || isProgramBackupKey(key)) ? ['운동 기록 포함'] : []),
    ...(plan.changes ? [stepCopy.included] : []),
    ...(plan.partial ? [stepCopy.partial] : []),
    ...(file.device[skinKey] ? ['피부 루틴 포함'] : []),
    ...(practices ? [`연습 기록 ${practices}개`] : []),
    ...(notes ? [noteCopy.backupLine(notes)] : []),
    ...(file.skippedNotes ? [noteCopy.backupPartial] : []),
    `버킷리스트 ${file.bucket.length}개 중 ${newWishes}개 추가 예정`,
    `그 외 새 데이터 ${rows}개 · 설정과 기록 ${changes}묶음`,
  ].join('\n');
  return { file, summary };
}

async function restoreDevice(owner: string, incoming: BackupFile['device']) {
  const before = await deviceData(owner);
  const writes = Object.entries(mergeDevice(before, incoming));
  for (const [key, raw] of writes) {
    if (key === meditationKey) await accessMeditation(owner, book => importMeditation(book, raw));
  }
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
  const ebooks = writes.filter(([key]) => isEbookKey(key) && !ebookProtection(owner)?.has(key));
  if (ebooks.length) {
    checkAccount(owner);
    await accessEbooks(owner, book => ebooks.reduce((next, [key, raw]) => importEbook(next, key, raw), book));
  }
  // Compared again with the notes as they are now, so one written in meanwhile is not replaced.
  const notes = writes.filter(([key]) => isNoteKey(key) && !notesProtection(owner)?.has(key)).map(([key]) => [key, incoming[key]] as const);
  let left = 0;
  if (notes.length) {
    checkAccount(owner);
    await accessNotes(owner, book => {
      const result = importNotes(book, notes);
      left = result.left;
      return result.book;
    });
  }
  const skippedNotes = left > 0 || Object.keys(incoming).some(key => isNoteKey(key) && notesProtection(owner)?.has(key));
  for (const [key, raw] of writes) {
    if (key === meditationKey || isNoteKey(key) || isGrowthKey(key) || isSkinKey(key) || isWorkoutKey(key) || isProgramBackupKey(key) || isPlanningKey(key) || isPlanningExtraKey(key) || isReadingKey(key) || isEbookKey(key)) continue;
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
  return { changes: writes.length, skippedNotes };
}

/** The same path works without connectivity. Keep the file until every step succeeds.
 * Re-selecting it after interruption computes the remaining additions from disk. */
export async function restoreBackup(owner: string, file: BackupFile) {
  const { audio, occupied } = await import('../meditation/transport');
  // A finished session waiting to be sent has its own evidence and never overwrites a restored row.
  if (occupied() || (audio.available && (await audio.call(owner, 'snapshot').catch(() => undefined))?.live)) throw Error('busy');
  checkAccount(owner);
  if (owner !== file.owner) throw new Error('owner');
  assertOwner(owner, file.server);
  const staged = await stageOffline(owner, file.server);
  checkAccount(owner);
  const wishes = await importWishes(owner, file.bucket, file.deletedIds);
  let plan!: ReturnType<typeof planStepImport>;
  await accessSteps(owner, book => {
    plan = planStepImport(book, file.device, stepProtection(owner), file.skippedSteps);
    return plan.book;
  });
  const device = await restoreDevice(owner, plan.device);
  const changes = device.changes + plan.changes;
  const warning = [plan.partial && stepCopy.partial, (file.skippedNotes || device.skippedNotes) && noteCopy.backupPartial].filter(Boolean).join(' ');
  return { added: staged.added + wishes.added + changes, changes, warning };
}

export async function sendPending(owner: string) {
  const pending = await pendingRestore(owner);
  if (!pending) return { added: 0, failed: 0 };
  if (!onlineManager.isOnline()) throw new Error('offline');
  const current = await serverData(owner);
  const result = await insertMissing(owner, pending, current, backupApi(owner), () => checkAccount(owner));
  if (!result.failed) await clearPendingRestore(owner, pending);
  checkAccount(owner);
  void invalidateAppQueries();
  return result;
}
