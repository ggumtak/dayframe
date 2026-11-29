import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export const LAST_SYNC_KEY = 'dayframe-last-sync';
/** Disk writes are spaced out; every read that succeeds would otherwise write. */
const SAVE_EVERY_MS = 15_000;

let value: number | null = null;
let savedAt = 0;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function load(): void {
  loading ??= AsyncStorage.getItem(LAST_SYNC_KEY).then((raw) => {
    const stored = Number(raw);
    if (raw !== null && Number.isFinite(stored) && stored > (value ?? 0)) {
      value = stored;
      notify();
    }
  }).catch(() => {});
}

/** Records a round trip the server answered: a read that succeeded or a queued write that landed. */
export function markSynced(at: number = Date.now()): void {
  load();
  if (value !== null && at <= value) return;
  value = at;
  notify();
  if (at - savedAt >= SAVE_EVERY_MS) {
    savedAt = at;
    AsyncStorage.setItem(LAST_SYNC_KEY, String(at)).catch(() => {});
  }
}

const subscribe = (listener: () => void) => {
  load();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => value;

/** When the server last answered, in epoch ms; null when it never has on this device. */
export function useLastSync(): number | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
