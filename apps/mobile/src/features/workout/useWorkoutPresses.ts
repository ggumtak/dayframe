import { useEffect } from 'react';
import { AppState } from 'react-native';

import { accessWorkoutPair, programSnapshot, recordOwner, workoutSnapshot } from '@/features/sync/storage';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import type { Draft } from './model';
import { programDraft } from './program/state';
import { liveOf } from './state';
import { createPresses, pressSaved } from './workoutPresses';

export const presses = createPresses(FocusLiveNotification);

/** The running workout as it is saved this moment: the screen's copy may be from before the last press. */
export function savedDraft(owner: string, id: string): Draft | undefined {
  try {
    const book = workoutSnapshot(owner), programs = programSnapshot(owner);
    const live = book && liveOf(book);
    if (live?.id === id) return live;
    const program = programs && programDraft(programs);
    return program?.program && program.draft.id === id ? program.draft : undefined;
  } catch { return; }
}

/** Applies what is pressed in the status bar: as it is pressed, on a start of the app and on the way back to it. */
export function useWorkoutPresses(owner: string | undefined) {
  useEffect(() => {
    if (!owner || !FocusLiveNotification?.workoutPresses) return;
    const apply = () => {
      if (recordOwner() !== owner) return;
      // Both books, or neither: what one alone says of a workout with warm-ups would be wrong.
      void presses.apply(owner, (id, list) => accessWorkoutPair(owner, pair => pressSaved(pair, id, list)));
    };
    const pressed = FocusLiveNotification.addListener('onWorkoutPress', apply);
    const state = AppState.addEventListener('change', next => { if (next === 'active') apply(); });
    apply();
    return () => { pressed.remove(); state.remove(); };
  }, [owner]);
}
