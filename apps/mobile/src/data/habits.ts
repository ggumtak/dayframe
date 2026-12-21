import { onlineManager, useMutation, useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { cleanupDeletedHabit, relinkArchivedHabit } from '@/features/habits/habitMeta';
import { habitOrder, orderByIds } from '@/features/habits/habitOrder';
import { periodProgress, periodStart } from '@/features/habits/goal';
import { api, ApiFailure } from '@/lib/api';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';
import type { Habit, HabitInput, HabitLog, HabitLogStatus, HabitStats } from '@/lib/shared';

import { stepCopy } from '@/features/habitSteps/copy';
import { showHabitUndoToast } from '@/features/habits/undo';

import { sendStepLog, type StepLogIntent } from './stepLog';
import { claimedAccountId, hold, queryClient, settle } from './client';
import { availableHistory, historyFrom, inheritHistory, markHistory } from './habitHistory';
import { keys, writes } from './keys';
import { applyOptimisticHabitLog, applyOptimisticHabitStats } from './optimistic';

const scope = { id: 'dayframe-writes' };
const EMPTY_LOGS: HabitLog[] = [];
const EMPTY_HABITS: Habit[] = [];

const combineHabitLogs = (results: UseQueryResult<HabitLog[], Error>[]) =>
  results.map((result) => ({
    data: result.data, isPending: result.isPending,
    failed: result.isError || (result.isPaused && (!historyFrom(result.data) || result.failureCount > 0)),
    missing: result.data === undefined && (result.isError || result.isPaused),
    // An identical refetch still has to wake up the freeze effect when coverage becomes authoritative.
    ready: result.isSuccess && result.fetchStatus === 'idle' && !result.failureCount,
    updatedAt: result.dataUpdatedAt,
  }));
const combineHabitStats = (results: UseQueryResult<HabitStats, Error>[]) =>
  results.map((result) => result.data);

// The goal rules live in a pure module so every habit screen and its tests share them.
export { periodProgress, periodStart };

export type CreateHabitVars = HabitInput & { id: string };

queryClient.setMutationDefaults(writes.createHabit, {
  scope,
  mutationFn: async (vars: CreateHabitVars) => {
    try {
      return await api.createHabit(vars);
    } catch (error) {
      // The ID already exists when an earlier attempt reached the server but its reply was lost.
      if (!(error instanceof ApiFailure && error.status === 409)) throw error;
      const existing = (await api.habits()).find((habit) => habit.id === vars.id);
      if (!existing) throw error;
      return existing;
    }
  },
  onMutate: async (vars: CreateHabitVars) => {
    await hold(keys.habits);
    const startDate = vars.start_date ?? logicalToday(vars.timezone, getPersonalPrefs().dayStartHour).toString();
    const draft: Habit = {
      id: vars.id, user_id: '', created_at: new Date().toISOString(), name: vars.name, cadence: vars.cadence,
      target_count: vars.target_count ?? 1, timezone: vars.timezone,
      start_date: startDate, archived_at: null,
    };
    queryClient.setQueryData<Habit[]>(keys.habits, (habits) => [draft, ...(habits ?? []).filter((item) => item.id !== vars.id)]);
    const logs = queryClient.setQueryData<HabitLog[]>(keys.habitLogs(vars.id), []);
    if (logs) markHistory(logs, startDate); // A locally created habit may be checked before going online.
  },
  onSuccess: (habit: Habit) => {
    queryClient.setQueryData<Habit[]>(keys.habits, (habits) => habits?.map((item) => (item.id === habit.id ? habit : item)));
  },
  onSettled: () => settle(keys.habits),
});

export interface UpdateHabitVars { id: string; name?: string; archive?: boolean }

queryClient.setMutationDefaults(writes.updateHabit, {
  scope,
  mutationFn: ({ id, ...patch }: UpdateHabitVars) => api.updateHabit(id, patch),
  onMutate: async (vars: UpdateHabitVars) => {
    await hold(keys.habits);
    queryClient.setQueryData<Habit[]>(keys.habits, (habits) => habits?.map((habit) => (habit.id !== vars.id ? habit : {
      ...habit,
      name: vars.name ?? habit.name,
      archived_at: vars.archive === undefined ? habit.archived_at : vars.archive ? new Date().toISOString() : null,
    })));
  },
  onSettled: () => settle(keys.habits),
});

queryClient.setMutationDefaults(writes.deleteHabit, {
  scope,
  mutationFn: (id: string) => api.deleteHabit(id),
  onMutate: async (id: string) => {
    await hold(keys.habits);
    queryClient.setQueryData<Habit[]>(keys.habits, (habits) => habits?.filter((habit) => habit.id !== id));
  },
  onSettled: () => settle(keys.habits),
});

// Conditional writes use the serialized offline queue and their own key. A downgraded
// client cannot mistake an insert or a guarded undo for an ordinary manual edit.
queryClient.setMutationDefaults(writes.stepLog, {
  scope,
  meta: { silentError: true },
  mutationFn: async (intent: StepLogIntent) => {
    try { return await sendStepLog(api, intent); }
    catch (error) {
      if (error instanceof ApiFailure && (error.status === 404 || error.status === 405)) return null;
      throw error;
    }
  },
  onSettled: (_data, _error, vars: StepLogIntent) => settle(keys.habitLogs(vars.habitId), keys.habitStats(vars.habitId)),
});

export function queueStepLog(owner: string, habitId: string, date: string, message: string) {
  if (claimedAccountId() !== owner) return;
  const cache = queryClient.getMutationCache();
  const build = () => cache.build<Awaited<ReturnType<typeof sendStepLog>>, Error, StepLogIntent, unknown>(
    queryClient, { mutationKey: writes.stepLog });
  const intent: StepLogIntent = { owner, habitId, date, mode: 'insert' };
  const mutation = build();
  const result = mutation.execute(intent).catch(() => null);
  const undo = async () => {
    if (claimedAccountId() !== owner) return;
    intent.cancelled = true;
    if (mutation.state.isPaused) {
      // Remove the paused intent from persistence. An in-memory retry also sees cancelled.
      cache.remove(mutation);
      mutation.destroy();
      return;
    }
    const receipt = await result;
    if (claimedAccountId() !== owner) return;
    const deleted = receipt && typeof receipt === 'object'
      && await build().execute({ owner, habitId, date, mode: 'undo', receipt }).catch(() => false);
    if (!deleted && claimedAccountId() === owner) showToast(stepCopy.unchanged);
  };
  if (mutation.state.isPaused) showHabitUndoToast(stepCopy.pending, undo);
  else void result.then(receipt => {
    if (receipt && claimedAccountId() === owner) showHabitUndoToast(message, undo, true);
  });
}

/** Sets one day's total. A null status clears the day. */
export interface SetHabitLogVars { habitId: string; date: string; status: HabitLogStatus | null; count: number }

queryClient.setMutationDefaults(writes.setHabitLog, {
  scope,
  mutationFn: (vars: SetHabitLogVars) => (vars.status === null
    ? api.deleteHabitLog(vars.habitId, vars.date)
    : api.setHabitLog(vars.habitId, vars.date, { status: vars.status, count: vars.count })),
  onMutate: async (vars: SetHabitLogVars) => {
    // Update optimistic logs and stats synchronously BEFORE yielding to `hold(...)`, so rapid taps on multi-count
    // habits always read the already-incremented cache instead of dropping increments.
    const habit = queryClient.getQueryData<Habit[]>(keys.habits)?.find((item) => item.id === vars.habitId);
    // Cancellation reverts a fetching query synchronously. Cancel before writing, so that
    // the revert cannot erase the tap or its coverage while an offline refetch is paused.
    const held = hold(keys.habitLogs(vars.habitId), keys.habitStats(vars.habitId));
    const before = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(vars.habitId));
    if (!before) return held;
    const after = applyOptimisticHabitLog(before, vars);
    const stored = queryClient.setQueryData<HabitLog[]>(keys.habitLogs(vars.habitId), after);
    if (stored) inheritHistory(before, stored);
    if (habit) {
      const logicalDate = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
      // Nudge the streak right away across any dated stats query; the server's figures replace this once the write lands.
      queryClient.setQueriesData<HabitStats>({ queryKey: keys.habitStats(vars.habitId) }, (stats) =>
        applyOptimisticHabitStats(stats, habit, before, after, vars.date, logicalDate));
    }
    await held;
  },
  onSettled: (_data: unknown, _error: unknown, vars: SetHabitLogVars) =>
    settle(keys.habitLogs(vars.habitId), keys.habitStats(vars.habitId)),
});

export function habitHistory(id: string, date: string, automatic = false) {
  if (automatic && !onlineManager.isOnline()) return;
  return availableHistory(queryClient.getQueryState<HabitLog[]>(keys.habitLogs(id)), date, automatic);
}

export const retryHabitHistory = (id: string) => queryClient.fetchQuery({
  queryKey: keys.habitLogs(id), queryFn: () => api.habitLogs(id), staleTime: 0,
}).catch(() => undefined);

export function requireHabitHistory(id: string, date: string) {
  const logs = habitHistory(id, date);
  if (!logs) showToast('습관 기록을 확인할 수 없어요.', {
    actionLabel: '다시 시도', onAction: () => { void retryHabitHistory(id); },
  });
  return logs;
}

/** Read the proven cache at press time. The rendered count can be a frame behind a tap or retry. */
export function requireHabitDay(habit: Habit, date: string) {
  const logs = requireHabitHistory(habit.id, date);
  if (!logs) return;
  const todayLog = logs.find(log => log.log_date === date);
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const progress = habit.cadence === 'daily' ? todayCount : periodProgress(habit, logs, date, getPersonalPrefs().startOfWeek);
  return { todayLog, todayCount, progress };
}

// Detached actions (timer, assistant, routine) may have no mounted query.
export async function loadHabitHistory(id: string, date: string) {
  if (!habitHistory(id, date) && onlineManager.isOnline()) {
    await retryHabitHistory(id);
  }
  return habitHistory(id, date);
}

/** Every habit, in the owner's own order where they set one (습관 순서). */
export function useHabits() {
  const order = habitOrder.useValue();
  const select = useCallback((habits: Habit[]) => orderByIds(habits, order), [order]);
  return useQuery({ queryKey: keys.habits, queryFn: api.habits, select });
}
export const useHabitLogs = (id: string) => useQuery({ queryKey: keys.habitLogs(id), queryFn: () => api.habitLogs(id) });

export function useHabitStats(id: string) {
  const { dayStartHour } = usePersonalPrefs();
  const { data: habits } = useHabits();
  const zone = habits?.find((habit) => habit.id === id)?.timezone ?? deviceTimeZone();
  const through = useLogicalTodayKey(dayStartHour, zone);
  return useQuery({
    queryKey: keys.habitStats(id, through),
    queryFn: () => api.habitStats(id, through),
  });
}

/** Logs only (no stats) for listed habits; shares the `habitLogs` cache so routine/lock hooks avoid N extra stats queries. */
export function useHabitLogsMap(habits: Habit[], enabled = true) {
  const activeHabits = enabled ? habits : EMPTY_HABITS;
  const habitKey = activeHabits.map((habit) => habit.id).join('\0');
  const habitIds = useMemo(() => (habitKey ? habitKey.split('\0') : []), [habitKey]);
  const queries = useMemo(
    () => habitIds.map((id) => ({ queryKey: keys.habitLogs(id), queryFn: () => api.habitLogs(id) })),
    [habitIds],
  );
  const logs = useQueries({ queries, combine: combineHabitLogs });
  return useMemo(() => new Map(habitIds.map((id, index) => [id, {
    logs: logs[index]?.data ?? EMPTY_LOGS,
    logsPending: logs[index]?.isPending,
    logsFailed: logs[index]?.failed,
    logsMissing: logs[index]?.missing,
    logsReady: logs[index]?.ready,
  }])), [habitIds, logs]);
}

/** Bounded recent logs (e.g. last 14–35 entries) for review/summary views that do not need multi-year history. */
export function useRecentHabitLogs(habits: Habit[], limit = 30, enabled = true) {
  const activeHabits = enabled ? habits : EMPTY_HABITS;
  const habitKey = activeHabits.map((habit) => habit.id).join('\0');
  const habitIds = useMemo(() => (habitKey ? habitKey.split('\0') : []), [habitKey]);
  const queries = useMemo(
    () => habitIds.map((id) => ({
      queryKey: keys.recentHabitLogs(id, limit),
      queryFn: () => {
        const full = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(id));
        if (full) return full;
        return api.recentHabitLogs(id, limit);
      },
    })),
    [habitIds, limit],
  );
  const logs = useQueries({ queries, combine: combineHabitLogs });
  return useMemo(() => new Map(habitIds.map((id, index) => [id, {
    logs: logs[index]?.data ?? EMPTY_LOGS,
    logsPending: logs[index]?.isPending,
    logsFailed: logs[index]?.failed,
    logsMissing: logs[index]?.missing,
    logsReady: logs[index]?.ready,
  }])), [habitIds, logs]);
}

/** Logs and stats for every listed habit, fetched side by side with stable memoized Map references. */
export function useHabitDetails(habits: Habit[]) {
  const { dayStartHour } = usePersonalPrefs();
  const deviceToday = useLogicalTodayKey(dayStartHour);
  const deviceZone = deviceTimeZone();
  const habitKey = habits.map((habit) => `${habit.id}\x1f${habit.timezone}`).join('\0');
  const habitSpecs = useMemo(
    () => (habitKey ? habitKey.split('\0').map((entry) => {
      const [id, timezone] = entry.split('\x1f');
      return { id, timezone };
    }) : []),
    [habitKey],
  );
  const logQueries = useMemo(
    () => habitSpecs.map(({ id }) => ({ queryKey: keys.habitLogs(id), queryFn: () => api.habitLogs(id) })),
    [habitSpecs],
  );
  const statQueries = useMemo(
    () => habitSpecs.map(({ id, timezone }) => {
      const through = timezone === deviceZone ? deviceToday : logicalToday(timezone, dayStartHour).toString();
      return { queryKey: keys.habitStats(id, through), queryFn: () => api.habitStats(id, through) };
    }),
    [habitSpecs, deviceZone, deviceToday, dayStartHour],
  );
  const logs = useQueries({ queries: logQueries, combine: combineHabitLogs });
  const stats = useQueries({ queries: statQueries, combine: combineHabitStats });
  return useMemo(() => new Map(habitSpecs.map(({ id }, index) => [id, {
    logs: logs[index]?.data ?? EMPTY_LOGS,
    logsPending: logs[index]?.isPending,
    logsFailed: logs[index]?.failed,
    logsMissing: logs[index]?.missing,
    logsReady: logs[index]?.ready,
    stats: stats[index],
  }])), [habitSpecs, logs, stats]);
}

export function useHabitActions() {
  const { mutate: create } = useMutation<Habit, Error, CreateHabitVars>({ mutationKey: writes.createHabit });
  const { mutate: update } = useMutation<Habit, Error, UpdateHabitVars>({ mutationKey: writes.updateHabit });
  const { mutate: remove } = useMutation<void, Error, string>({ mutationKey: writes.deleteHabit });
  const { mutate: setLog } = useMutation<unknown, Error, SetHabitLogVars>({ mutationKey: writes.setHabitLog });
  return useMemo(() => ({
    // The start date uses logicalToday so a habit created after midnight (before dayStartHour) appears on Today right away.
    create: (input: HabitInput) => {
      const id = uuid();
      create({
        ...input, id, start_date: input.start_date ?? logicalToday(input.timezone, getPersonalPrefs().dayStartHour).toString(),
      });
      return id;
    },
    rename: (id: string, name: string) => update({ id, name }),
    archive: (id: string) => {
      const all = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
      const live = new Set(all.filter((habit) => !habit.archived_at && habit.id !== id).map((habit) => habit.id));
      relinkArchivedHabit(id, all.map((habit) => habit.id), live);
      update({ id, archive: true });
    },
    unarchive: (id: string) => update({ id, archive: false }),
    remove: (id: string) => {
      const all = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
      cleanupDeletedHabit(id, all.map((habit) => habit.id));
      remove(id);
    },
    setLog: (vars: SetHabitLogVars, _continueChain = false) => {
      void _continueChain;
      if (!requireHabitHistory(vars.habitId, vars.date)) return false;
      setLog(vars);
      return true;
    },
  }), [create, update, remove, setLog]);
}
