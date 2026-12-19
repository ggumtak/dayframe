import { useCallback, useEffect, useRef } from 'react';

import { habitHistory, retryHabitHistory, useHabitActions } from '@/data/habits';
import { useSession } from '@/data/session';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { planningExtrasProtection, planningExtrasSnapshot } from '@/features/sync/storage';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { showToast } from '@/lib/toast';

import * as copy from './copy';
import { planningBindings, planningBindingsKey, type PlanningRole, unboundPlanning } from './extras';
import { finishPlanningRole, type FinishResult } from './settlement';
import type { PlanningDay } from './state';

const messages: Record<Exclude<FinishResult, 'ok'>, string> = {
  pending: copy.planningPending,
  stale: copy.planningStale,
  history: copy.planningHistoryMissing,
  logFailed: copy.planningLogFailed,
  settleFailed: copy.planningSettleFailed,
};

/** Done or skip for a bound role from any screen. Guards double taps; shows the partial-failure recovery. */
export function useFinishPlanningRole() {
  const { account } = useSession();
  const owner = account?.id ?? '';
  // Revalidated after every await: a sign-out or account switch mid-finish makes the write stale.
  const ownerRef = useRef(owner);
  useEffect(() => { ownerRef.current = owner; }, [owner]);
  const { setLog } = useHabitActions();
  const busy = useRef(false);
  return useCallback(async (date: string, role: PlanningRole, outcome: PlanningDay['status'], expectedHabitId: string | null) => {
    if (busy.current) return 'stale' as FinishResult;
    busy.current = true;
    try {
      const result = await finishPlanningRole(owner, date, role, outcome, expectedHabitId, {
        owner: () => ownerRef.current,
        today: () => logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString(),
        bindings: () => {
          const book = planningExtrasSnapshot(owner);
          if (book === undefined) return undefined;
          if (!book || planningExtrasProtection(owner)?.has(planningBindingsKey)) return null;
          return planningBindings(book) ?? unboundPlanning;
        },
        history: (id, day) => habitHistory(id, day),
        setLog: vars => setLog(vars),
        settle: (id, day, value) => import('./native').then(m => m.finishPlanning(id, day, value)),
      });
      if (result !== 'ok') {
        const retry = result === 'history' && expectedHabitId ? () => { void retryHabitHistory(expectedHabitId); } : undefined;
        showToast(messages[result], { tone: 'error', ...(retry ? { actionLabel: copy.planningRetry, onAction: retry } : {}) });
      }
      return result;
    } finally {
      busy.current = false;
    }
  }, [owner, setLog]);
}
