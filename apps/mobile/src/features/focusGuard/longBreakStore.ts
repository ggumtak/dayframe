import { useSyncExternalStore } from 'react';

import { registerAccountStoreReset } from '@/lib/localStore';

/**
 * Tracks whether the in-app `RoutineRunner` modal is currently on a Pomodoro long break, so
 * `useRoutineLockSync` and `RoutineBar` release day-long DND and app blocking alongside Focus tab
 * and native routine-run long breaks.
 */
let runnerLongBreak = false;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return runnerLongBreak;
}

export function setRoutineRunnerLongBreak(active: boolean): void {
  if (runnerLongBreak === active) return;
  runnerLongBreak = active;
  notify();
}

export function useRoutineRunnerLongBreak(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

registerAccountStoreReset(() => {
  setRoutineRunnerLongBreak(false);
});
