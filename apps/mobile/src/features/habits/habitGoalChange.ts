import { editStep } from '@/features/habitSteps/state';
import { changeSettings, settings } from '@/features/meditation/state';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessMeditation, accessSteps } from '@/features/sync/storage';
import { logicalToday } from '@/lib/dayMath';
import { queryClient, sendPendingWrites } from '@/data/client';
import { markHistory } from '@/data/habitHistory';
import { logLine, replaceHabit, type ReplaceHabitVars } from '@/data/habitReplace';
import { keys, writes } from '@/data/keys';
import { loadReminderOverrides, setHabitReminder } from '@/features/reminders/overrides';
import { pomodoroRotations } from '@/features/routineRun/rotations';
import type { TaskLink } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import { habitKey } from '@/features/tasks/todayOrder';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { api } from '@/lib/api';
import { uuid } from '@/lib/ids';
import type { Habit, HabitCadence, HabitLog } from '@/lib/shared';

import {
  clampTargetForCadence,
  remapHabitMetaForMigration,
  remapRotationsForMigration,
  remapTaskLinksForMigration,
  replaceIdInList,
} from './habitGoalChangeModel';
import { deleteHabitMeta, getHabitMetaMap, type HabitMeta, setHabitMeta } from './habitMeta';
import { habitOrder } from './habitOrder';

export { clampTargetForCadence };

export interface HabitGoalChangeInput {
  cadence: HabitCadence;
  target_count: number;
}

export interface HabitGoalChangeResult {
  id: string;
  migrated: boolean;
}

const REPLAY_CONCURRENCY = 5;
const SEND_WAIT_MS = 10_000;
const inFlight = new Map<string, Promise<HabitGoalChangeResult>>();

const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

function sameTaskLinks(a: Readonly<Record<string, TaskLink>>, b: Readonly<Record<string, TaskLink>>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    const left = a[key];
    const right = b[key];
    if (!right || left.kind !== right.kind || left.id !== right.id) return false;
  }
  return true;
}

/** Checks of this habit the server has not taken yet. Deleting the habit under them would lose them. */
const checksWaiting = (id: string) => queryClient.isMutating({
  mutationKey: writes.setHabitLog,
  predicate: (mutation) => (mutation.state.variables as { habitId?: string } | undefined)?.habitId === id,
}) > 0;

/** Deletes a copy that is not kept. Without a connection it waits in the write queue, so no second habit stays behind. */
async function discard(id: string): Promise<void> {
  try {
    await api.deleteHabit(id);
  } catch {
    const waiting = queryClient.getMutationCache().build<void, Error, string, unknown>(queryClient, {
      mutationKey: writes.deleteHabit, meta: { silentError: true },
    });
    void waiting.execute(id).catch(() => {});
  }
}

/** Lets go of the replaced habit now, or once there is a connection again. False while it still waits. */
async function finish(vars: ReplaceHabitVars): Promise<boolean> {
  try {
    await replaceHabit(vars);
    return true;
  } catch {
    const waiting = queryClient.getMutationCache().build<void, Error, ReplaceHabitVars, unknown>(queryClient, {
      mutationKey: writes.replaceHabit, meta: { silentError: true },
    });
    void waiting.execute(vars).catch(() => {});
    return false;
  }
}

const logsKey = (logs: readonly HabitLog[]) =>
  logs.map(logLine).sort().join('\n');

async function runHabitGoalMigration(
  habit: Habit,
  cadence: HabitCadence,
  targetCount: number,
): Promise<HabitGoalChangeResult> {
  const oldId = habit.id;

  if (checksWaiting(oldId)) {
    await sendPendingWrites(SEND_WAIT_MS);
    if (checksWaiting(oldId)) throw new Error('Habit checks are still waiting to be sent');
  }
  // A cached window may be partial. Never replace the old habit after a failed history read.
  const existingLogs = await api.habitLogs(oldId);

  const logsByDate = new Map<string, HabitLog>();
  for (const log of existingLogs) {
    if (!logsByDate.has(log.log_date)) logsByDate.set(log.log_date, log);
  }
  const logsToReplay = [...logsByDate.values()].sort((a, b) => a.log_date.localeCompare(b.log_date));

  // Step 2: Create replacement habit preserving name, timezone, and original start_date.
  const newId = uuid();
  const created = await api.createHabit({
    id: newId,
    name: habit.name,
    cadence,
    target_count: targetCount,
    timezone: habit.timezone,
    start_date: habit.start_date,
  }).catch(async (error: unknown) => {
    // It may have been made all the same: only the reply was lost.
    await discard(newId);
    throw error;
  });

  // Step 3: Replay every historical log onto `newId` with bounded concurrency; roll back `newId` on any error.
  const replayedLogs: HabitLog[] = [];
  let nextIndex = 0;
  let failed = false;
  let replayError: unknown;

  const worker = async () => {
    while (!failed) {
      const index = nextIndex;
      if (index >= logsToReplay.length) return;
      nextIndex += 1;
      const log = logsToReplay[index];
      try {
        const input = log.status === 'completed'
          ? { status: 'completed' as const, count: Math.max(1, Math.min(100, Math.round(log.count || 1))) }
          : { status: log.status, count: 0 };
        const saved = await api.setHabitLog(newId, log.log_date, input);
        replayedLogs.push(saved);
      } catch (error) {
        if (!failed) {
          failed = true;
          replayError = error;
        }
        return;
      }
    }
  };

  if (logsToReplay.length > 0) {
    const workerCount = Math.min(REPLAY_CONCURRENCY, logsToReplay.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  if (failed) {
    await discard(newId);
    throw replayError;
  }

  let finalHabit = created;
  if (habit.archived_at !== null) {
    try {
      finalHabit = await api.updateHabit(newId, { archive: true });
    } catch (error) {
      await discard(newId);
      throw error;
    }
  }

  replayedLogs.sort((a, b) => b.log_date.localeCompare(a.log_date));

  // Step 4: Ensure local synced stores are hydrated, then migrate every reference synchronously.
  // Trigger `habitMeta` hydration first so it completes ahead of the reload calls in `recordStorage`'s FIFO queue.
  getHabitMetaMap();
  const [, , , , reminders] = await Promise.all([
    habitOrder.reload(),
    todayOrder.reload(),
    taskLinks.reload(),
    pomodoroRotations.reload(),
    loadReminderOverrides(),
  ]);

  // The copy above can take a while for a long history. A check made meanwhile, here or on another device, would go
  // with the old habit: leave everything as it was and let the owner try again.
  try {
    const latest = await api.habitLogs(oldId);
    if (checksWaiting(oldId) || logsKey(latest) !== logsKey(existingLogs)) throw new Error('Habit was checked during the change');
  } catch (error) {
    await discard(newId);
    throw error;
  }

  // Snapshot `todayOrder` before mutating `habitMeta`, because `setHabitMeta` repositions `todayOrder` on placement fields.
  const prevTodayOrder = todayOrder.get();

  // 4a. habitMeta: seed `newId` and re-point followers & pomodoro subjects BEFORE deleting `oldId`.
  const prevMetaMap = getHabitMetaMap();
  const nextMetaMap = remapHabitMetaForMigration(prevMetaMap, oldId, newId);
  if (Object.prototype.hasOwnProperty.call(nextMetaMap, newId)) {
    setHabitMeta(newId, nextMetaMap[newId]);
  }
  for (const [otherId, prevMeta] of Object.entries(prevMetaMap)) {
    if (otherId === oldId || otherId === newId) continue;
    const nextMeta = nextMetaMap[otherId];
    if (!nextMeta || nextMeta === prevMeta) continue;
    const patch: Partial<HabitMeta> = {};
    if (nextMeta.after !== prevMeta.after) patch.after = nextMeta.after;
    if (nextMeta.pomodoro !== prevMeta.pomodoro) patch.pomodoro = nextMeta.pomodoro;
    if (Object.keys(patch).length > 0) setHabitMeta(otherId, patch);
  }
  deleteHabitMeta(oldId);

  // 4b. habitOrder
  habitOrder.set((order) => {
    const next = replaceIdInList(order, oldId, newId);
    return sameList(order, next) ? order : next;
  });

  // 4c. todayOrder (preserve exact slot from pre-meta snapshot, replacing `habit:<oldId>` in place)
  const nextTodayOrder = replaceIdInList(prevTodayOrder, habitKey(oldId), habitKey(newId));
  todayOrder.set((current) => (sameList(current, nextTodayOrder) ? current : nextTodayOrder));

  // 4d. taskLinks
  taskLinks.set((links) => {
    const next = remapTaskLinksForMigration(links, oldId, newId);
    return sameTaskLinks(links, next) ? links : next;
  });

  // 4e. pomodoroRotations
  pomodoroRotations.set((groups) => {
    const next = remapRotationsForMigration(groups, oldId, newId);
    return sameList(groups, next) ? groups : next;
  });

  // 4f. reminders
  const reminderTime = reminders.habits[oldId];
  if (reminderTime) {
    setHabitReminder(newId, reminderTime);
    setHabitReminder(oldId, null);
  }

  // A failed or uncertain local append leaves the old pages intact. Never retry the migration for it.
  try {
    const date = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
    await accessSteps(habit.user_id, book => editStep(book, oldId, date, { kind: 'link', to: newId }, uuid()).next);
  } catch {
    console.warn('[habitGoalChange] Could not verify checklist link');
  }

  // The habit a finished meditation checks in.
  try {
    await accessMeditation(habit.user_id, book => {
      const target = settings(book).completionTarget;
      return target.kind === 'habit' && target.id === oldId ? changeSettings(book, { completionTarget: { kind: 'habit', id: newId } }) : book;
    });
  } catch {
    console.warn('[habitGoalChange] Could not move the meditation target');
  }

  // Step 5: Delete the old habit on the server. A check made on it since the copy moves over first.
  const gone = await finish({ from: oldId, to: newId, copied: existingLogs.map(logLine) });

  // Step 6: Update & invalidate React Query caches.
  await queryClient.cancelQueries({ queryKey: keys.habits });
  queryClient.setQueryData<Habit[]>(keys.habits, (habits) => {
    const list = (habits ?? []).filter((item) => item.id !== newId);
    if (list.some((item) => item.id === oldId)) {
      return list.map((item) => (item.id === oldId ? finalHabit : item));
    }
    return [finalHabit, ...list];
  });
  const stored = queryClient.setQueryData<HabitLog[]>(keys.habitLogs(newId), replayedLogs);
  if (stored) markHistory(stored, finalHabit.start_date);
  void queryClient.invalidateQueries({ queryKey: keys.habitLogs(newId) });
  queryClient.removeQueries({ queryKey: keys.habitLogs(oldId) });
  queryClient.removeQueries({ queryKey: keys.habitStats(oldId) });
  // While its deletion waits, a reload would show the old habit beside the new one.
  if (gone) void queryClient.invalidateQueries({ queryKey: keys.habits });
  void queryClient.invalidateQueries({ queryKey: keys.habitStats(newId) });

  return { id: newId, migrated: true };
}

/**
 * Atomically migrates a habit to a new `cadence` and/or `target_count` (which Postgres treats as immutable on
 * existing rows) by creating a replacement habit with the original `start_date`, replaying every historical log
 * (rolling back the new habit on any failure), remapping all synced local references, deleting the previous habit,
 * and refreshing React Query caches.
 */
export async function changeHabitGoal(
  habit: Habit,
  next: HabitGoalChangeInput,
): Promise<HabitGoalChangeResult> {
  const clampedTarget = clampTargetForCadence(next.cadence, next.target_count);
  if (next.cadence === habit.cadence && clampedTarget === habit.target_count) {
    return { id: habit.id, migrated: false };
  }

  const existing = inFlight.get(habit.id);
  if (existing) return existing;

  const task = runHabitGoalMigration(habit, next.cadence, clampedTarget).finally(() => {
    inFlight.delete(habit.id);
  });
  inFlight.set(habit.id, task);
  return task;
}
