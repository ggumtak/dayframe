import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { syncPlanning, type PlanningConsent, type PlanningDevice } from './native';
import { usePlanningDeviceSnapshot } from './usePlanningDeviceSnapshot';
import type { usePlanning } from './usePlanning';

/**
 * The device state the account's PlanningBridge keeps current (foreground returns, day changes, records).
 * A screen only asks once on focus and for explicit local actions. No AppState listener of its own.
 */
export function usePlanningDevice({ owner, date, settings, day }: ReturnType<typeof usePlanning>) {
  const device = usePlanningDeviceSnapshot<PlanningDevice>(owner);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async (consent?: PlanningConsent) => {
    const ticket = ++generation.current;
    try {
      await syncPlanning(owner, consent);
      if (ticket === generation.current) setFailed(false);
    } catch {
      if (ticket === generation.current) setFailed(true);
    }
  }, [owner]);
  useFocusEffect(useCallback(() => {
    if (!settings || (day && day.date !== date)) return;
    void refresh();
    return () => { generation.current++; };
  }, [settings, day, date, refresh]));
  return { device, failed, refresh };
}
