import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { syncPlanning, type PlanningConsent, type PlanningDevice } from './native';
import type { usePlanning } from './usePlanning';

/** Recheck grants on return from system settings and on logical day changes while focused. */
export function usePlanningDevice({ owner, date, settings, day }: ReturnType<typeof usePlanning>) {
  const [device, setDevice] = useState<PlanningDevice | null>();
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async (consent?: PlanningConsent, opened = false) => {
    const ticket = ++generation.current;
    try {
      const result = await syncPlanning(owner, consent, opened);
      if (ticket === generation.current) {
        setFailed(false);
        setDevice(result);
      }
    } catch {
      if (ticket === generation.current) setFailed(true);
    }
  }, [owner]);
  useFocusEffect(useCallback(() => {
    if (!settings || (day && day.date !== date)) return;
    void refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh(undefined, true);
    });
    return () => { generation.current++; sub.remove(); };
  }, [settings, day, date, refresh]));
  return { device, failed, refresh };
}
