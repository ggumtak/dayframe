import { useCallback } from 'react';

import { usePreference, writePreference } from '@/features/settings/accountPreferences';

/** A screen choice shared by this account's devices. */
export function usePersistentState<T extends string>(
  key: string, initial: T, accept: (stored: string) => stored is T,
): [T, (next: T) => void] {
  const raw = usePreference(key);
  const set = useCallback((next: T) => { void writePreference(key, next).catch(() => {}); }, [key]);
  return [raw !== null && accept(raw) ? raw : initial, set];
}
