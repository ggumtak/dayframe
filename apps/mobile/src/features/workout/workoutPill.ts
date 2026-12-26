import type { WorkoutLivePayload } from '../../../modules/focus-live-notification';
import type { Draft } from './model.ts';
import { type ProgramBook, programLiveKey } from './program/replica.ts';
import { peekProgram } from './program/state.ts';
import { liveKey, liveOf, type WorkoutBook, workoutPages } from './state.ts';

/** The live screen calls a workout without a checked set for so long forgotten too (`clocks`). */
const FORGOTTEN_MS = 6 * 3600_000;

export interface PillBooks { workouts: WorkoutBook | null | undefined; programs: ProgramBook | null | undefined }

/** What the status bar shows of the running workout, routine or program. Null: none. Undefined: not known yet. */
export function workoutPill({ workouts, programs }: PillBooks, now: number): WorkoutLivePayload | null | undefined {
  if (workouts === undefined) return;
  const routine = workouts && liveOf(workouts);
  // A program still loading may be the one that runs.
  if (!routine && programs === undefined) return;
  const draft: Draft | null | undefined = routine || (programs && peekProgram(programs)?.draft);
  // An unreadable book may hold the running workout. Both are gone only once the account's records are erased.
  if (!draft && !workouts && programs) return;
  const until = draft ? draft.lastAction + FORGOTTEN_MS : 0;
  if (!draft || until <= now) return null;
  // No exercise, set or memo: the lock screen shows it.
  return {
    session: draft.id, title: draft.name, startedAt: draft.start,
    restStart: draft.rest?.start ?? 0, restEnd: draft.rest?.end ?? 0, until,
  };
}

/** Both running drafts as they are on the disk. `whole`: no part of the row was lost. */
export function savedBooks(workout: string | null, program: string | null, whole = true): PillBooks {
  let workouts: WorkoutBook | null = null;
  let programs: ProgramBook = new Map();
  try {
    if (workout !== null) {
      const row = JSON.parse(workout);
      workoutPages.readPage(liveKey, row.pending ?? row.base);
      workouts = new Map([[liveKey, row]]);
    } else if (whole) workouts = new Map();
  } catch { /* It may still run. */ }
  try {
    if (program !== null) programs = new Map([[programLiveKey, JSON.parse(program)]]);
  } catch { /* An unreadable program runs nothing. */ }
  return { workouts, programs };
}

type Native = { showWorkout?(pill: WorkoutLivePayload): boolean | void; dismissWorkout?(): void };
export interface PillRecords {
  /** What is open of the account's records; undefined once the account is not the open one. */
  books(): PillBooks | undefined;
  /** What the disk says, read without opening the books: on a start no screen may need them, least of all offline. */
  saved(): Promise<PillBooks>;
  onChange(fn: () => void): () => void;
  /** The app is in front again. */
  onReturn(fn: () => void): () => void;
}

/**
 * Passes each change on once, until the returned function is called. Nothing on the web or in an installed app from
 * before the workout had a slot of its own.
 */
export function keepPill(native: Native | null, records: PillRecords, clock: () => number = Date.now) {
  if (!native?.showWorkout || !native.dismissWorkout) return;
  let last: string | undefined;
  let start: PillBooks | undefined;
  let ended = false;
  const refresh = () => {
    if (ended) return;
    try {
      const open = records.books();
      // Its notification goes with the account. Should the same one come back, it is shown again.
      if (!open) { last = start = undefined; return; }
      // Until a book is opened, what was on the disk at the start holds: only an open book can change it.
      const pill = workoutPill({
        workouts: open.workouts === undefined ? start?.workouts : open.workouts,
        programs: open.programs === undefined ? start?.programs : open.programs,
      }, clock());
      if (pill === undefined) return;
      const key = JSON.stringify(pill);
      if (key === last) return;
      last = key;
      if (!pill) native.dismissWorkout?.();
      // Not allowed yet: asked again when it may have changed.
      else if (native.showWorkout?.(pill) === false) last = undefined;
    } catch { /* An unreadable workout says nothing about the one shown. */ }
  };
  const stops = [records.onChange(refresh), records.onReturn(() => {
    // Notifications may have been allowed meanwhile, or this one stopped with the app.
    if (last !== 'null') last = undefined;
    refresh();
  })];
  refresh();
  void records.saved().then(books => {
    if (records.books()) start = books;
    refresh();
  }).catch(() => { /* The books tell once they are open. */ });
  // Swiping the app away ends this too, but not the workout.
  return () => { ended = true; stops.forEach(stop => stop()); };
}
