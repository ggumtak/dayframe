import { useEffect } from 'react';
import { AppState } from 'react-native';

import { recordOwner } from '@/features/sync/storage';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { catchUp, leaveRunning } from './runningStore';

/** Applies what is pressed in the status bar: as it is pressed, on a start of the app and on the way back to it. */
export function useWorkoutPresses(owner: string | undefined) {
  useEffect(() => {
    if (!owner) return;
    const apply = () => { if (recordOwner() === owner) void catchUp(owner); };
    const pressed = FocusLiveNotification?.workoutPresses ? FocusLiveNotification.addListener('onWorkoutPress', apply) : undefined;
    const state = AppState.addEventListener('change', next => { if (next === 'active') apply(); });
    apply();
    return () => { pressed?.remove(); state.remove(); leaveRunning(owner); };
  }, [owner]);
}
