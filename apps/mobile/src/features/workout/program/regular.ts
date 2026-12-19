import { equalData } from '../../../../../../packages/shared/dayChanges.ts';
import { type ProgramDraft, ProgramError } from '../../../../../../packages/shared/workoutProgram.ts';
import { finish, history, liveOf, saveLive, type WorkoutBook } from '../state.ts';
import { logFromDraft, type ProgramBook, programDraft, saveProgramDraft, saveSession } from './state.ts';

export type WorkoutPair = { workouts: WorkoutBook; programs: ProgramBook };

// A downgrade can change only the v1 half. Preserve the detached snapshot
// for recovery, but never attach it silently to a different set or session.
export function regularDraft(pair: WorkoutPair) {
  const snapshot = programDraft(pair.programs);
  if (!snapshot || snapshot.program) return null;
  if (!equalData(snapshot.draft, liveOf(pair.workouts))) throw new ProgramError('changed');
  return snapshot;
}

export function saveRegularDraft(pair: WorkoutPair, value: ProgramDraft | null, expectedId?: string): WorkoutPair {
  if (value?.program) throw new ProgramError();
  const before = regularDraft(pair);
  if (!before && programDraft(pair.programs)) throw new ProgramError('changed');
  return {
    workouts: saveLive(pair.workouts, value?.draft ?? null, expectedId),
    programs: saveProgramDraft(pair.programs, value, before?.draft.id),
  };
}

export function finishRegular(pair: WorkoutPair, expectedId: string, updateRoutine: boolean, end: number): WorkoutPair {
  const live = regularDraft(pair);
  if (!live || live.draft.id !== expectedId) throw new ProgramError('changed');
  const extra = logFromDraft(live, end);
  const workouts = finish(pair.workouts, live.draft, updateRoutine, end);
  if (!('basis' in extra) || !equalData(extra.basis, history(workouts).find(row => row.id === extra.id)))
    throw new ProgramError('changed');
  const programs = saveProgramDraft(saveSession(pair.programs, extra), null, expectedId);
  return { workouts, programs };
}
