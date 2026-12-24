import { useSyncExternalStore } from 'react';

import { within } from './apkHold';

/** A cover that is not on screen by then is not coming. */
const DRAWN_MS = 1000;

let closing = false;
let drawn: (() => void) | undefined;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const now = () => closing;

function set(next: boolean): void {
  if (closing === next) return;
  closing = next;
  listeners.forEach((listener) => listener());
}

/** Whether a tapped update is about to close the app without Android asking first; `AutoUpdate` covers the app then. */
export const useApkClosing = () => useSyncExternalStore(listen, now, now);

/** Covers the app, so that nothing can be typed while Android takes the update over. Resolves to whether it is on screen. */
export function coverForApk(): Promise<boolean> {
  const shown = new Promise<boolean>((resolve) => { drawn = () => resolve(true); });
  set(true);
  return within(DRAWN_MS, shown, false);
}
export const apkCoverDrawn = () => drawn?.();
export const uncoverForApk = () => set(false);
