import { useEffect } from 'react';

import { onRecordChange, programSnapshot, workoutSnapshot } from '@/features/sync/storage';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { programDiskPrefix } from './program/replica';
import { workoutPrefix } from './state';
import { followPill, workoutPill } from './workoutPill';

/** Keeps the running workout in Android's status bar, whichever screen is open. An older app does without it. */
export function useWorkoutPill(owner: string | undefined, loading: boolean) {
  const signedOut = !owner && !loading;
  useEffect(() => {
    if (signedOut) FocusLiveNotification?.dismissWorkout?.();
    if (!owner) return;
    const refresh = followPill(FocusLiveNotification, () =>
      workoutPill(workoutSnapshot(owner), programSnapshot(owner), Date.now()));
    if (!refresh) return;
    refresh();
    const regular = onRecordChange(workoutPrefix(owner), refresh);
    const programs = onRecordChange(programDiskPrefix(owner), refresh);
    // Swiping the app away ends this too, but not the workout.
    return () => { regular(); programs(); };
  }, [owner, signedOut]);
}
