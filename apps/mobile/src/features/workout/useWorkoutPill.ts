import { useEffect } from 'react';
import { AppState } from 'react-native';

import { recordDisk } from '@/features/sync/disk';
import { onRecordChange, programSnapshot, recordOwner, workoutSnapshot } from '@/features/sync/storage';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { programDiskPrefix, programLiveKey } from './program/replica';
import { liveKey, workoutPrefix } from './state';
import { keepPill, savedBooks } from './workoutPill';

/** Takes the workout out of the status bar: its account is no longer the open one. */
export function dropWorkoutPill() {
  try { FocusLiveNotification?.dismissWorkout?.(); } catch { /* Signing out goes on. */ }
}

/** Keeps the running workout in Android's status bar, whichever screen is open. An older app does without it. */
export function useWorkoutPill(owner: string | undefined, loading: boolean) {
  const signedOut = !owner && !loading;
  useEffect(() => {
    if (signedOut) dropWorkoutPill();
    if (!owner) return;
    return keepPill(FocusLiveNotification, {
      books: () => recordOwner() === owner ? { workouts: workoutSnapshot(owner), programs: programSnapshot(owner) } : undefined,
      async saved() {
        const damaged = new Map<string, string>();
        const workout = workoutPrefix(owner) + liveKey;
        const rows = new Map(await recordDisk.multiGet([workout, programDiskPrefix(owner) + programLiveKey], false, damaged));
        return savedBooks(rows.get(workout) ?? null, rows.get(programDiskPrefix(owner) + programLiveKey) ?? null, !damaged.has(workout));
      },
      onChange(fn) {
        const stops = [workoutPrefix(owner), programDiskPrefix(owner)].map(key => onRecordChange(key, fn));
        return () => stops.forEach(stop => stop());
      },
      onReturn(fn) {
        const listener = AppState.addEventListener('change', state => { if (state === 'active') fn(); });
        return () => listener.remove();
      },
    });
  }, [owner, signedOut]);
}
