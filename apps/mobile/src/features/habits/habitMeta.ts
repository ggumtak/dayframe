import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { useSyncExternalStore } from 'react';

import type { Priority } from '@/lib/shared';
import type { IconName } from '@/components/ui';
import { type HabitDays, withoutHabitDay } from '@/features/dayType/model';
import { setHabitReminder } from '@/features/reminders/overrides';
import type { PomodoroStep } from '@/features/routineRun/durations';
import type { TaskLink } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import { habitKey, repositionInTodayOrder } from '@/features/tasks/todayOrder';
import { todayOrder } from '@/features/tasks/todayOrderStore';

import { WAKE } from './chain';
import { descendantIds, planHabitDelete, planUnarchiveHabit } from './deletePlan';
import { habitOrder } from './habitOrder';
import { habitTimeGroup } from './layout';

export type HabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';

/**
 * What this device remembers about a habit beyond what the server stores: when in the day it belongs, and
 * how it looks (an emoji on a colour, and a line to cheer oneself on). Every field is optional, so the
 * `{ timeOfDay }` objects saved by earlier versions still read as they are.
 */
export interface HabitMeta {
  priority?: Priority;
  timeOfDay?: HabitTimeOfDay;
  after?: string;
  /** The day kind(s) it belongs to: absent = every day, single DayKind, or array of DayKinds. */
  days?: HabitDays;
  /** 요일 지정: ISO weekdays 1 (월) to 7 (일) it belongs to; absent means every weekday (dayType/model normalizeWeekdays). */
  weekdays?: number[];
  /** Routine runs: the app to open (package and the name it was picked under) and its length in minutes. */
  app?: string;
  appLabel?: string;
  /** Absent: it lasts until the owner marks it done. */
  minutes?: number;
  /**
   * Run as a 뽀모도로 instead of `minutes`: focus and break minutes, and focus rounds (absent: until 완료). An older
   * version of the app does not know it, sees no `minutes` and runs the routine until 완료.
   */
  pomodoro?: PomodoroStep;
  emoji?: string;
  color?: string;
  quote?: string;
}

export const HABIT_TIME_GROUPS: { key: HabitTimeOfDay; label: string; icon: IconName }[] = [
  { key: 'morning', label: '아침', icon: 'sunrise' },
  { key: 'afternoon', label: '오후', icon: 'sun' },
  { key: 'evening', label: '저녁', icon: 'moon' },
  { key: 'anytime', label: '언제든', icon: 'clock' },
];

type PendingOp =
  | { kind: 'patch'; habitId: string; patch: Partial<HabitMeta> }
  | { kind: 'delete'; habitId: string }
  | { kind: 'cleanupDeleted'; habitId: string; knownIds?: string[] }
  | { kind: 'relinkUnarchived'; habitId: string; liveIds: string[] };

const KEY = 'dayframe-habit-meta-v1';
let cache: Record<string, HabitMeta> = {};
let loaded = false;
let hydrated = false;
let dirtyBeforeHydrate = false;
const pendingOps: PendingOp[] = [];
const listeners = new Set<() => void>();

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

function safeParseMeta(raw: string | null): Record<string, HabitMeta> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, HabitMeta>)
      : {};
  } catch {
    return {};
  }
}

function notify() {
  listeners.forEach((listener) => listener());
}

function save() {
  if (!hydrated) {
    dirtyBeforeHydrate = true;
    return;
  }
  recordStorage.setItem(KEY, JSON.stringify(cache)).catch(() => {});
}

function applyPatchToCache(habitId: string, patch: Partial<HabitMeta>): {
  prevMeta: HabitMeta | undefined;
  prevGroup: HabitTimeOfDay;
  nextGroup: HabitTimeOfDay;
  descendants: string[];
  touchesPlacement: boolean;
} {
  const prevMeta = cache[habitId];
  const touchesPlacement = 'after' in patch || 'timeOfDay' in patch;
  const prevGroup = touchesPlacement
    ? habitTimeGroup(habitId, (id) => cache[id], new Set(Object.keys(cache)))
    : 'anytime';

  const merged: Record<string, unknown> = { ...prevMeta };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete merged[key];
    else merged[key] = value;
  }

  const nextCache: Record<string, HabitMeta> = { ...cache, [habitId]: merged as HabitMeta };
  let descendants: string[] = [];
  let nextGroup: HabitTimeOfDay = prevGroup;

  if (touchesPlacement) {
    nextGroup = habitTimeGroup(habitId, (id) => nextCache[id], new Set(Object.keys(nextCache)));
    if (merged.after) {
      nextCache[habitId] = { ...(merged as HabitMeta), timeOfDay: nextGroup };
    }
    descendants = descendantIds(habitId, nextCache);
    for (const descId of descendants) {
      const current = nextCache[descId];
      if (current && current.timeOfDay !== nextGroup) {
        nextCache[descId] = { ...current, timeOfDay: nextGroup };
      }
    }
  }

  cache = nextCache;
  return { prevMeta, prevGroup, nextGroup, descendants, touchesPlacement };
}

function applyDeleteToCache(habitId: string): boolean {
  if (!(habitId in cache)) return false;
  const next = { ...cache };
  delete next[habitId];
  cache = next;
  return true;
}

function applyCleanupDeletedToCache(habitId: string, knownIds?: Iterable<string>): void {
  const knownList = knownIds ? [...knownIds] : undefined;
  const updates = planHabitDelete(habitId, cache, knownList);
  for (const [followerId, patch] of Object.entries(updates)) {
    applyPatchToCache(followerId, patch);
  }
  applyDeleteToCache(habitId);
  // Sweep any remaining dangling `after` reference still pointing at the deleted habit (or another missing id).
  const liveAfterDelete = knownList ? new Set(knownList.filter((id) => id !== habitId)) : null;
  for (const [id, meta] of Object.entries(cache)) {
    if (!meta?.after || meta.after === WAKE) continue;
    if (meta.after === habitId || (liveAfterDelete && !liveAfterDelete.has(meta.after) && !(meta.after in cache))) {
      const fallbackGroup = habitTimeGroup(id, (key) => cache[key], liveAfterDelete ?? new Set(Object.keys(cache)));
      applyPatchToCache(id, { after: undefined, timeOfDay: fallbackGroup });
    }
  }
}

function applyRelinkUnarchivedToCache(habitId: string, liveIds: ReadonlySet<string>): boolean {
  const patch = planUnarchiveHabit(habitId, cache, liveIds);
  if (!patch) return false;
  applyPatchToCache(habitId, patch);
  return true;
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  recordStorage.getItem(KEY)
    .then((raw) => {
      if (hydrated) return;
      hydrated = true;
      const stored = safeParseMeta(raw);
      if (pendingOps.length > 0 || dirtyBeforeHydrate) {
        cache = { ...stored };
        const ops = pendingOps.splice(0, pendingOps.length);
        for (const op of ops) {
          if (op.kind === 'patch') applyPatchToCache(op.habitId, op.patch);
          else if (op.kind === 'delete') applyDeleteToCache(op.habitId);
          else if (op.kind === 'cleanupDeleted') applyCleanupDeletedToCache(op.habitId, op.knownIds);
          else if (op.kind === 'relinkUnarchived') applyRelinkUnarchivedToCache(op.habitId, new Set(op.liveIds));
        }
        dirtyBeforeHydrate = false;
        notify();
        save();
        return;
      }
      if (raw) {
        cache = stored;
      }
      notify();
    })
    .catch(() => {
      if (hydrated) return;
      hydrated = true;
      pendingOps.length = 0;
      if (dirtyBeforeHydrate) {
        dirtyBeforeHydrate = false;
        save();
      }
      notify();
    });
}

onRecordChange(KEY, raw => {
  loaded = true;
  hydrated = true;
  dirtyBeforeHydrate = false;
  pendingOps.length = 0;
  cache = safeParseMeta(raw);
  notify();
});

/**
 * Merges `patch` into what is stored for the habit, so setting the time of day keeps its emoji and colour.
 * A field given as an empty string, empty array, or undefined is removed.
 * When `after` or `timeOfDay` is updated, propagates the resolved `timeOfDay` down the descendant subtree and
 * synchronizes `todayOrder` so chained or moved habits never stay trapped behind an old routine.
 */
export function setHabitMeta(habitId: string, patch: Partial<HabitMeta>): void {
  ensureLoaded();
  if (!hydrated) pendingOps.push({ kind: 'patch', habitId, patch });
  const { prevMeta, prevGroup, nextGroup, descendants, touchesPlacement } = applyPatchToCache(habitId, patch);

  notify();
  save();

  if (touchesPlacement) {
    const subtreeKeys = descendants.map(habitKey);
    const nextAfter = typeof cache[habitId]?.after === 'string' ? cache[habitId].after : undefined;
    const afterChanged = 'after' in patch && nextAfter !== prevMeta?.after;
    const timeChanged = 'timeOfDay' in patch && nextGroup !== prevGroup;
    if ('after' in patch && patch.after && patch.after !== WAKE) {
      const parentKey = habitKey(patch.after);
      todayOrder.set((order) => {
        const next = repositionInTodayOrder(order, habitKey(habitId), parentKey, subtreeKeys);
        return sameList(order, next) ? order : next;
      });
    } else if (afterChanged || timeChanged) {
      todayOrder.set((order) => {
        const next = repositionInTodayOrder(order, habitKey(habitId), null, subtreeKeys);
        return sameList(order, next) ? order : next;
      });
    }
  }
}

export function deleteHabitMeta(habitId: string): void {
  ensureLoaded();
  if (!hydrated) {
    pendingOps.push({ kind: 'delete', habitId });
    dirtyBeforeHydrate = true;
  }
  if (!applyDeleteToCache(habitId)) return;
  notify();
  save();
}

/**
 * Cleans up every local record referencing a habit being deleted: re-links followers (and refreshes descendant
 * `timeOfDay`), sweeps any dangling `after` references, removes its meta, reminder, `habitOrder` entry,
 * `todayOrder` slot, and any `taskLinks` pointing at it.
 */
export function cleanupDeletedHabit(habitId: string, knownIds?: Iterable<string>): void {
  ensureLoaded();
  const knownList = knownIds ? [...knownIds] : undefined;
  if (!hydrated) {
    pendingOps.push({ kind: 'cleanupDeleted', habitId, knownIds: knownList });
    dirtyBeforeHydrate = true;
  }
  applyCleanupDeletedToCache(habitId, knownList);
  notify();
  save();
  setHabitReminder(habitId, null);
  habitOrder.set((order) => (order.includes(habitId) ? order.filter((id) => id !== habitId) : order));
  const key = habitKey(habitId);
  todayOrder.set((order) => (order.includes(key) ? order.filter((item) => item !== key) : order));
  taskLinks.set((links) => {
    let changed = false;
    const next: Record<string, TaskLink> = {};
    for (const [taskId, link] of Object.entries(links)) {
      if (link.kind === 'habit' && link.id === habitId) {
        changed = true;
        continue;
      }
      next[taskId] = link;
    }
    return changed ? next : links;
  });
}

/**
 * Re-links live followers when a habit is archived without deleting the archived habit's own stored meta,
 * so live habits never remain pointing at an archived parent in a broken state.
 */
export function relinkArchivedHabit(habitId: string, knownIds?: Iterable<string>, liveIds?: ReadonlySet<string>): void {
  const current = getHabitMetaMap();
  const updates = planHabitDelete(habitId, current, knownIds);
  for (const [followerId, patch] of Object.entries(updates)) {
    if (!liveIds || liveIds.has(followerId)) {
      setHabitMeta(followerId, patch);
    }
  }
}

/**
 * Repairs a habit's stored `after` link when it is unarchived so it never restores pointing at a deleted,
 * still-archived, or cyclic parent habit.
 */
export function relinkUnarchivedHabit(habitId: string, liveIds: ReadonlySet<string>): void {
  ensureLoaded();
  if (!hydrated) {
    pendingOps.push({ kind: 'relinkUnarchived', habitId, liveIds: [...liveIds] });
    dirtyBeforeHydrate = true;
  }
  if (!applyRelinkUnarchivedToCache(habitId, liveIds)) return;
  notify();
  save();
}

/** Removes a deleted day category from every habit's `days` (falling back to everyday when none remain). */
export function clearHabitDayKind(kindId: string): void {
  ensureLoaded();
  for (const [habitId, meta] of Object.entries(cache)) {
    if (!meta?.days) continue;
    const next = withoutHabitDay(meta.days, kindId);
    if (next !== meta.days) {
      setHabitMeta(habitId, { days: next });
    }
  }
}

export function getHabitMetaMap(): Record<string, HabitMeta> {
  ensureLoaded();
  return cache;
}

const subscribeHabitMeta = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const getHabitMetaSnapshot = () => cache;
const getHabitMetaHydrated = () => hydrated;

export function useHabitMetaMap(): Record<string, HabitMeta> {
  ensureLoaded();
  return useSyncExternalStore(subscribeHabitMeta, getHabitMetaSnapshot, getHabitMetaSnapshot);
}

export function useHabitMetaHydrated(): boolean {
  ensureLoaded();
  return useSyncExternalStore(subscribeHabitMeta, getHabitMetaHydrated, getHabitMetaHydrated);
}
