import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { closeRefused, endRefused } from '@/features/focus/refused';
import { EMPTY_SESSION_MOD, focusSessionModReady, STOPWATCH_MAX_SECONDS } from '@/features/focus/prefs';
import { staleFocusFinish } from '@/features/widget/items';
import { accountInsert, api, ApiFailure } from '@/lib/api';
import { isPermanentFailure } from '@/lib/apiErrors';
import { uuid } from '@/lib/ids';
import type { FocusSession } from '@/lib/shared';

import { claimedAccountId, hold, queryClient, settle } from './client';
import { keys, writes } from './keys';

const scope = { id: 'dayframe-writes' };
const editSessions = (edit: (sessions: FocusSession[]) => FocusSession[]) =>
  queryClient.setQueryData<FocusSession[]>(keys.focus, (sessions) => edit(sessions ?? []));

export interface StartFocusVars {
  id: string;
  started_at: string;
  planned_seconds: number;
  task_id?: string | null;
  habit_id?: string | null;
}

/** A tap can land after mutate() but before onMutate publishes its optimistic session.
 * Once published, the local status wins even when the start is still queued offline. */
export function hasUnpublishedStart(sessions: readonly FocusSession[], taskOnly = false) {
  return queryClient.isMutating({
    mutationKey: writes.startFocus,
    predicate: mutation => {
      const vars = mutation.state.variables as StartFocusVars;
      return (!taskOnly || !!vars.task_id) && !sessions.some(s => s.id === vars.id);
    },
  }) > 0;
}

/**
 * Its task or habit was deleted elsewhere before this was sent. The minutes are kept without the link, as the server does
 * for a session whose task is deleted later.
 */
async function withoutDeadLink<T>(vars: StartFocusVars, send: (vars: StartFocusVars) => Promise<T>): Promise<T> {
  try {
    return await send(vars);
  } catch (error) {
    if (!(error instanceof ApiFailure && error.code === 'INVALID_REFERENCE') || !(vars.task_id || vars.habit_id)) throw error;
    return send({ ...vars, task_id: null, habit_id: null });
  }
}

/** Saves a session that is already over, whatever runs on another device meanwhile. Sent again, it changes nothing. */
const saveEnded = (started: StartFocusVars, status: 'completed' | 'cancelled', ended_at: string) => {
  const user_id = claimedAccountId();
  if (!user_id) throw new ApiFailure(401, 'UNAUTHORIZED', 'No session');
  return withoutDeadLink(started, async (vars) => {
    const row: FocusSession = {
      id: vars.id, user_id, created_at: vars.started_at, task_id: vars.task_id ?? null, habit_id: vars.habit_id ?? null,
      started_at: vars.started_at, ended_at, planned_seconds: vars.planned_seconds, status,
    };
    try {
      await accountInsert(user_id, 'focus_sessions', row);
    } catch (error) {
      if (!(error instanceof ApiFailure && error.status === 409)) throw error;
    }
    return row;
  });
};

/** Ends a session left running past its time, which only a device that is on does by itself. False while it still has time. */
async function closeOver(open: FocusSession): Promise<boolean> {
  if (open.planned_seconds === STOPWATCH_MAX_SECONDS) return false;
  const mod = await focusSessionModReady();
  const own = mod.id === open.id ? mod : EMPTY_SESSION_MOD;
  const over = staleFocusFinish({ id: open.id, startedAt: open.started_at, plannedSeconds: open.planned_seconds + own.extraSeconds }, own, Date.now());
  if (!over) return false;
  try {
    await api.finishFocus(open.id, { status: over.status, ended_at: new Date(over.endedAt).toISOString() });
  } catch (error) {
    // Ended or deleted meanwhile.
    if (!isPermanentFailure(error) || (error as ApiFailure).status === 401) throw error;
  }
  return true;
}

/** The server holds one running session. Refused for another device's, one begun offline is saved whole instead. */
async function startOrSave(vars: StartFocusVars): Promise<FocusSession> {
  const send = () => withoutDeadLink(vars, api.startFocus);
  const conflict = (error: unknown): ApiFailure => {
    if (error instanceof ApiFailure && error.status === 409) return error;
    throw error;
  };
  let refusal: ApiFailure;
  try { return await send(); } catch (error) { refusal = conflict(error); }
  const sessions = await api.focusSessions();
  // The ID already exists when an earlier attempt reached the server but its reply was lost.
  const existing = sessions.find((session) => session.id === vars.id);
  if (existing) return existing;
  // Over already: its end waits in the queue behind this start, and will find the same end saved.
  const ended = queryClient.getMutationCache().findAll({ mutationKey: writes.finishFocus, status: 'pending' })
    .map((mutation) => mutation.state.variables as FinishFocusVars).find((item) => item.id === vars.id);
  if (ended) return saveEnded(vars, ended.status, ended.ended_at);
  const open = sessions.find((session) => session.status === 'running');
  if (!open || await closeOver(open)) {
    try { return await send(); } catch (error) { refusal = conflict(error); }
  }
  const here = queryClient.getQueryData<FocusSession[]>(keys.focus)?.find((session) => session.id === vars.id);
  const ended_at = here?.status === 'running' ? await endRefused(vars) : null;
  if (!ended_at) throw refusal;
  const saved = await saveEnded(vars, 'completed', ended_at);
  await closeRefused(vars, ended_at);
  return saved;
}

queryClient.setMutationDefaults(writes.startFocus, {
  scope,
  mutationFn: startOrSave,
  onMutate: async (vars: StartFocusVars) => {
    await hold(keys.focus);
    const draft: FocusSession = {
      id: vars.id, user_id: '', created_at: vars.started_at, task_id: vars.task_id ?? null, habit_id: vars.habit_id ?? null,
      started_at: vars.started_at, ended_at: null, planned_seconds: vars.planned_seconds, status: 'running',
    };
    editSessions((sessions) => [draft, ...sessions.filter((session) => session.id !== vars.id)]);
  },
  // A fast check-off can finish this session before its start request returns.
  onSuccess: (session: FocusSession) => editSessions((sessions) => sessions.map((item) =>
    item.id === session.id && item.status === 'running' ? session : item)),
  onSettled: () => settle(keys.focus),
});

export interface FinishFocusVars { id: string; status: 'completed' | 'cancelled'; ended_at: string }

queryClient.setMutationDefaults(writes.finishFocus, {
  scope,
  mutationFn: ({ id, ...input }: FinishFocusVars) => api.finishFocus(id, input),
  onMutate: async (vars: FinishFocusVars) => {
    await hold(keys.focus);
    editSessions((sessions) => sessions.map((session) => (session.id === vars.id
      ? { ...session, status: vars.status, ended_at: vars.ended_at } : session)));
  },
  onSettled: () => settle(keys.focus),
});

queryClient.setMutationDefaults(writes.deleteFocus, {
  scope,
  mutationFn: (id: string) => api.deleteFocus(id),
  onMutate: async (id: string) => {
    await hold(keys.focus);
    queryClient.setQueryData<FocusSession[]>(keys.focus, (sessions) => sessions?.filter((session) => session.id !== id));
  },
  onSettled: () => settle(keys.focus),
});

const FOCUS_WINDOW_MS = 90 * 86_400_000;
const fetchRecentFocusSessions = () =>
  api.recentFocusSessions(new Date(Date.now() - FOCUS_WINDOW_MS).toISOString(), 400);

export const useFocusSessions = (select?: (sessions: FocusSession[]) => FocusSession[]) =>
  useQuery({ queryKey: keys.focus, queryFn: fetchRecentFocusSessions, select, notifyOnChangeProps: select ? ['data'] : undefined });

export function useFocusActions() {
  const { mutate: start } = useMutation<FocusSession, Error, StartFocusVars>({ mutationKey: writes.startFocus });
  const { mutate: finish } = useMutation<FocusSession, Error, FinishFocusVars>({ mutationKey: writes.finishFocus });
  return useMemo(() => ({
    start: (vars: Omit<StartFocusVars, 'id' | 'started_at'> & { id?: string }) =>
      start({ ...vars, id: vars.id ?? uuid(), started_at: new Date().toISOString() }),
    finish,
  }), [start, finish]);
}

/** Removes a focus record, such as a test round, from the timeline and the day's totals. */
export function useDeleteFocus() {
  return useMutation<void, Error, string>({ mutationKey: writes.deleteFocus, scope });
}
