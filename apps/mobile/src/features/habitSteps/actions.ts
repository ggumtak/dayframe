import { onlineManager } from '@tanstack/react-query';

import { claimedAccountId, queryClient } from '@/data/client';
import { habitHistory, periodProgress } from '@/data/habits';
import { keys } from '@/data/keys';
import { checkInFromStep } from '@/data/stepLog';
import { checkInMessage, habitDateLabel } from '@/features/habits/checkIn';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessSteps, stepProtection } from '@/features/sync/storage';
import { logicalToday } from '@/lib/dayMath';
import { uuid } from '@/lib/ids';
import type { Habit } from '@/lib/shared';

import { catalogKey, checksKey, shouldCheckIn, type Step, type StepAction } from '../../../../../packages/shared/habitSteps';
import { parentLabel, type Proposal, stepInverse } from './assistant';
import { stepCopy as copy } from './copy';
import { confirmedTap, currentPage, editStep, type Tap, viewSteps } from './state';

export const stepToday = (habit: Habit) => logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
export function assertReadable(owner: string, date: string) {
  const blocked = stepProtection(owner);
  if (blocked?.has(catalogKey) || blocked?.has(checksKey(date))) throw new Error(copy.load);
}

// Shared by the editor, assistant and inverse actions. Never creates a parent log.
export async function commitStep(owner: string, habit: Habit, date: string, action: StepAction,
  options: { expected?: Step[]; op?: string; expectedName?: string; originalTitle?: string } = {}) {
  const { expected, op = uuid(), expectedName, originalTitle } = options;
  let last = false;
  const book = await accessSteps(owner, before => {
    assertReadable(owner, date);
    const all = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
    const live = all.find(h => h.id === habit.id);
    if (!live || live.archived_at || claimedAccountId() !== owner) throw new Error(copy.missing);
    const today = stepToday(live);
    if (date < live.start_date || date > today || (date !== today && action.kind !== 'set')) throw new Error(copy.date);
    const key = action.kind === 'set' ? checksKey(date) : catalogKey;
    if (!currentPage(before, key).ops[op]) {
      if (expectedName !== undefined && parentLabel(live, all) !== expectedName) throw new Error(copy.stale);
      if (action.kind === 'rename' && originalTitle !== undefined
        && viewSteps(before, habit.id, date).find(row => row.id === action.step)?.title !== originalTitle) throw new Error(copy.stale);
      if (expected && JSON.stringify(viewSteps(before, habit.id, date)) !== JSON.stringify(expected)) throw new Error(copy.stale);
    }
    const edit = editStep(before, habit.id, date, action, op);
    last = edit.last;
    return edit.next;
  });
  return { rows: viewSteps(book, habit.id, date), op, last };
}

/** 실행 취소 for one deletion. The op id is fixed, so running it again changes nothing. */
export function undoDelete(owner: string, habit: Habit, deletion: string) {
  const op = uuid();
  return () => commitStep(owner, habit, stepToday(habit), { kind: 'restore', deletion }, { op });
}

export type StepBatch = Map<string, { preview: Step[]; saved: Step[] }>;

export async function applyStepProposal(owner: string, target: Habit, proposal: Proposal, batch: StepBatch) {
  const { habit, rows, date, change, parentLabel: expectedName } = proposal;
  const key = habit + date;
  const prior = batch.get(key);
  if (!change || (change.kind === 'delete' && (target.id !== habit
    || (prior && JSON.stringify(prior.preview) !== JSON.stringify(rows))))) throw new Error(copy.stale);

  // All proposals share the confirmed preview. Under the storage lock compare live rows
  // with the last accepted result, so only edits from this batch advance the expectation.
  const before = prior?.saved ?? rows;
  const saved = await commitStep(owner, target, date, change, { expected: before, expectedName });
  batch.set(key, { preview: prior?.preview ?? rows, saved: saved.rows });
  const inverse = stepInverse(change, before, saved.op);
  return () => commitStep(owner, target, date, inverse, { expected: saved.rows, expectedName });
}

// Only the checkbox handler can originate an insert. A retry, including a successful
// read-back after an ambiguous disk reply, never synthesizes a parent completion.
export async function tapStep(owner: string, habit: Habit, tap: Tap, retry: boolean): Promise<{ last: boolean; checkIn?: Promise<boolean> }> {
  const { date, op, step, checked } = tap;
  const onlineAtTap = onlineManager.isOnline();
  const result = await commitStep(owner, habit, date, { kind: 'set', step, checked }, { op })
    .catch(async error => {
      const book = await accessSteps(owner);
      if (!confirmedTap(book, habit.id, tap)) throw error;
      return { last: false };
    });
  if (retry || !onlineAtTap || !result.last || claimedAccountId() !== owner) return result;
  const live = queryClient.getQueryData<Habit[]>(keys.habits)?.find(h => h.id === habit.id);
  const logs = habitHistory(habit.id, date);
  if (live && logs && shouldCheckIn(true, live, logs.find(log => log.log_date === date))) {
    const progress = periodProgress(live, logs, date, getPersonalPrefs().startOfWeek);
    return { ...result, checkIn: checkInFromStep(owner, habit.id, date, checkInMessage(live, progress, 1, habitDateLabel(date, stepToday(live)))) };
  }
  return result;
}
