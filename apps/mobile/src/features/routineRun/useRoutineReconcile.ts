import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { checkpointWrites, queryClient } from '@/data/client';
import { loadHabitHistory, useHabitActions } from '@/data/habits';
import { keys } from '@/data/keys';
import { dayMet } from '@/features/habits/goal';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { recordStorage } from '@/features/sync/storage';
import { api } from '@/lib/api';
import { ApiFailure } from '@/lib/apiErrors';
import { deviceTimeZone, logicalToday, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { Habit } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import guard from '../../../modules/focus-app-guard';
import { addDone, parsePending, type PendingDone, plannedSeconds, prunePending, reconcileCheckpoint } from './pending';
import { isBreakStepId, isSyntheticSlotStepId, parseDone } from './plan';
import { habitPlannedTotalSets, recordGroupSlotDone, recordHabitSetDone } from './pomodoroProgress';
import {
  type ActiveRunStepMeta, followAllowedApps, isRoutineRunActive, loadActiveRunMeta, refreshRun, saveActiveRunMeta,
} from './run';

/** Device-only (never in a backup, see backup/format.ts): restoring it would record the same routines again. */
export const ROUTINE_PENDING_KEY = 'dayframe-routine-pending-v1';

// What was not yet recorded belongs to the account that ran it.
registerAccountStoreReset(() => recordStorage.removeItem(ROUTINE_PENDING_KEY));

async function readQueue(): Promise<PendingDone[] | null> {
  const raw = await recordStorage.getItem(ROUTINE_PENDING_KEY);
  if (raw == null) return [];
  // Never replace a stored queue if only part of it could be read.
  const items: unknown = JSON.parse(raw);
  const queue = parsePending(raw);
  return Array.isArray(items) && items.length === queue.length ? queue : null;
}
const writeQueue = (queue: PendingDone[]): Promise<void> =>
  queue.length ? recordStorage.setItem(ROUTINE_PENDING_KEY, JSON.stringify(queue)) : recordStorage.removeItem(ROUTINE_PENDING_KEY);

/**
 * Takes what the engine finished into the stored queue. The engine keeps it until the queue is on disk, so a
 * process killed in between reads it again (and the queue does not add it twice). Builds before that hand it over
 * once.
 */
async function takeFromEngine(queue: PendingDone[], cancelled: () => boolean): Promise<PendingDone[]> {
  if (guard?.routinePending && guard.routineAck) {
    const raw = guard.routinePending();
    const done = parseDone(raw);
    // The engine acknowledges a prefix of the original array, including any unreadable slots.
    if (!done.length || done.length !== JSON.parse(raw).length || done.some(step => !Number.isFinite(step.seconds))) return queue;
    const next = addDone(queue, done, uuid);
    await writeQueue(next);
    if (!cancelled()) guard.routineAck(done.length);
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
async function sendFocus(entry: PendingDone, cancelled: () => boolean): Promise<PendingDone> {
  let next = entry;
  if (!next.focusStarted) {
    try {
      const attachHabit = Boolean(next.id) && !isSyntheticSlotStepId(next.id);
      await api.startFocus({
        id: next.focusId,
        ...(attachHabit ? { habit_id: next.id } : {}),
        planned_seconds: plannedSeconds(next),
        started_at: new Date(next.startedAt).toISOString(),
      });
      next = { ...next, focusStarted: true };
    } catch (error) {
      if (cancelled() || statusOf(error) !== 409) return next;
      try {
        const existing = await api.focusSession(next.focusId);
        next = { ...next, focusStarted: true, focusDone: existing.status !== 'running' };
      } catch {
        return next;
      }
    }
  }
  if (cancelled() || next.focusDone) return next;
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
 * partial Pomodoro set counts are persisted for rotation groups & multi-round habits, and the time spent on it is
 * kept as focus time. Runs when the app starts, comes back in front, or is told by the engine that a routine just
 * ended. What cannot be sent yet (offline, habits not loaded, the focus timer running) stays in a stored queue and
 * is tried again each time; each part is sent once.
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
    const isCancelled = () => cancelled;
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
        const queue = await readQueue().catch(() => null);
        if (cancelled || !queue) return;
        const initialQueue = await takeFromEngine(queue, isCancelled).catch(() => null);
        if (cancelled || !initialQueue) return;
        let activeMeta = await loadActiveRunMeta();
        if (cancelled) return;
        if (!initialQueue.length) {
          if (!isRoutineRunActive() && activeMeta) saveActiveRunMeta(null);
          return;
        }
        const habits = queryClient.getQueryData<Habit[]>(keys.habits)
          ?? await queryClient.fetchQuery({ queryKey: keys.habits, queryFn: api.habits }).catch(() => null);
        // Habits not loaded (offline on a cold start): everything waits, nothing is given up.
        if (cancelled || !habits) return;
        const names: string[] = [];
        let focusWritten = false;
        const processed: PendingDone[] = [];
        const dayStartHour = getPersonalPrefs().dayStartHour;
        const metaMap = getHabitMetaMap();
        for (let i = 0; i < initialQueue.length; i += 1) {
          if (cancelled) return;
          let entry = initialQueue[i];
          if (isBreakStepId(entry.id)) {
            await writeQueue(reconcileCheckpoint(processed, initialQueue, i, Date.now())).catch(() => {});
            continue;
          }
          const isSyntheticSlot = isSyntheticSlotStepId(entry.id);
          const habit = isSyntheticSlot ? undefined : habits.find((item) => item.id === entry.id);
          // The habit is gone: drop it cleanly from the checkpoint without mutating `initialQueue`.
          if (!isSyntheticSlot && !habit) {
            await writeQueue(reconcileCheckpoint(processed, initialQueue, i, Date.now())).catch(() => {});
            continue;
          }
          if (!entry.checked) {
            let date: string;
            let setDate: string;
            try {
              const ended = Temporal.Instant.fromEpochMilliseconds(entry.endedAt);
              date = logicalToday(habit?.timezone ?? deviceTimeZone(), dayStartHour, ended).toString();
              // Set counts use the day on this device, even for habits kept in another zone.
              setDate = logicalToday(deviceTimeZone(), dayStartHour, ended).toString();
            } catch (error) {
              if (!(error instanceof RangeError)) throw error;
              processed.push(entry);
              continue;
            }
            let matchedStep: ActiveRunStepMeta | undefined;
            if (activeMeta && !entry.counted) {
              const matchIdx = activeMeta.focusSteps.findIndex(
                (step, idx) => idx >= activeMeta!.consumedFocusSteps && step.stepId === entry.id,
              );
              if (matchIdx >= 0) {
                matchedStep = activeMeta.focusSteps[matchIdx];
                activeMeta = { ...activeMeta, consumedFocusSteps: matchIdx + 1 };
                saveActiveRunMeta(activeMeta);
              }
            }
            if (activeMeta?.kind === 'rotation' && activeMeta.groupId && matchedStep?.itemKey) {
              recordGroupSlotDone({
                date: setDate,
                groupId: activeMeta.groupId,
                itemKey: matchedStep.itemKey,
                totalSlots: activeMeta.groupTotalSlots ?? null,
                totalByItem: activeMeta.groupTotalByItem,
              });
            }
            if (isSyntheticSlot) {
              entry = { ...entry, checked: true };
            } else if (habit) {
              const habitTotalSets = matchedStep?.totalSetsForHabit
                ?? habitPlannedTotalSets(metaMap[habit.id]?.pomodoro);
              let completedHabitSets: number | null = null;
              if (habitTotalSets && habitTotalSets > 1 && !entry.counted) {
                const updated = recordHabitSetDone({ date: setDate, habitId: habit.id, totalSets: habitTotalSets });
                completedHabitSets = updated.habits[habit.id]?.completedSets ?? null;
              }
              const deferSingleCountCheckIn = habit.cadence === 'daily'
                && habit.target_count === 1
                && habitTotalSets !== null
                && habitTotalSets > 1
                && completedHabitSets !== null
                && completedHabitSets < habitTotalSets
                && matchedStep?.isFinalSetForHabit !== true;

              if (deferSingleCountCheckIn) {
                // Keep the habit open with its partial set count (e.g. 1/3세트) until the remaining sets finish.
                entry = { ...entry, checked: true };
              } else {
                // Kept before the wait: the entry may be tried again, by this process or the next.
                if (!entry.counted) {
                  entry = { ...entry, counted: true };
                  await writeQueue(reconcileCheckpoint([...processed, entry], initialQueue, i, Date.now())).catch(() => {});
                  if (cancelled) return;
                }
                const logs = await loadHabitHistory(habit.id, date);
                if (cancelled) return;
                if (logs) {
                  const log = logs.find((item) => item.log_date === date);
                  if (log?.status !== 'skipped' && log?.status !== 'frozen' && !dayMet(habit, log)) {
                    const count = (log?.status === 'completed' ? log.count : 0) + 1;
                    // Queued with the app's other writes, which go out when the phone is back online.
                    tools.current.habitActions.setLog({ habitId: habit.id, date, status: 'completed', count }, false);
                    // On the disk before the entry says so: a process killed in between would lose the check-in.
                    await checkpointWrites().catch(() => {});
                    if (cancelled) return;
                    names.push(habit.name);
                  }
                  entry = { ...entry, checked: true };
                }
              }
            }
          }
          // Written as one finished session, straight to the server: put through the focus timer's own queue it
          // would show up as a running session for a moment, and the timer would take it for its own.
          if (!entry.focusDone && entry.focusId) {
            // The check-in above is on the disk. Noted first, since the app may be closed while the server is slow to answer.
            if (entry.checked && !initialQueue[i].checked) {
              await writeQueue(reconcileCheckpoint([...processed, entry], initialQueue, i, Date.now())).catch(() => {});
            }
            if (cancelled) return;
            const sent = await sendFocus(entry, isCancelled);
            if (cancelled) return;
            if (sent.focusDone && !entry.focusDone) focusWritten = true;
            entry = sent;
          }
          processed.push(entry);
          // Persist progress against the immutable `initialQueue` snapshot so a killed process never sends a part twice.
          await writeQueue(reconcileCheckpoint(processed, initialQueue, i, Date.now())).catch(() => {});
        }
        if (cancelled) return;
        const remainingQueue = prunePending(processed, Date.now());
        await writeQueue(remainingQueue).catch(() => {});
        if (cancelled) return;
        if (!isRoutineRunActive() && remainingQueue.length === 0 && activeMeta) {
          saveActiveRunMeta(null);
        }
        if (focusWritten) void queryClient.invalidateQueries({ queryKey: keys.focus });
        if (!cancelled && names.length) {
          const uniqueNames = [...new Set(names)];
          // A timer finishing in the background must leave a recent manual check's Undo available.
          showToast(uniqueNames.length === 1 ? `‘${uniqueNames[0]}’ 루틴을 기록했어요.` : `루틴 ${uniqueNames.length}개를 기록했어요.`,
            { why: 'background' });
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
