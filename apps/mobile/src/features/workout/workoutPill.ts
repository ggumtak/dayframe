import type { WorkoutLivePayload } from '../../../modules/focus-live-notification';
import type { Draft } from './model.ts';
import { type ProgramBook, programLiveKey, programPages } from './program/replica.ts';
import { peekProgram } from './program/state.ts';
import { liveKey, liveOf, type WorkoutBook, workoutPages } from './state.ts';
import { runningNotes, sessionName, workoutSteps } from './workoutPresses.ts';

/** The live screen calls a workout without a checked set for so long forgotten too (`clocks`). */
const FORGOTTEN_MS = 6 * 3600_000;

/** The alert at the end of a rest. Android sets it by itself for one that a press in the status bar starts. */
export const restAlert = { title: '운동 휴식 끝', body: '다음 세트 시간이에요.' };

export interface PillBooks { workouts: WorkoutBook | null | undefined; programs: ProgramBook | null | undefined }

/**
 * What the status bar shows of the running workout, routine or program. Null: none. Undefined: not known yet.
 * `buttons`: whether the installed app has any there.
 */
export function workoutPill({ workouts, programs }: PillBooks, now: number, buttons = false): WorkoutLivePayload | null | undefined {
  if (workouts === undefined) return;
  const routine = workouts && liveOf(workouts);
  // A program still loading may be the one that runs.
  if (!routine && programs === undefined) return;
  const program = routine ? null : programs && peekProgram(programs);
  const draft: Draft | null | undefined = routine || program?.draft;
  // An unreadable book may hold the running workout. Both are gone only once the account's records are erased.
  if (!draft && !workouts && programs) return;
  const until = draft ? draft.lastAction + FORGOTTEN_MS : 0;
  if (!draft || until <= now) return null;
  const pill = {
    session: draft.id, title: draft.name, startedAt: draft.start,
    restStart: draft.rest?.start ?? 0, restEnd: draft.rest?.end ?? 0, until,
  };
  // Which sets are warm-ups may stand in the other book: no buttons before that is known.
  if (!buttons || programs === undefined) return pill;
  // The lock screen shows it: the set to do now, never a memo.
  const notes = program ? program.exercises : workouts ? runningNotes({ workouts, programs: programs ?? new Map() }) : [];
  const steps = workoutSteps(draft, notes, FORGOTTEN_MS);
  return steps ? { ...pill, steps, alertTitle: restAlert.title, alertBody: restAlert.body } : pill;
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

type Native = {
  showWorkout?(pill: WorkoutLivePayload): boolean | void; dismissWorkout?(): void;
  /** Missing before the buttons. */
  workoutPresses?(): unknown;
};
export interface PillRecords {
  owner: string;
  /** What is open of the account's records; undefined once the account is not the open one. */
  books(): PillBooks | undefined;
  /** What the disk says, read without opening the books: on a start no screen may need them, least of all offline. */
  saved(): Promise<PillBooks>;
  /** Its listeners run after the one that cancels or plans the alert at the end of the rest. */
  onChange(fn: () => void): () => void;
  /** The app is in front again. */
  onReturn(fn: () => void): () => void;
}
/**
 * Once all listeners of a change have run and Android has been told of the alert, which it is a moment later. Its answer
 * is not waited for: the app may be gone before it comes.
 */
const afterAlert = (fn: () => void) => void Promise.resolve().then(fn);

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
      afterAlert(() => { try { native?.dismissWorkout?.(); } catch { /* Signing out goes on. */ } });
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
      const refresh = () => {
        if (ended) return;
        try {
          const open = left ? undefined : records.books();
          // Its notification goes with the account. Should the same one come back, it is shown again.
          if (!open) { last = start = undefined; return; }
          // Until a book is opened, what was on the disk at the start holds: only an open book can change it.
          const drawn = workoutPill({
            workouts: open.workouts === undefined ? start?.workouts : open.workouts,
            programs: open.programs === undefined ? start?.programs : open.programs,
          }, clock(), !!native.workoutPresses);
          // A press comes back with it, and must find the account it was made in.
          const pill = drawn && native.workoutPresses ? { ...drawn, session: sessionName(records.owner, drawn.session) } : drawn;
          if (pill === undefined) return;
          const key = JSON.stringify(pill);
          if (key === last) return;
          last = key;
          if (!pill) native.dismissWorkout?.();
          // Not allowed yet: asked again when it may have changed.
          else if (native.showWorkout?.(pill) === false) last = undefined;
        } catch { /* An unreadable workout says nothing about the one shown. */ }
      };
      const begin = () => {
        void records.saved().then(books => {
          if (!left && records.books()) start = books;
          refresh();
        }).catch(() => { /* The books tell once they are open. */ });
      };
      const stops = [records.onChange(() => {
        // At once, so that nothing read of an account outlives it.
        if (left || !records.books()) refresh();
        else afterAlert(refresh);
      }), records.onReturn(() => {
        // Notifications may have been allowed meanwhile, or this one stopped with the app.
        if (last !== 'null') last = undefined;
        refresh();
      })];
      restart = begin;
      refresh();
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
