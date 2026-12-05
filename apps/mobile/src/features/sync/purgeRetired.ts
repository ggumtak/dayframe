import AsyncStorage from '@react-native-async-storage/async-storage';

import { isRetiredStorageKey } from './records';

const PURGE_MARKER_KEY = 'dayframe-retired-purged-v1';

/**
 * Removes what the retired quest feature left on this device (see `retiredRecordKeys`). Runs once at start-up and
 * persists a marker so subsequent cold starts skip scanning `getAllKeys()`. Failures are ignored: the rows are inert.
 */
export function purgeRetiredRecords(): void {
  AsyncStorage.getItem(PURGE_MARKER_KEY)
    .then((done) => {
      if (done === '1') return;
      return AsyncStorage.getAllKeys().then((keys) => {
        const retired = keys.filter(isRetiredStorageKey);
        const remove = retired.length ? AsyncStorage.multiRemove(retired) : Promise.resolve();
        return remove.then(() => AsyncStorage.setItem(PURGE_MARKER_KEY, '1'));
      });
    })
    .catch(() => {});
}
