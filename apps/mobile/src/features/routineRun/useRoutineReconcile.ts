import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { queryClient } from '@/data/client';
import { useHabitActions } from '@/data/habits';
import { keys } from '@/data/keys';
import { dayMet } from '@/features/habits/goal';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { recordStorage } from '@/features/sync/storage';
import { api } from '@/lib/api';
import { ApiFailure } from '@/lib/apiErrors';
import { logicalToday, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { Habit, HabitLog } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import guard from '../../../modules/focus-app-guard';
import { addDone, parsePending, type PendingDone, plannedSeconds, prunePending, reconcileCheckpoint } from './pending';
import { isBreakStepId, parseDone } from './plan';
import { followAllowedApps, refreshRun } from './run';

/** Device-only (never in a backup, see backup/format.ts): restoring it would record the same routines again. */
export const ROUTINE_PENDING_KEY = 'dayframe-routine-pending-v1';

// What was not yet recorded belongs to the account that ran it.
registerAccountStoreReset(() => recordStorage.removeItem(ROUTINE_PENDING_KEY));

const readQueue = async (): Promise<PendingDone[]> =>
  parsePending(await recordStorage.getItem(ROUTINE_PENDING_KEY).catch(() => null));
const writeQueue = (queue: PendingDone[]): Promise<void> =>
  queue.length ? recordStorage.setItem(ROUTINE_PENDING_KEY, JSON.stringify(queue)) : recordStorage.removeItem(ROUTINE_PENDING_KEY);

/**
 * Takes what the engine finished into the stored queue. The engine keeps it until the queue is on disk, so a
 * process killed in between reads it again (and the queue does not add it twice). Builds before that hand it over
 * once.
 */
async function takeFromEngine(queue: PendingDone[]): Promise<PendingDone[]> {
  if (guard?.routinePending && guard.routineAck) {
    const done = parseDone(guard.routinePending());
    if (!done.length) return queue;
    const next = addDone(queue, done, uuid);
    await writeQueue(next);
    guard.routineAck(done.length);
    return next;
  }
  const done = parseDone(guard?.routineDrain?.());
  if (!done.length) return queue;
  const next = addDone(queue, done, uuid);
  await writeQueue(next).catch(() => {});
  return next;
}

const statusOf = (error: unknown): number => (error instanceof ApiFailure ? error.status : 0);

/**
 * Sends one entry's focus session: created with its fixed id, then finished. A create refused as a conflict is
 * either this same session (created before, the answer lost) or the focus timer's own running session: the first
 * goes on to finish it, the second waits for a later try. Network trouble also waits.
 */
async function sendFocus(entry: PendingDone): Promise<PendingDone> {
  let next = entry;
  if (!next.focusStarted) {
    try {
      await api.startFocus({
        id: next.focusId, habit_id: next.id, planned_seconds: plannedSeconds(next),
        started_at: new Date(next.startedAt).toISOString(),
      });
      next = { ...next, focusStarted: true };
    } catch (error) {
      if (statusOf(error) !== 409) return next;
      try {
        const existing = await api.focusSession(next.focusId);
        next = { ...next, focusStarted: true, focusDone: existing.status !== 'running' };
      } catch {
        return next;
      }
    }
  }
  if (next.focusDone) return next;
  try {
    await api.finishFocus(next.focusId, { status: 'completed', ended_at: new Date(next.endedAt).toISOString() });
    return { ...next, focusDone: true };
  } catch (error) {
    // Already ended some other way: nothing more to send.
    return statusOf(error) === 409 ? { ...next, focusDone: true } : next;
  }
}

/**
 * Records what a routine run finished while JavaScript slept: each routine is checked in on the day it ended,
 * and the time spent on it is kept as focus time. Runs when the app starts, comes back in front, or is told by
 * the engine that a routine just ended. What cannot be sent yet (offline, habits not loaded, the focus timer
 * running) stays in a stored queue and is tried again each time; each part is sent once.
 */
export function useRoutineReconcile(): void {
  const habitActions = useHabitActions();
  const tools = useRef({ habitActions });
  useEffect(() => {
    tools.current = { habitActions };
  }, [habitActions]);

  useEffect(() => {
    if (!guard?.routineDrain) return undefined;
    // From app start: a run that is already going (or starts before the list has loaded) gets the 허용 앱 list.
    followAllowedApps();
    let cancelled = false;
    let busy = false;
    let again = false;
    const reconcile = async () => {
      if (cancelled) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        refreshRun();
        const initialQueue = await takeFromEngine(await readQueue());
        if (cancelled || !initialQueue.length) return;
        const habits = queryClient.getQueryData<Habit[]>(keys.habits)
          ?? await queryClient.fetchQuery({ queryKey: keys.habits, queryFn: api.habits }).catch(() => null);
        // Habits not loaded (offline on a cold start): everything waits, nothing is given up.
        if (cancelled || !habits) return;
        const names: string[] = [];
        let focusWritten = false;
        const processed: PendingDone[] = [];
        for (let i = 0; i < initialQueue.length; i += 1) {
          let entry = initialQueue[i];
          if (isBreakStepId(entry.id)) {
            await writeQueue(reconcileCheckpoint(processed, initialQueue, i, Date.now())).catch(() => {});
            continue;
          }
          const habit = habits.find((item) => item.id === entry.id);
          // The habit is gone: drop it cleanly from the checkpoint without mutating `initialQueue`.
          if (!habit) {
            await writeQueue(reconcileCheckpoint(processed, initialQueue, i, Date.now())).catch(() => {});
            continue;
          }
          if (!entry.checked) {
            const date = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour, Temporal.Instant.fromEpochMilliseconds(entry.endedAt)).toString();
            const logs = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(habit.id))
              ?? await queryClient.fetchQuery({ queryKey: keys.habitLogs(habit.id), queryFn: () => api.habitLogs(habit.id) }).catch(() => null);
            if (logs) {
              const log = logs.find((item) => item.log_date === date);
              if (!dayMet(habit, log)) {
                const count = (log?.status === 'completed' ? log.count : 0) + 1;
                // Queued with the app's other writes, which go out when the phone is back online.
                tools.current.habitActions.setLog({ habitId: habit.id, date, status: 'completed', count }, false);
              }
              entry = { ...entry, checked: true };
              names.push(habit.name);
            }
          }
          // Written as one finished session, straight to the server: put through the focus timer's own queue it
          // would show up as a running session for a moment, and the timer would take it for its own.
          if (!entry.focusDone && entry.focusId) {
            const sent = await sendFocus(entry);
            if (sent.focusDone && !entry.focusDone) focusWritten = true;
            entry = sent;
          }
          processed.push(entry);
          // Persist progress against the immutable `initialQueue` snapshot so a killed process never sends a part twice.
          await writeQueue(reconcileCheckpoint(processed, initialQueue, i, Date.now())).catch(() => {});
        }
        await writeQueue(prunePending(processed, Date.now())).catch(() => {});
        if (focusWritten) void queryClient.invalidateQueries({ queryKey: keys.focus });
        if (!cancelled && names.length) {
          const uniqueNames = [...new Set(names)];
          showToast(uniqueNames.length === 1 ? `‘${uniqueNames[0]}’ 루틴을 기록했어요.` : `루틴 ${uniqueNames.length}개를 기록했어요.`);
        }
      } finally {
        busy = false;
        if (!cancelled && again) {
          again = false;
          void reconcile();
        }
      }
    };
    void reconcile();
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reconcile();
    });
    let engineSub: { remove(): void } | undefined;
    try {
      engineSub = guard.addListener?.('onRoutineChange', () => void reconcile());
    } catch {
      engineSub = undefined;
    }
    return () => {
      cancelled = true;
      appSub.remove();
      engineSub?.remove();
    };
  }, []);
}
