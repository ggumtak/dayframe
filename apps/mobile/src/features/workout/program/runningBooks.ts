import type { ExerciseGroups } from '../../../../../../packages/shared/workoutProgram.ts';
import type { Draft, Entry } from '../model.ts';
import { type DefaultUndo, finish, liveOf, saveDefault, saveLive, saveProgress, undoDefault, type WorkoutBook } from '../state.ts';
import { initialGroups, supportsGroups } from './live.ts';
import { finishRegular, rebindDefault, regularDraft, saveRegularDraft, type WorkoutPair } from './regular.ts';
import { type ProgramBook, programLiveKey } from './replica.ts';
import { finishProgram, peekProgram, programDraft, saveProgramDraft } from './state.ts';

/** Null: there is none any more. Undefined: not read yet, or the disk failed. */
export interface RunningBooks { workouts: WorkoutBook | null | undefined; programs: ProgramBook | null | undefined }

/**
 * Where a running workout is kept: a program in the program book, a routine in the workout book, alone (`plain`) or
 * together with the notes about its sets (`noted`).
 */
export type Place = 'program' | 'noted' | 'plain';
export interface Where { place: Place; /** The day its first notes are for. */ date: string }
export interface Kept extends Where {
  draft: Draft; exercises: ExerciseGroups[];
  /** Everything about its sets is known. Not so while its notes cannot be read, or no longer fit it. */
  sure: boolean;
  /** The book of its notes has not been read, which may work the next time. Changed or finished before, it would lose them. */
  locked: boolean;
}

/**
 * In place of a program book that was read and cannot be understood: damaged, or from a newer version. That does not pass,
 * so a workout goes on without its notes and leaves the book alone.
 */
export const unreadable: ProgramBook = new Map([[programLiveKey, { revision: 0, pending: '?' }]]);

/** The running workout `id`. One without notes gets its first ones for `date`. */
export function readRunning({ workouts, programs }: RunningBooks, id: string, date = ''): Kept | undefined {
  const program = programs && peekProgram(programs);
  if (program?.draft.id === id) return { place: 'program', date, draft: program.draft, exercises: program.exercises, sure: true, locked: false };
  const draft = workouts && liveOf(workouts);
  if (draft?.id !== id) return;
  const plain = { place: 'plain' as const, date, draft, exercises: [], locked: false };
  if (!programs) return { ...plain, sure: false, locked: true };
  try {
    const noted = regularDraft({ workouts: workouts!, programs });
    if (noted) return { ...plain, place: 'noted', draft: noted.draft, exercises: noted.exercises, sure: true };
  } catch {
    try { return { ...plain, sure: programDraft(programs)?.draft.id !== id }; }
    catch { return { ...plain, sure: false }; }
  }
  return { ...plain, sure: true, ...date && !program && supportsGroups(draft) && { place: 'noted', exercises: initialGroups(draft) } };
}

/** The workout as it is now, over the one kept there. 오늘 컨디션 and the routine it came from stay as they are kept. */
export function keepRunning(pair: WorkoutPair, { place, date }: Where, draft: Draft, exercises: ExerciseGroups[]): WorkoutPair {
  if (place === 'plain') return { ...pair, workouts: saveProgress(pair.workouts, draft) };
  if (place === 'program') {
    const kept = programDraft(pair.programs);
    if (!kept?.program) throw new Error('Workout changed');
    return { ...pair, programs: saveProgramDraft(pair.programs, { ...kept, draft, exercises }, draft.id) };
  }
  const source = liveOf(pair.workouts)?.source ?? null;
  return saveRegularDraft(pair, { version: 1, date, ...regularDraft(pair), draft: { ...draft, source }, exercises }, draft.id);
}

/** Replaces an exercise of the routine for good. One chosen before it may be in there by the time it is saved. */
export type Preferred = (routine: Entry) => Entry;
export function keepPreferred(pair: WorkoutPair, { place, date }: Where, draft: Draft, exercises: ExerciseGroups[], choose: Preferred) {
  const source = liveOf(pair.workouts)?.source;
  if (!source) throw new Error('Workout changed');
  const { book, undo } = saveDefault(pair.workouts, { ...draft, source }, choose(source));
  if (place !== 'noted') return { pair: { ...pair, workouts: book }, undo };
  return { pair: rebindDefault(pair, book, { version: 1, date, ...regularDraft(pair), draft: { ...draft, source }, exercises }), undo };
}
export function undoPreferred(pair: WorkoutPair, place: Place, saved: DefaultUndo): WorkoutPair {
  const workouts = undoDefault(pair.workouts, saved);
  const kept = place === 'noted' ? regularDraft(pair) : null;
  return kept?.draft.id === saved.session ? rebindDefault(pair, workouts, kept) : { ...pair, workouts };
}

/** `kept`: the workout as `keepRunning` left it, which is what is recorded. `update`: 루틴에도 반영. */
export function finishRunning(kept: WorkoutPair, place: Place, draft: Draft, end: number, update: boolean, archiveOnly: boolean): WorkoutPair {
  if (place === 'program') return { ...kept, programs: finishProgram(kept.programs, draft.id, end, undefined, archiveOnly) };
  if (place === 'noted') return finishRegular(kept, draft.id, update, end);
  return { ...kept, workouts: finish(kept.workouts, draft, update, end) };
}
export function dropRunning(pair: WorkoutPair, place: Place, id: string): WorkoutPair {
  if (place === 'program') return { ...pair, programs: saveProgramDraft(pair.programs, null, id) };
  if (place === 'noted') return saveRegularDraft(pair, null, id);
  return { ...pair, workouts: saveLive(pair.workouts, null, id) };
}
