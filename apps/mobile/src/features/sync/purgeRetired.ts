import AsyncStorage from '@react-native-async-storage/async-storage';

import { isRetiredStorageKey } from './records';

/**
 * Removes what the retired quest feature left on this device (see `retiredRecordKeys`). Runs at start-up; once the
 * rows are gone it finds nothing, so later starts only list the keys. Failures are ignored: the rows are inert.
 */
export function purgeRetiredRecords(): void {
  AsyncStorage.getAllKeys()
    .then((keys) => {
      const retired = keys.filter(isRetiredStorageKey);
      return retired.length ? AsyncStorage.multiRemove(retired) : undefined;
    })
    .catch(() => {});
}
