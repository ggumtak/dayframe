import { claimedAccountId, queryClient } from '../../data/client';
import { recordDisk } from '../sync/disk';
import { createOfflineStore } from './offlineStore';

export { mergeSnapshots } from './offlineData';

export const {
  offlineSnapshot, stageOffline, pendingRestore, clearPendingRestore, hydrateTransfer,
} = createOfflineStore({ ...recordDisk, getItem: recordDisk.getStrict }, queryClient, claimedAccountId);
