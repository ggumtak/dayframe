import { onlineManager } from '@tanstack/react-query';

import { stepCopy } from '@/features/habitSteps/copy';
import { showHabitUndoToast } from '@/features/habits/undo';
import { api } from '@/lib/api';
import { showToast } from '@/lib/toast';

import { claimedAccountId, queryClient } from './client';
import type { SetHabitLogVars } from './habits';
import { keys, writes } from './keys';

type Receipt = { created_at: string; version: string };

// No mutation cache entry, even in flight. A rollback must only see the original manual writes.
// False means the server did not confirm the day, so the caller may offer the habit's own check.
export async function checkInFromStep(owner: string, habitId: string, date: string, message: string): Promise<boolean> {
  const active = () => claimedAccountId() === owner;
  const pendingManual = (day?: string) => queryClient.isMutating({
    mutationKey: writes.setHabitLog,
    predicate: mutation => {
      const vars = mutation.state.variables as SetHabitLogVars;
      return vars.habitId === habitId && (!day || vars.date === day);
    },
  });
  const refresh = () => {
    // A pending manual edit owns the optimistic display and will refresh both queries on settlement.
    if (pendingManual()) return;
    void queryClient.invalidateQueries({ queryKey: keys.habitStats(habitId) });
    return queryClient.invalidateQueries({ queryKey: keys.habitLogs(habitId) });
  };

  if (!owner || !active() || !onlineManager.isOnline() || pendingManual(date)) return false;
  const result = await api.insertStepLog(owner, habitId, date).catch(() => null) as
    { inserted?: boolean; receipt?: Receipt } | null;
  const row = result?.receipt;
  if (!active()) return true;
  if (result?.inserted !== true) {
    // The day may be on the server all the same: a lost reply, or another device. Read it before calling it missing.
    await refresh();
    return false;
  }
  if (!row || typeof row.created_at !== 'string'
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(row.created_at)
    || !Number.isFinite(Date.parse(row.created_at)) || typeof row.version !== 'string' || !/^[0-9]{1,10}$/.test(row.version)) return true;

  void refresh();
  const receipt = { created_at: row.created_at, version: row.version };
  let used = false;
  showHabitUndoToast(message, async () => {
    if (used || !active()) return;
    used = true;
    const reply = onlineManager.isOnline() && !pendingManual(date)
      ? await api.undoStepLog(owner, habitId, date, receipt).catch(() => null) as { deleted?: boolean } | null
      : null;
    if (!active()) return;
    if (reply) void refresh();
    if (reply?.deleted !== true) showToast(stepCopy.unchanged, { tone: 'error' });
  }, true);
  return true;
}
