import type { HabitCadence } from '../../lib/shared.ts';
import type { PomodoroRotationGroup } from '../routineRun/rotationsModel.ts';
import type { TaskLink } from '../tasks/taskChain.ts';
import type { HabitMeta } from './habitMeta.ts';

/**
 * Pure reference-remapping and goal-clamping helpers for atomic habit cadence/target-count migrations.
 * Kept free of React Native and `@/` path aliases so `node --test` can execute and verify every edge case directly.
 */

export const DAILY_MAX_TARGET = 100;
export const WEEKLY_MAX_TARGET = 7;

/**
 * Clamps a habit's target count to a valid integer for `cadence`:
 * `1..7` for `'weekly'` and `1..100` for `'daily'` (matching server limits while supporting both UI steppers and AI).
 */
export function clampTargetForCadence(cadence: HabitCadence, target: number): number {
  const max = cadence === 'weekly' ? WEEKLY_MAX_TARGET : DAILY_MAX_TARGET;
  if (!Number.isFinite(target)) return target === Infinity ? max : 1;
  return Math.max(1, Math.min(max, Math.round(target)));
}

/**
 * Replaces `oldId` with `newId` in place inside an ordered list of ids (e.g. `habitOrder` or `todayOrder` keys),
 * deduplicating if `newId` was already present or `oldId` appeared more than once.
 */
export function replaceIdInList(ids: readonly string[], oldId: string, newId: string): string[] {
  const result: string[] = [];
  let sawNew = false;
  for (const id of ids) {
    const mapped = id === oldId ? newId : id;
    if (mapped === newId) {
      if (sawNew) continue;
      sawNew = true;
    }
    result.push(mapped);
  }
  return result;
}

function remapPomodoroSubjects(meta: HabitMeta, oldId: string, newId: string): HabitMeta {
  const subjects = meta.pomodoro?.subjects;
  if (!subjects?.some((subject) => subject.habitId === oldId)) return meta;
  return {
    ...meta,
    pomodoro: {
      ...meta.pomodoro!,
      subjects: subjects.map((subject) => (subject.habitId === oldId ? { ...subject, habitId: newId } : subject)),
    },
  };
}

/**
 * Produces the migrated `HabitMeta` map when `oldId` is replaced by `newId`:
 * - Moves `metaMap[oldId]` to `next[newId]` and removes `oldId` (breaking any corrupt self-loop `after === oldId`).
 * - Re-points every other habit whose `after === oldId` to `after: newId`.
 * - Re-points every `pomodoro.subjects` entry with `habitId === oldId` (across both other habits and the moved entry).
 */
export function remapHabitMetaForMigration(
  metaMap: Readonly<Record<string, HabitMeta>>,
  oldId: string,
  newId: string,
): Record<string, HabitMeta> {
  if (oldId === newId) return { ...metaMap };
  const next: Record<string, HabitMeta> = {};
  const hasOld = Object.prototype.hasOwnProperty.call(metaMap, oldId);

  for (const [id, meta] of Object.entries(metaMap)) {
    if (id === oldId) continue;
    if (id === newId && hasOld) continue;
    let updated = remapPomodoroSubjects(meta, oldId, newId);
    if (updated.after === oldId) {
      updated = { ...updated, after: newId };
    }
    next[id] = updated;
  }

  if (hasOld) {
    const oldMeta = metaMap[oldId];
    let moved = remapPomodoroSubjects(oldMeta, oldId, newId);
    if (moved.after === oldId) {
      moved = { ...moved };
      delete moved.after;
    } else if (moved === oldMeta) {
      moved = { ...oldMeta };
    }
    next[newId] = moved;
  }

  return next;
}

/** Re-points every task link waiting on habit `oldId` (`kind === 'habit'`) to `newId`, leaving task links untouched. */
export function remapTaskLinksForMigration(
  links: Readonly<Record<string, TaskLink>>,
  oldId: string,
  newId: string,
): Record<string, TaskLink> {
  const next: Record<string, TaskLink> = {};
  for (const [taskId, link] of Object.entries(links)) {
    if (link.kind === 'habit' && link.id === oldId) {
      next[taskId] = { kind: 'habit', id: newId };
    } else {
      next[taskId] = link;
    }
  }
  return next;
}

/** Re-points every saved Pomodoro rotation item referencing `oldId` to `newId`. */
export function remapRotationsForMigration(
  groups: readonly PomodoroRotationGroup[],
  oldId: string,
  newId: string,
): PomodoroRotationGroup[] {
  if (oldId === newId) return [...groups];
  return groups.map((group) => {
    if (!group.items.some((item) => item.habitId === oldId)) return group;
    return {
      ...group,
      items: group.items.map((item) => (item.habitId === oldId ? { ...item, habitId: newId } : item)),
    };
  });
}
