import { accessPrograms, accessWorkoutPair, accessWorkouts, programProtection, programsBroken, programSnapshot, workoutJournal, workoutSnapshot } from '@/features/sync/storage';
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
  programs: programsBroken(owner) || programProtection(owner)?.has(programLiveKey) ? unreadable : programSnapshot(owner),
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
      let undo: DefaultUndo | undefined, kept: Kept | undefined;
      await journal.checkpoint(access(owner, where.place, pair => {
        const saved = preferred ? keepPreferred(pair, where, draft, meta, preferred) : { pair: keepRunning(pair, where, draft, meta), undo };
        undo = saved.undo;
        kept = readRunning(saved.pair, id, where.date);
        return saved.pair;
      }));
      const saved = undo;
      if (saved) showToast(saved.before ? copy.defaultSaved : copy.defaultCopy, { actionLabel: copy.undo, onAction: () => {
        void access(owner, where.place, pair => undoPreferred(pair, where.place, saved)).catch(() => showToast(copy.undoError, { tone: 'error' }));
      } });
      return { draft: kept!.draft, exercises: where.place === 'plain' ? [] : kept!.exercises };
    },
    note: value => journal.live(value),
    presses: () => presses.read(owner, id),
    answer: presses.done,
  };
}

/** The running workouts, each once, from when it is first asked for until it is over. */
const running = new Map<string, RunningDraft>();
function create(owner: string, kept: Kept) {
  const key = owner + ' ' + kept.draft.id;
  const it = createRunning(kept, disk(owner, kept.draft.id, kept.place === 'program'), () => { running.delete(key); });
  running.set(key, it);
  return it;
}
/** The running workout `id`, the same one for all who ask. Null: it runs no more. Undefined: that cannot be said now. */
function find(owner: string, id: string, date?: string) {
  const key = owner + ' ' + id, it = running.get(key);
  const books = runningBooks(owner), kept = readRunning(books, id, it?.date() || date);
  if (kept) {
    it?.reread(kept);
    return it ?? create(owner, kept);
  }
  if (!books.workouts || !books.programs || books.programs === unreadable) return;
  running.delete(key);
  return null;
}
/** For its screen, which was given `draft`. `date`: the day of its first notes. */
export const openRunning = (owner: string, draft: Draft, date: string) => find(owner, draft.id, date) ??
  running.get(owner + ' ' + draft.id) ?? create(owner, { place: 'plain', date, draft, exercises: [], sure: false, locked: true });

/** Its notes could not be read as its screen opened. They may be now. */
export const readAgain = (owner: string, id: string, date: string) => void find(owner, id, date)?.now();

/** The account is being left. Only what could not be saved stays. */
export function leaveRunning(owner: string) {
  for (const [key, it] of running) if (key.startsWith(owner + ' ') && it.clean()) running.delete(key);
}

/**
 * Takes in what was pressed in the status bar, saves what could not be saved before, and opens what is closed: at once
 * for a workout that is there already, so nothing done on its screen comes before it.
 */
export async function catchUp(owner: string) {
  const here = () => [...running].filter(([key]) => key.startsWith(owner + ' ')).map(([, it]) => it);
  const again = () => here().forEach(it => { if (find(owner, it.shown().draft.id) !== null) void it.catchUp(); });
  again();
  if (here().some(it => it.shown().closed === 'notes')) {
    await accessWorkoutPair(owner).catch(() => {});
    again();
  }
  await presses.apply(owner, async () => {
    // Both books, or neither: what one alone says of a workout with warm-ups would be wrong. Unless there is no more to come.
    await accessWorkoutPair(owner).catch(error => { if (!programsBroken(owner)) throw error; });
    return id => find(owner, id);
  });
}

/**
 * `end`: when that was asked for, 0 for the time of its last set. It never ends before that one. `update`: 루틴에도 반영.
 * `archiveOnly`: its program does not go on.
 */
export const finishWorkout = (owner: string, where: Where, { draft, meta }: Held, update: boolean, end: number, archiveOnly: boolean) =>
  access(owner, where.place, pair =>
    finishRunning(keepRunning(pair, where, draft, meta), where.place, draft, Math.max(end, draft.lastAction), update, archiveOnly));
export const discardWorkout = (owner: string, { place }: Where, id: string) => access(owner, place, pair => dropRunning(pair, place, id));
