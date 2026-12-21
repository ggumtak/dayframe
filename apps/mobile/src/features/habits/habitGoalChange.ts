import { catalogKey, stepIndex } from '../../../../../packages/shared/habitSteps';
import { stepCopy } from '../habitSteps/copy';
import { migrate, type Migration, readMigration } from '../habitSteps/migration';
import { editStep, migrationPrefix } from '../habitSteps/state';
import { drainAccount } from '../sync/assistantSave';
import { recordDisk } from '../sync/disk';
import { accessSteps, stepProtection } from '../sync/storage';
import { getPersonalPrefs } from '../settings/prefsStore';
import { logicalToday } from '../../lib/dayMath';
import { showToast } from '../../lib/toast';
import { claimedAccountId, queryClient } from '@/data/client';
import { markHistory } from '@/data/habitHistory';
import { keys } from '@/data/keys';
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

async function runHabitGoalMigration(
  habit: Habit,
  cadence: HabitCadence,
  targetCount: number,
): Promise<HabitGoalChangeResult> {
  const oldId = habit.id;

  const owner = claimedAccountId();
  if (!owner || owner !== habit.user_id) throw new Error(stepCopy.migration);
  const guard = () => {
    if (claimedAccountId() !== owner) throw new Error(stepCopy.migration);
  };
  const key = migrationPrefix(owner) + oldId;
  const raw = await recordDisk.getStrict(key);
  const row: Migration = raw ? readMigration(raw, owner, oldId) : {
    v: 1, habit, cadence, target: targetCount, stage: 'create', to: uuid(), op: uuid(),
    date: logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString(),
  };
  if (row.cadence !== cadence || row.target !== targetCount) throw new Error(stepCopy.migration);
  const newId = row.to;
  const save = (state: Migration) => recordDisk.setItem(key, JSON.stringify(state));
  guard();
  if (!raw) await save(row);
  guard();
  const { target: finalHabit, logs: replayedLogs } = await migrate(row, {
    guard, save, clear: () => recordDisk.removeItem(key),
    habits: api.habits, logs: api.habitLogs, remove: api.deleteHabit,
    create: () => api.createHabit({ id: newId, cadence, target_count: targetCount,
      name: habit.name, timezone: habit.timezone, start_date: habit.start_date }),
    archive: () => api.updateHabit(newId, { archive: true }),
    replay: log => api.setHabitLog(newId, log.log_date, { status: log.status,
      count: log.status === 'completed' ? Math.max(1, Math.min(100, Math.round(log.count || 1))) : 0 }),
    async link() {
      await accessSteps(owner, book => editStep(book, oldId, row.date, { kind: 'link', to: newId }, row.op).next);
      await drainAccount(owner);
      const base = (await accessSteps(owner)).get(catalogKey)?.base;
      if (stepProtection(owner)?.has(catalogKey) || !base?.ops[row.op]) throw new Error(stepCopy.migration);
      if ((stepIndex(base).links.get(oldId)?.size ?? 0) > 1) {
        void queryClient.invalidateQueries({ queryKey: keys.habits });
        showToast(stepCopy.multiple, { tone: 'error' });
        throw new Error(stepCopy.multiple);
      }
    },
    remap: () => remapReferences(oldId, newId, guard),
  });
  guard();
  // Publish the replacement only after cleanup.
  await queryClient.cancelQueries({ queryKey: keys.habits });
  guard();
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
  void queryClient.invalidateQueries({ queryKey: keys.habits });
  void queryClient.invalidateQueries({ queryKey: keys.habitStats(newId) });

  return { id: newId, migrated: true };
}

/**
 * Resumably migrates a habit to a new `cadence` and/or `target_count` (which Postgres treats as immutable on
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

async function remapReferences(oldId: string, newId: string, guard: () => void) {
  // Ensure local synced stores are hydrated, then migrate every reference synchronously.
  // Trigger `habitMeta` hydration first so it completes ahead of the reload calls in `recordStorage`'s FIFO queue.
  getHabitMetaMap();
  const [, , , , reminders] = await Promise.all([
    habitOrder.reload(),
    todayOrder.reload(),
    taskLinks.reload(),
    pomodoroRotations.reload(),
    loadReminderOverrides(),
  ]);

  guard();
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
}

export async function resumeGoalChanges(owner: string) {
  const prefix = migrationPrefix(owner);
  for (const key of await recordDisk.getAllKeys()) {
    if (!key.startsWith(prefix) || claimedAccountId() !== owner) continue;
    const raw = await recordDisk.getStrict(key);
    if (!raw) continue;
    const row = readMigration(raw, owner, key.slice(prefix.length));
    if (!inFlight.has(row.habit.id) && claimedAccountId() === owner) {
      await changeHabitGoal(row.habit, { cadence: row.cadence, target_count: row.target });
    }
  }
}
