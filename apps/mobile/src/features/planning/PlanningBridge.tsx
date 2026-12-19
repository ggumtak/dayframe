import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { onRecordChange, planningSnapshot } from '@/features/sync/storage';
import { deviceTimeZone, logicalToday } from '@/lib/dates';

import { openingFor, openingStep, type PlanningOpening, setPlanningEvidence } from './coordination';
import { planningPrefix } from './state';
import { claimSettlement, externalOutcome, morningEvidence, releaseSettlement } from './settlement';
import { usePlanning } from './usePlanning';
import { usePlanningRoles } from './usePlanningRoles';

/**
 * The one account-scoped planning coordinator (mounted once in the signed-in shell). It owns the only
 * planning AppState observer, publishes the morning evidence every `syncPlanning` caller uses, retries an
 * opening once that evidence hydrates, and settles a morning logged elsewhere. Renders nothing.
 */
export const PlanningBridge = memo(function PlanningBridge() {
  const { owner, date, settings, day } = usePlanning();
  const roles = usePlanningRoles();
  const morning = roles.morning;
  const evidence = useMemo(() => morningEvidence(roles.date, day, morning), [roles.date, day, morning]);
  // An opening seen before the evidence was known, waiting for one retry. Never re-created by a record change.
  const opening = useRef<PlanningOpening | null>(null);
  const latest = useRef(evidence);
  // A failed outside settlement, retried on the next foreground or planning change (at most 3 times a day).
  const failedSettle = useRef<{ date: string; count: number } | null>(null);
  const [settleAttempt, setSettleAttempt] = useState(0);

  // Declared first so the opening below already sees this account's evidence.
  useEffect(() => {
    latest.current = evidence;
    if (owner) setPlanningEvidence(owner, evidence);
  }, [owner, evidence]);
  useEffect(() => () => { if (owner) setPlanningEvidence(owner, undefined); }, [owner]);

  // The account exchange loads pages lazily. Never send default settings during hydration
  // or tear down a native schedule simply because React unmounted.
  useEffect(() => {
    if (!owner) return;
    let stopped = false;
    let stopClock: (() => void) | undefined;
    const refresh = (opened = false) => {
      const book = planningSnapshot(owner);
      if ((!opened && book === undefined) || book?.size === 0) return;
      if (opened) {
        // The opening's own logical day: after an overnight warm resume `latest` still holds yesterday's.
        const today = logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();
        opening.current = openingFor(owner, today, latest.current);
      }
      const failed = failedSettle.current;
      if (failed && failed.count < 3) setSettleAttempt(n => n + 1);
      void import('./native').then(m => {
        if (stopped) return;
        stopClock ??= m.watchPlanningClock(owner);
        return m.syncPlanning(owner, undefined, opened);
      }).catch(() => {});
    };
    // Read the local day on cold and warm opens, even offline and on a non-Today startup tab.
    refresh(true);
    const app = AppState.addEventListener('change', state => { if (state === 'active') refresh(true); });
    const stopRecords = onRecordChange(planningPrefix(owner), () => refresh());
    return () => {
      stopped = true;
      opening.current = null;
      failedSettle.current = null;
      app.remove();
      stopRecords();
      stopClock?.();
    };
  }, [owner]);

  // Retry an opening seen before the evidence was known exactly once, and only while still
  // foregrounded for the same account and logical day. Later evidence changes never open anything.
  useEffect(() => {
    const step = openingStep(opening.current, owner, evidence);
    if (step === 'none' || step === 'wait') return;
    opening.current = null;
    if (step === 'drop' || !owner || AppState.currentState !== 'active') return;
    void import('./native').then(m => m.syncPlanning(owner, undefined, true)).catch(() => {});
  }, [owner, evidence]);

  // A completion, skip or freeze logged elsewhere settles the morning once, after history proves it.
  const outcome = externalOutcome(settings, day, morning);
  useEffect(() => {
    if (!owner || !outcome || roles.date !== date || !claimSettlement(owner, date)) return;
    // On failure the next foreground or planning change tries again (bounded). The planning day stays absent.
    void import('./native').then(m => m.finishPlanning(owner, date, outcome)).then(() => {
      failedSettle.current = null;
    }, () => {
      releaseSettlement(owner, date);
      const before = failedSettle.current;
      failedSettle.current = { date, count: before?.date === date ? before.count + 1 : 1 };
    });
  }, [owner, date, roles.date, outcome, settleAttempt]);

  return null;
});
