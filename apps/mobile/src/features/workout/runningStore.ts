import { accessPrograms, accessWorkoutPair, accessWorkouts, programProtection, programSnapshot, workoutJournal, workoutSnapshot } from '@/features/sync/storage';
import { showToast } from '@/lib/toast';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import type { Draft } from './model';
import { copy } from './program/copy';
import { programLiveKey } from './program/replica';
import type { WorkoutPair } from './program/regular';
import {
  dropRunning, finishRunning, type Kept, keepPreferred, keepRunning, type Place, readRunning, type RunningBooks, undoPreferred, unreadable, type Where,
} from './program/runningBooks';
import { createRunning, type Disk, type Held, type RunningDraft } from './runningDraft';
import type { DefaultUndo } from './state';
import { createPresses } from './workoutPresses';

export const presses = createPresses(FocusLiveNotification);

/** What is open of the records of `owner`, as it is on the disk. */
export const runningBooks = (owner: string): RunningBooks => ({
  workouts: workoutSnapshot(owner),
  programs: programProtection(owner)?.has(programLiveKey) ? unreadable : programSnapshot(owner),
});

async function access(owner: string, place: Place, change: (pair: WorkoutPair) => WorkoutPair) {
  if (place === 'program') await accessPrograms(owner, programs => change({ workouts: new Map(), programs }).programs);
  else if (place === 'plain') await accessWorkouts(owner, workouts => change({ workouts, programs: new Map() }).workouts);
  else await accessWorkoutPair(owner, change);
}
function disk(owner: string, id: string, program: boolean): Disk {
  const journal = workoutJournal(owner, program);
  return {
    async write(where, { draft, meta }, preferred) {
      let undo: DefaultUndo | undefined;
      await journal.checkpoint(access(owner, where.place, pair => {
        if (!preferred) return keepRunning(pair, where, draft, meta);
        const saved = keepPreferred(pair, where, draft, meta, preferred);
        undo = saved.undo;
        return saved.pair;
      }));
      const saved = undo;
      if (saved) showToast(saved.before ? copy.defaultSaved : copy.defaultCopy, { actionLabel: copy.undo, onAction: () => {
        void access(owner, where.place, pair => undoPreferred(pair, where.place, saved)).catch(() => showToast(copy.undoError, { tone: 'error' }));
      } });
    },
    note: value => journal.live(value),
    presses: () => presses.read(owner, id),
    answer: presses.done,
  };
}

const running = new Map<string, RunningDraft>();
function create(owner: string, kept: Kept) {
  const key = owner + ' ' + kept.draft.id;
  const it: RunningDraft = createRunning(kept, disk(owner, kept.draft.id, kept.place === 'program'), () => {
    if (running.get(key) === it) running.delete(key);
  });
  running.set(key, it);
  return it;
}
/** The running workout `id`, the same one for all who ask. Null: it runs no more. Undefined: that cannot be said now. */
function find(owner: string, id: string, date?: string) {
  const books = runningBooks(owner), kept = readRunning(books, id, date), it = running.get(owner + ' ' + id);
  if (kept) {
    if (!it) return create(owner, kept);
    it.refresh(kept);
    return it;
  }
  return !books.workouts || !books.programs || books.programs === unreadable ? undefined : null;
}
/** For its screen, which was given `draft`. `date`: the day of its first notes. */
export const openRunning = (owner: string, draft: Draft, date: string) =>
  find(owner, draft.id, date) ?? create(owner, { place: 'plain', date, draft, exercises: [], sure: false });

/** Its notes could not be read as its screen opened. They may be now. */
export const readAgain = (owner: string, id: string, date: string) => void find(owner, id, date);

/** Applies what was pressed in the status bar, and saves what could not be saved before. */
export async function catchUp(owner: string) {
  for (const [key, it] of running) {
    if (!key.startsWith(owner + ' ') || !it.now().failed) continue;
    if (find(owner, it.now().draft.id) === null) running.delete(key);
    else void it.save();
  }
  await presses.apply(owner, async () => {
    // Both books, or neither: what one alone says of a workout with warm-ups would be wrong.
    await accessWorkoutPair(owner);
    return id => find(owner, id);
  });
}

/** `last`: it ended with its last set. `update`: 루틴에도 반영. `archiveOnly`: its program does not go on. */
export const finishWorkout = (owner: string, where: Where, { draft, meta }: Held, update: boolean, last: boolean, archiveOnly: boolean) =>
  access(owner, where.place, pair =>
    finishRunning(keepRunning(pair, where, draft, meta), where.place, draft, last ? draft.lastAction : Date.now(), update, archiveOnly));
export const discardWorkout = (owner: string, { place }: Where, id: string) => access(owner, place, pair => dropRunning(pair, place, id));
