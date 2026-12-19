import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { useSession } from '@/data/session';
import { useLogicalTodayKey } from '@/lib/clock';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { accessPlanning, onRecordChange, planningSnapshot, retryPlanning } from '@/features/sync/storage';

import { planningDay, planningPrefix, planningSettings } from './state';

/** Read the durable account book even offline. Loading and quarantine are never default settings. */
export function usePlanning() {
  const { account } = useSession();
  const owner = account?.id ?? '';
  const date = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const subscribe = useCallback((notify: () => void) => onRecordChange(planningPrefix(owner), notify), [owner]);
  const read = useCallback(() => planningSnapshot(owner), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => {
    if (!owner) return;
    void accessPlanning(owner).catch(() => setFailure(owner));
  }, [owner]);
  useEffect(() => { if (read() === undefined) load(); }, [read, load]);
  return {
    owner, date, settings: book ? planningSettings(book) : undefined,
    day: book ? planningDay(book, date) : undefined,
    error: book === null || (!book && !!owner && failure === owner),
    retry: () => { setFailure(''); retryPlanning(owner); load(); },
  };
}
