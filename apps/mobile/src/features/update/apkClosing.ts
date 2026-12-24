import { useSyncExternalStore } from 'react';

let closing = false;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const now = () => closing;

/** Whether a tapped update is about to close the app without Android asking first; the update card says so. */
export const useApkClosing = () => useSyncExternalStore(listen, now, now);

export function setApkClosing(next: boolean): void {
  if (closing === next) return;
  closing = next;
  listeners.forEach((listener) => listener());
}
