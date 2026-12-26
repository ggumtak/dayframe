import type { WorkoutLivePayload } from '../../../modules/focus-live-notification';
import type { Draft } from './model.ts';
import { type ProgramBook, programLiveKey, programPages } from './program/replica.ts';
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

/**
 * Both running drafts as they are on the disk, each read on its own: one that fails says nothing about the other.
 * `read` rejects a row whose parts are not all there.
 */
export async function savedBooks(read: (key: string) => Promise<string | null>, owner: string): Promise<PillBooks> {
  async function book<P>(pages: { prefixFor(owner: string): string; readRow(key: string, raw: string): P }, key: string) {
    const raw = await read(pages.prefixFor(owner) + key);
    return new Map(raw === null ? [] : [[key, pages.readRow(key, raw)]]);
  }
  const [workouts, programs] = await Promise.allSettled([book(workoutPages, liveKey), book(programPages, programLiveKey)]);
  return {
    // It may still run.
    workouts: workouts.status === 'fulfilled' ? workouts.value : null,
    // An unreadable program runs nothing.
    programs: programs.status === 'fulfilled' ? programs.value : new Map(),
  };
}

type Native = { showWorkout?(pill: WorkoutLivePayload): boolean | void; dismissWorkout?(): void };
export interface PillRecords {
  /** What is open of the account's records; undefined once the account is not the open one. */
  books(): PillBooks | undefined;
  /** What the disk says, read without opening the books: on a start no screen may need them, least of all offline. */
  saved(): Promise<PillBooks>;
  /** Done once the alert at the end of the rest is cancelled or planned for the last change. */
  alert(): Promise<unknown>;
  onChange(fn: () => void): () => void;
  /** The app is in front again. */
  onReturn(fn: () => void): () => void;
}
/** An alert that takes longer waits for something else, such as an answer to Android's question. */
const ALERT_MS = 2000;

/**
 * The running workout in the status bar. Nothing on the web or in an installed app from before the workout had a slot
 * of its own.
 */
export function createPill(native: Native | null, clock: () => number = Date.now) {
  let left = false;
  let restart: (() => void) | undefined;
  return {
    /** Takes it down. Nothing brings it back before `resume`, whatever is still being saved. */
    drop() {
      left = true;
      try { native?.dismissWorkout?.(); } catch { /* Signing out goes on. */ }
    },
    /** An account's records are open. */
    resume() {
      if (!left) return;
      left = false;
      restart?.();
    },
    /** Passes each change on once, until the returned function is called. */
    watch(records: PillRecords) {
      if (!native?.showWorkout || !native.dismissWorkout) return;
      let last: string | undefined;
      let start: PillBooks | undefined;
      let ended = false;
      let waiting = false;
      const refresh = () => {
        if (ended) return;
        try {
          const open = left ? undefined : records.books();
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
      // The sound at the end of a rest comes first: drawing holds everything up for a moment. A listener after this one
      // may be what sets the alert, so it is asked for once all have run.
      const later = async () => {
        if (waiting) return;
        waiting = true;
        await Promise.resolve();
        let alert: Promise<unknown> | undefined;
        while (alert !== records.alert()) {
          alert = records.alert();
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([alert, new Promise(done => { timer = setTimeout(done, ALERT_MS); })]).catch(() => {});
          clearTimeout(timer);
        }
        waiting = false;
        refresh();
      };
      const begin = () => {
        void records.saved().then(books => {
          if (!left && records.books()) start = books;
          return later();
        }).catch(() => { /* The books tell once they are open. */ });
      };
      const stops = [records.onChange(() => {
        // At once, so that nothing read of an account outlives it.
        if (left || !records.books()) refresh();
        else void later();
      }), records.onReturn(() => {
        // Notifications may have been allowed meanwhile, or this one stopped with the app.
        if (last !== 'null') last = undefined;
        void later();
      })];
      restart = begin;
      void later();
      begin();
      // Swiping the app away ends this too, but not the workout.
      return () => {
        ended = true;
        if (restart === begin) restart = undefined;
        stops.forEach(stop => stop());
      };
    },
  };
}
