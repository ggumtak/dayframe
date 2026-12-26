import { useEffect } from 'react';
import { AppState } from 'react-native';

import { recordDisk } from '@/features/sync/disk';
import { onRecordChange, programSnapshot, recordOwner, workoutSnapshot } from '@/features/sync/storage';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { programDiskPrefix } from './program/replica';
import { workoutPrefix } from './state';
import { createPill, savedBooks } from './workoutPill';

const pill = createPill(FocusLiveNotification);
/** The account is being left: its workout goes from the status bar and stays away until `resumeWorkoutPill`. */
export const dropWorkoutPill = pill.drop;
export const resumeWorkoutPill = pill.resume;

/**
 * Keeps the running workout in Android's status bar, whichever screen is open. An older app does without it. `alert`: the
 * last change to the alert at the end of a rest, which goes before.
 */
export function useWorkoutPill(owner: string | undefined, loading: boolean, alert: () => Promise<unknown>) {
  const signedOut = !owner && !loading;
  useEffect(() => {
    if (signedOut) dropWorkoutPill();
    if (!owner) return;
    return pill.watch({
      alert,
      books: () => recordOwner() === owner ? { workouts: workoutSnapshot(owner), programs: programSnapshot(owner) } : undefined,
      saved: () => savedBooks(recordDisk.getStrict, owner),
      onChange(fn) {
        const stops = [workoutPrefix(owner), programDiskPrefix(owner)].map(key => onRecordChange(key, fn));
        return () => stops.forEach(stop => stop());
      },
      onReturn(fn) {
        const listener = AppState.addEventListener('change', state => { if (state === 'active') fn(); });
        return () => listener.remove();
      },
    });
  }, [owner, signedOut, alert]);
}
