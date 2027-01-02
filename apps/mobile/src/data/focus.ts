import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { closeRefused, endRefused, tellRefused } from '@/features/focus/refused';
import { EMPTY_SESSION_MOD, focusSessionModReady, STOPWATCH_MAX_SECONDS } from '@/features/focus/prefs';
import { staleFocusFinish } from '@/features/widget/items';
import { accountInsert, api, ApiFailure } from '@/lib/api';
import { isPermanentFailure } from '@/lib/apiErrors';
import { uuid } from '@/lib/ids';
import type { FocusSession } from '@/lib/shared';

import { type AccountWrite, accountWrite } from './accountWrite';
import { checkpointWrites, hold, queryClient, settle } from './client';
import { mayRereadFocus } from './focusRefetch';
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
  /** Written into the queued start itself when it was ended here for another device's session, so a retry or a restart saves this same end. */
  cut_at?: string;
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
const saveEnded = ({ owner, current }: AccountWrite, started: StartFocusVars, { status, ended_at }: FocusEnd) =>
  withoutDeadLink(started, async (vars) => {
    current();
    const row: FocusSession = {
      id: vars.id, user_id: owner, created_at: vars.started_at, task_id: vars.task_id ?? null, habit_id: vars.habit_id ?? null,
      started_at: vars.started_at, ended_at, planned_seconds: vars.planned_seconds, status,
    };
    try {
      await accountInsert(owner, 'focus_sessions', row);
    } catch (error) {
      if (!(error instanceof ApiFailure && error.status === 409)) throw error;
    }
    return row;
  });

/** Its device may have paused or extended a session, and what is known of that here may be old. Only one this long past its time is given up. */
const LEFT_BEHIND_MS = 3 * 3_600_000;

/** Ends a session left running past its time, which only a device that is on does by itself. False while it may still have time. */
async function closeOver({ api: account, current }: AccountWrite, open: FocusSession): Promise<boolean> {
  if (open.planned_seconds === STOPWATCH_MAX_SECONDS) return false;
  const mod = await focusSessionModReady();
  const pause = mod.id === open.id ? mod : EMPTY_SESSION_MOD;
  const plannedSeconds = open.planned_seconds + pause.extraSeconds;
  const over = staleFocusFinish({ id: open.id, startedAt: open.started_at, plannedSeconds }, pause, Date.now());
  // From when its time would have run out: the end of a paused one is the pause, long before that.
  const due = Date.parse(open.started_at) + plannedSeconds * 1000 + pause.pausedMs;
  if (!over || Date.now() - due < LEFT_BEHIND_MS) return false;
  current();
  try {
    await account.finishFocus(open.id, { status: over.status, ended_at: new Date(over.endedAt).toISOString() });
  } catch (error) {
    // Ended or deleted meanwhile.
    if (!isPermanentFailure(error) || (error as ApiFailure).status === 401) throw error;
  }
  return true;
}

type FocusEnd = Pick<FinishFocusVars, 'status' | 'ended_at'>;
const pendingWrites = (mutationKey: readonly unknown[]) =>
  queryClient.getMutationCache().findAll({ mutationKey, status: 'pending' }).map((mutation) => mutation.state.variables);

/** How the session ended on this device. Its end waits in the queue behind the start, and will find the same end saved. */
function endedHere(id: string): FocusEnd | undefined {
  const queued = (pendingWrites(writes.finishFocus) as FinishFocusVars[]).find((item) => item.id === id);
  if (queued) return queued;
  const here = queryClient.getQueryData<FocusSession[]>(keys.focus)?.find((session) => session.id === id);
  return here && here.status !== 'running' && here.ended_at ? { status: here.status, ended_at: here.ended_at } : undefined;
}

/** The server holds one running session. Refused for another device's, one begun offline is saved whole instead. */
async function startOrSave(vars: StartFocusVars): Promise<FocusSession> {
  const write = accountWrite();
  const { api: account, current } = write;
  // Ended here on an earlier try. Sent as a start, it would run again.
  if (vars.cut_at) {
    // The app may have been closed before this was done. The alerts may by now be those of another session.
    const another = queryClient.getQueryData<FocusSession[]>(keys.focus)?.some((session) => session.status === 'running' && session.id !== vars.id);
    await closeRefused(vars, vars.cut_at, another);
    return saveEnded(write, vars, { status: 'completed', ended_at: vars.cut_at });
  }
  const send = () => withoutDeadLink(vars, (input) => { current(); return account.startFocus(input); });
  const conflict = (error: unknown): ApiFailure => {
    if (error instanceof ApiFailure && error.status === 409) return error;
    throw error;
  };
  let refusal: ApiFailure;
  try { return await send(); } catch (error) { refusal = conflict(error); }
  current();
  const sessions = await account.focusSessions();
  current();
  // The ID already exists when an earlier attempt reached the server but its reply was lost.
  const existing = sessions.find((session) => session.id === vars.id);
  if (existing) return existing;
  const open = sessions.find((session) => session.status === 'running');
  if (!endedHere(vars.id) && (!open || await closeOver(write, open))) {
    try { return await send(); } catch (error) { refusal = conflict(error); }
  }
  const now = await endRefused(vars);
  current();
  const ended = endedHere(vars.id);
  if (ended) return saveEnded(write, vars, ended);
  // Gone from the list alone says nothing: any refresh leaves out what the server does not have yet.
  if (!now || (pendingWrites(writes.deleteFocus) as string[]).includes(vars.id)) throw refusal;
  // The timer stops first. Still shown as running without its pauses and +5분, it would take itself for finished.
  vars.cut_at = now;
  editSessions((list) => list.map((session) => (session.id === vars.id ? { ...session, status: 'completed', ended_at: now } : session)));
  // Forgetting the pauses comes after the end is on disk: closed in between, the app would work out another one without them.
  await checkpointWrites();
  current();
  await closeRefused(vars, now);
  return saveEnded(write, vars, { status: 'completed', ended_at: now });
}

queryClient.setMutationDefaults(writes.startFocus, {
  scope,
  mutationFn: async (vars: StartFocusVars) => {
    const session = await startOrSave(vars);
    if (vars.cut_at) tellRefused(vars, vars.cut_at);
    return session;
  },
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
  useQuery({ queryKey: keys.focus, queryFn: fetchRecentFocusSessions, select, refetchOnMount: () => mayRereadFocus(queryClient), notifyOnChangeProps: select ? ['data'] : undefined });

export function useFocusActions() {
  const { mutate: start } = useMutation<FocusSession, Error, StartFocusVars>({ mutationKey: writes.startFocus });
  const { mutate: finish } = useMutation<FocusSession, Error, FinishFocusVars>({ mutationKey: writes.finishFocus });
  return useMemo(() => ({
    start: (vars: Omit<StartFocusVars, 'id' | 'started_at'> & { id?: string; started_at?: string }) =>
      start({ ...vars, id: vars.id ?? uuid(), started_at: vars.started_at ?? new Date().toISOString() }),
    finish,
  }), [start, finish]);
}

/** Removes a focus record, such as a test round, from the timeline and the day's totals. */
export function useDeleteFocus() {
  return useMutation<void, Error, string>({ mutationKey: writes.deleteFocus, scope });
}
