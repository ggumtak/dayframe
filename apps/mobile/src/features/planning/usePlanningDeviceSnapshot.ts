import { useCallback, useSyncExternalStore } from 'react';

import { planningDeviceSnapshot, subscribePlanningDevice } from './coordination';

/** The last native planning snapshot for this account, without importing the native bridge. */
export function usePlanningDeviceSnapshot<Device>(owner: string) {
  const read = useCallback(() => planningDeviceSnapshot<Device>(owner), [owner]);
  return useSyncExternalStore(subscribePlanningDevice, read, read);
}
