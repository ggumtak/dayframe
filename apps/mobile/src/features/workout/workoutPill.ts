import type { WorkoutLivePayload } from '../../../modules/focus-live-notification';
import type { Draft } from './model.ts';
import type { ProgramBook } from './program/replica.ts';
import { programDraft } from './program/state.ts';
import { liveOf, type WorkoutBook } from './state.ts';

/** The live screen calls a workout without a checked set for so long forgotten too (`clocks`). */
const FORGOTTEN_MS = 6 * 3600_000;

/** What the status bar shows of the running workout, routine or program. Null: none. Undefined: not known yet. */
export function workoutPill(workouts: WorkoutBook | null | undefined, programs: ProgramBook | null | undefined, now: number) {
  if (workouts === undefined) return;
  const routine = workouts && liveOf(workouts);
  // A program still loading may be the one that runs.
  if (!routine && programs === undefined) return;
  const program = !routine && programs ? programDraft(programs) : null;
  const draft: Draft | null | undefined = routine || (program?.program ? program.draft : null);
  // An unreadable book may hold the running workout. Both are gone only once the account's records are erased.
  if (!draft && !workouts && programs) return;
  const until = draft ? draft.lastAction + FORGOTTEN_MS : 0;
  if (!draft || until <= now) return null;
  // No exercise, set or memo: the lock screen shows it.
  return { session: draft.id, title: draft.name, startedAt: draft.start, restEnd: draft.rest?.end ?? 0, until };
}

type Native = { showWorkout?(pill: WorkoutLivePayload): void; dismissWorkout?(): void };

/**
 * Passes each change on once. A burst of rest steps is one: only its saved end gets here (restSteps.ts). Nothing on the
 * web or in an installed app from before the workout had a slot of its own.
 */
export function followPill(native: Native | null, read: () => WorkoutLivePayload | null | undefined) {
  if (!native?.showWorkout || !native.dismissWorkout) return;
  let last: string | undefined;
  return () => {
    try {
      const pill = read();
      if (pill === undefined) return;
      const key = JSON.stringify(pill);
      if (key === last) return;
      if (pill) native.showWorkout?.(pill);
      else native.dismissWorkout?.();
      last = key;
    } catch { /* An unreadable workout says nothing about the one shown. */ }
  };
}
