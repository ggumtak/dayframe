import { useEffect } from 'react';
import { AppState } from 'react-native';

import { accessPrograms, accessWorkoutPair, accessWorkouts, programSnapshot, recordOwner, workoutSnapshot } from '@/features/sync/storage';

import FocusLiveNotification, { type WorkoutPress } from '../../../modules/focus-live-notification';
import type { Draft } from './model';
import { programDraft } from './program/state';
import { liveOf } from './state';
import { createPresses, pressSaved } from './workoutPresses';

export const presses = createPresses(FocusLiveNotification);

async function save(owner: string, session: string, list: WorkoutPress[]) {
  const pair = await accessWorkoutPair(owner).catch(async error => {
    // Without the program book only a plain workout can be told apart.
    const workouts = await accessWorkouts(owner);
    if (liveOf(workouts)?.id !== session) throw error;
    return { workouts, programs: null };
  });
  if (!pair.programs) return accessWorkouts(owner, book => pressSaved({ workouts: book, programs: new Map() }, session, list).workouts);
  if (liveOf(pair.workouts)?.id === session) return accessWorkoutPair(owner, now => pressSaved(now, session, list));
  return accessPrograms(owner, book => pressSaved({ workouts: new Map(), programs: book }, session, list).programs);
}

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
      if (recordOwner() === owner && presses.waiting()) void presses.apply((session, list) => save(owner, session, list));
    };
    const pressed = FocusLiveNotification.addListener('onWorkoutPress', apply);
    const state = AppState.addEventListener('change', next => { if (next === 'active') apply(); });
    apply();
    return () => { pressed.remove(); state.remove(); };
  }, [owner]);
}
