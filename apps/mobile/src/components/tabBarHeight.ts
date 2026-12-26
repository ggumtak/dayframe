import { useSyncExternalStore } from 'react';

/** The bar at normal text size, until it has been measured. */
export const TAB_BAR_HEIGHT = 58;

/*
 * The drawn height of the bottom bar without the safe area: it grows with large text and with the 오프라인 line. The
 * root toast sits above the bar but is rendered outside of it.
 */
let height = TAB_BAR_HEIGHT;
const listeners = new Set<() => void>();

export function setTabBarHeight(next: number): void {
  if (next === height || next <= 0) return;
  height = next;
  listeners.forEach((listener) => listener());
}

/** A running workout has no tab bar. It is measured again when it comes back. */
export function clearTabBarHeight(): void {
  height = 0;
  listeners.forEach((listener) => listener());
}

const read = () => height;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useTabBarHeight = (): number => useSyncExternalStore(subscribe, read, read);
