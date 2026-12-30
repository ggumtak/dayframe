import { useSyncExternalStore } from 'react';

/** The bar at its usual one line of buttons, with the gap under it. */
const USUAL = 180;
let height = 0;
const listeners = new Set<() => void>();

/** Large text wraps the bar to more lines, so it tells how tall it is drawn. */
export function setBatchBarHeight(next: number) {
  if (next === height) return;
  height = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The room a list leaves at its end while selecting, so its last rows scroll clear of the bar. */
export function useBatchBarSpace(): number {
  const drawn = useSyncExternalStore(subscribe, () => height, () => height);
  return Math.max(USUAL, drawn + 32);
}
