import { claimedAccountId, queryClient } from '@/data/client';
import { loadHabitHistory, requireHabitDay, type useHabitActions } from '@/data/habits';
import { keys } from '@/data/keys';
import { checkInMessage, habitDateLabel } from '@/features/habits/checkIn';
import { showHabitUndoToast } from '@/features/habits/undo';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessSteps, stepProtection } from '@/features/sync/storage';
import { logicalToday } from '@/lib/dayMath';
import { uuid } from '@/lib/ids';
import type { Habit } from '@/lib/shared';

import { catalogKey, checksKey, shouldCheckIn, type Step, type StepAction } from '../../../../../packages/shared/habitSteps';
import { stepCopy as copy } from './copy';
import { editStep, viewSteps } from './state';

export const stepToday = (habit: Habit) => logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
type Request = StepAction | { kind: 'toggle'; step: string };
type Log = ReturnType<typeof useHabitActions>['setLog'];

export function assertReadable(owner: string, date: string) {
  const blocked = stepProtection(owner);
  if (blocked?.has(catalogKey) || blocked?.has(checksKey(date))) throw new Error(copy.load);
}

// A direct intent is resolved inside the disk queue. Downloads, imports and inverse
// operations never dispatch a log. Checking a step again is not a completion.
export async function commitStep(owner: string, habit: Habit, date: string, request: Request,
  setLog?: Log, expected?: Step[], op = uuid()) {
  let last = false, logged = false;
  const book = await accessSteps(owner, before => {
    assertReadable(owner, date);
    const live = queryClient.getQueryData<Habit[]>(keys.habits)?.find(h => h.id === habit.id);
    if (!live || live.archived_at || claimedAccountId() !== owner) throw new Error(copy.missing);
    const today = stepToday(live);
    if (date < live.start_date || date > today || (date !== today && request.kind !== 'set' && request.kind !== 'toggle')) {
      throw new Error(copy.date);
    }
    // A failed SQLite reply may still have committed the draft. Retrying its
    // immutable operation succeeds without inserting a second step.
    if (before.get(catalogKey)?.pending?.ops[op] || before.get(catalogKey)?.base?.ops[op]) return before;
    const rows = viewSteps(before, habit.id, date);
    if (expected && JSON.stringify(rows) !== JSON.stringify(expected)) throw new Error(copy.stale);
    const action = request.kind === 'toggle' ? { kind: 'set' as const, step: request.step,
      checked: !rows.find(row => row.id === request.step)?.checked } : request;
    const edit = editStep(before, habit.id, date, action, op);
    last = edit.last;
    return edit.next;
  });
  if (setLog && claimedAccountId() === owner && shouldCheckIn(last, habit, undefined)) {
    await loadHabitHistory(habit.id, date);
    if (claimedAccountId() !== owner) return { rows: viewSteps(book, habit.id, date), op, last, logged };
    const live = queryClient.getQueryData<Habit[]>(keys.habits)?.find(row => row.id === habit.id);
    const latest = live && !live.archived_at ? requireHabitDay(live, date) : undefined;
    if (latest && !latest.todayLog && setLog({ habitId: habit.id, date, status: 'completed', count: 1 })) {
      logged = true;
      showHabitUndoToast(checkInMessage(habit, latest.progress, 1, habitDateLabel(date, stepToday(habit))), () => {
        if (claimedAccountId() !== owner) return;
        const log = requireHabitDay(habit, date)?.todayLog;
        if (log?.status === 'completed' && log.count === 1) setLog({ habitId: habit.id, date, status: null, count: 0 });
      }, true);
    }
  }
  return { rows: viewSteps(book, habit.id, date), op, last, logged };
}
