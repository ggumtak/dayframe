import { onlineManager } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { habitHistory, useHabitLogsMap, useHabits } from '@/data/habits';
import { useSession } from '@/data/session';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import {
  accessPlanningExtras, onRecordChange, planningExtrasProtection, planningExtrasSnapshot, retryPlanningExtras,
} from '@/features/sync/storage';
import { useLogicalTodayKey } from '@/lib/clock';
import type { Habit } from '@/lib/shared';

import {
  bindingConflict, boundHabitId, onBindingConflict, planningBindings, planningBindingsKey, planningExtrasPrefix,
  type PlanningBindings, unboundPlanning,
} from './extras';
import { pinnedPlanningIds } from './bindings';
import { resolvePlanningRole, type RoleState } from './settlement';

const NO_HABITS: Habit[] = [];
const NO_IDS: ReadonlySet<string> = new Set();

/**
 * The companion bindings record, read from disk even offline.
 * `bindings`: undefined while loading, null when unusable (quarantined by a newer version or unreadable),
 * otherwise the record (an absent record reads as two nulls).
 */
export function usePlanningExtras() {
  const { account } = useSession();
  const owner = account?.id ?? '';
  const subscribe = useCallback((notify: () => void) => onRecordChange(planningExtrasPrefix(owner), notify), [owner]);
  const read = useCallback(() => planningExtrasSnapshot(owner), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => {
    if (!owner) return;
    void accessPlanningExtras(owner).catch(() => setFailure(owner));
  }, [owner]);
  useEffect(() => { if (read() === undefined) load(); }, [read, load]);
  const blocked = !!book && !!planningExtrasProtection(owner)?.has(planningBindingsKey);
  const error = book === null || (!book && !!owner && failure === owner);
  const record = book ? planningBindings(book) : undefined;
  const bindings: PlanningBindings | null | undefined = error || blocked ? null : !book ? undefined
    : record ?? unboundPlanning;
  return {
    owner, book, bindings, configured: !!record, blocked, error,
    retry: () => { setFailure(''); retryPlanningExtras(owner); load(); },
  };
}

/**
 * The pinned planning habit ids (pinnedPlanningIds), for removing them from Today's ordinary habit list, the
 * routine planner and lock, and the widget. Stable identity while the ids are unchanged.
 */
export function usePlanningBoundIds(): ReadonlySet<string> {
  const { bindings } = usePlanningExtras();
  const { data: habits } = useHabits();
  const morning = boundHabitId(bindings ?? undefined, 'morning');
  const evening = boundHabitId(bindings ?? undefined, 'evening');
  const key = !morning && !evening ? '' : pinnedPlanningIds([morning, evening], habits).join('\n');
  return useMemo(() => key ? new Set(key.split('\n')) : NO_IDS, [key]);
}

/**
 * Every bound id, whatever its state, for the day-type freezes: a planning habit is never auto-frozen.
 * `ready` is false while the companion record is loading, so nothing is frozen on a guess.
 */
export function usePlanningRoleIds(): { ids: ReadonlySet<string>; ready: boolean } {
  const { bindings } = usePlanningExtras();
  const morning = boundHabitId(bindings ?? undefined, 'morning');
  const evening = boundHabitId(bindings ?? undefined, 'evening');
  const ready = bindings !== undefined;
  return useMemo(() => ({
    ready, ids: !morning && !evening ? NO_IDS : new Set([morning, evening].filter((id): id is string => !!id)),
  }), [ready, morning, evening]);
}

export type PlanningRoles = { owner: string; date: string; morning: RoleState; evening: RoleState };

/**
 * Both roles for the current logical day. At most two history queries, on the existing habit-log keys.
 * No stats query and no clock beyond the shared logical-day key.
 */
export function usePlanningRoles(): PlanningRoles {
  const { owner, bindings } = usePlanningExtras();
  const date = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const { data: habits } = useHabits();
  const morningId = boundHabitId(bindings ?? undefined, 'morning');
  const eveningId = boundHabitId(bindings ?? undefined, 'evening');
  const bound = useMemo(() => (habits ?? NO_HABITS).filter(habit => !habit.archived_at
    && (habit.id === morningId || habit.id === eveningId)), [habits, morningId, eveningId]);
  const logs = useHabitLogsMap(bound);
  return useMemo(() => {
    void logs;
    const history = (id: string) => habitHistory(id, date);
    // Offline keeps the persisted proof (3.6.0 behaviour); online a pending morning waits for a live read.
    const fresh = (id: string) => !onlineManager.isOnline() || !!habitHistory(id, date, true);
    return {
      owner, date,
      morning: resolvePlanningRole(bindings, 'morning', habits, history, date, fresh),
      evening: resolvePlanningRole(bindings, 'evening', habits, history, date, fresh),
    };
  }, [owner, date, bindings, habits, logs]);
}

/** Roles changed on two devices at once. Shown in settings until the owner picks again. */
export function useBindingConflict() {
  return useSyncExternalStore(onBindingConflict, bindingConflict, bindingConflict);
}
