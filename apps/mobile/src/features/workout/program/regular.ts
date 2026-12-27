import { equalData } from '../../../../../../packages/shared/dayChanges.ts';
import {
  type ExerciseGroups, type ProgramDraft, ProgramError, type Readiness, type RoutineGroups, type SessionExtra,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { archive, type Draft, type Entry, uid } from '../model.ts';
import { archiveBlocks } from '../rounds.ts';
import { sourceSlot } from '../alternatives.ts';
import { finish, history, liveOf, routines, saveEntry, saveLive, type WorkoutBook } from '../state.ts';
import { reconcile } from './live.ts';
import { extraFor, groupsFor, logFromDraft, type ProgramBook, programDraft, readinessOf, saveGroups, saveProgramDraft, saveReadiness, saveSession, withoutSeconds } from './state.ts';

export type WorkoutPair = { workouts: WorkoutBook; programs: ProgramBook };

// A downgrade can change only the v1 half. Preserve the detached snapshot
// for recovery, but never attach it silently to a different set or session.
export function regularDraft(pair: WorkoutPair) {
  const snapshot = programDraft(pair.programs);
  if (!snapshot || snapshot.program) return null;
  const live = liveOf(pair.workouts);
  if (equalData(snapshot.draft, live)) return snapshot;
  // The v1 journal can contain a last keystroke newer than the atomic pair.
  // Only the text can differ. No set or session reassignment is allowed.
  if (!live) throw new ProgramError('changed');
  const withoutMemos = (d: Draft) => ({ ...d,
    blocks: d.blocks.map(block => block.map(ex => ({ ...ex, memo: undefined }))),
  });
  if (!equalData(withoutMemos(live), withoutMemos(snapshot.draft))) throw new ProgramError('changed');
  return { ...snapshot, draft: live };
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

/** One written on another screen since `before` was read is not replaced. */
function sameReading(book: ProgramBook, { date, readinessId }: ProgramDraft, before?: Readiness) {
  if (readinessOf(book, date).find(row => row.id === readinessId)?.id !== before?.id) throw new ProgramError('changed');
}
// 오늘 컨디션 joins the workout as it is stored at that moment, so a set recorded meanwhile stays.
export function rateProgram(book: ProgramBook, expectedId: string, value: Readiness, before?: Readiness): ProgramBook {
  const running = programDraft(book);
  if (!running?.program) throw new ProgramError('changed');
  sameReading(book, running, before);
  return saveProgramDraft(saveReadiness(book, value, before), { ...running, readinessId: value.id }, expectedId);
}
export function rateRegular(pair: WorkoutPair, expectedId: string, value: Readiness, before?: Readiness): WorkoutPair {
  const running = regularDraft(pair);
  if (!running) throw new ProgramError('changed');
  sameReading(pair.programs, running, before);
  return saveRegularDraft({ ...pair, programs: saveReadiness(pair.programs, value, before) }, { ...running, readinessId: value.id }, expectedId);
}

// A v1 app may have archived or discarded a draft. Only an explicit
// recovery can claim the detached annotations, and only for an exact match.
export function recoverRegular(pair: WorkoutPair, expected: ProgramDraft): WorkoutPair {
  const before = programDraft(pair.programs);
  if (liveOf(pair.workouts) || !before || before.program || !equalData(expected, before)) throw new ProgramError('changed');
  const programs = saveProgramDraft(pair.programs, null, before.draft.id);
  const entry = history(pair.workouts).find(e => e.id === before.draft.id);
  if (entry) {
    const result = logFromDraft(before, entry.end);
    if ('basis' in result && equalData(entry, result.basis) && !extraFor(programs, entry)) {
      return { ...pair, programs: saveSession(programs, result) };
    }
  }
  // Never revive a deleted ID or overwrite a different completed session.
  const draft = { ...before.draft, id: uid() };
  return saveRegularDraft({ ...pair, programs }, { ...before, draft });
}

const annotated = (meta: ExerciseGroups[]) => meta.some(ex =>
  ex.sets.some(s => s.actualRpe != null) || ex.groups.some(g => g.kind !== 'work' || g.reps || g.targetRpe));

export function finishRegular(pair: WorkoutPair, expectedId: string, updateRoutine: boolean, end: number): WorkoutPair {
  const live = regularDraft(pair);
  if (!live || live.draft.id !== expectedId) throw new ProgramError('changed');
  const extra = logFromDraft(live, end);
  if (!('basis' in extra)) throw new ProgramError('changed');
  const workouts = finish(pair.workouts, live.draft, updateRoutine, end, extra.basis);
  if (!equalData(extra.basis, history(workouts).find(row => row.id === extra.id)))
    throw new ProgramError('changed');
  const record = live.readinessId || annotated(live.exercises) ? saveSession(pair.programs, extra) : pair.programs;
  let programs = saveProgramDraft(record, null, expectedId);
  const source = live.draft.source;
  if (updateRoutine && source) {
    const before = routines(pair.workouts);
    const plan = routines(workouts).find(p => !before.includes(p) && (p.id === source.id || !before.some(b => b.id === p.id)));
    if (plan) {
      const blocks = archiveBlocks(live.draft.blocks, member => !!sourceSlot(source, member.id));
      const groups = reconcile({ ...live.draft, blocks }, live.exercises);
      programs = writeRoutine(programs, plan, groups, plan.id === source.id ? groupsFor(programs, source) : undefined);
    }
  }
  return { workouts, programs };
}

export function routineSlots(basis: Entry, meta: ExerciseGroups[]) {
  let n = 0;
  return basis.blocks.flatMap((block, i) => block.map((_, j) =>
    ({ block: i, exercise: j, groups: meta[n++].groups })));
}

function writeRoutine(book: ProgramBook, basis: Entry, meta: ExerciseGroups[], before?: RoutineGroups) {
  const slots = routineSlots(basis, meta);
  if (!before && !slots.some(s => s.groups.some(g => g.kind !== 'work' || g.targetRpe || g.reps))) return book;
  return saveGroups(book, { id: basis.id, basis, slots }, before);
}

// Keep the v1 saveEntry conflict-copy behavior. Bind any annotations to
// the actual saved ID, never to a concurrently changed original.
export function saveRegularEntry(pair: WorkoutPair, draft: Draft, meta: ExerciseGroups[], date: string,
  before?: RoutineGroups | SessionExtra): WorkoutPair {
  const historyEdit = !!draft.start;
  const { blocks } = draft;
  const entry = archive({ ...draft, blocks: historyEdit ? withoutSeconds(blocks, meta) : blocks }, !historyEdit, draft.source?.end ?? 0);
  const workouts = saveEntry(pair.workouts, entry, draft.source ?? undefined);
  const list = historyEdit ? history : routines;
  const saved = list(workouts).find(e => e.id === entry.id);
  const basis = equalData(saved, entry) ? entry :
    list(workouts).find(e => !list(pair.workouts).some(p => p.id === e.id));
  if (!basis) throw new ProgramError('changed');
  if (basis.id !== entry.id) before = undefined;
  let programs = pair.programs;
  if (!historyEdit) {
    programs = writeRoutine(programs, basis, meta, before && 'slots' in before ? before : undefined);
  } else {
    const old = before && 'blocks' in before ? before : undefined;
    if (!old && !annotated(meta)) return { workouts, programs };
    const result = logFromDraft({ version: 1, date: old?.date ?? date, draft, exercises: meta,
      ...(old?.readinessId ? { readinessId: old.readinessId } : {}) }, basis.end);
    if (!('basis' in result)) throw new ProgramError();
    delete result.routineId;
    if (old?.routineId) result.routineId = old.routineId;
    programs = saveSession(programs, { ...result, basis, id: basis.id, name: basis.name }, old);
  }
  return { workouts, programs };
}

// Explicit default replacement and undo change the live source, but do not
// change the number or order of its sets.
export function rebindDefault(pair: WorkoutPair, workouts: WorkoutBook, draft: ProgramDraft): WorkoutPair {
  const current = liveOf(workouts);
  if (current?.id !== draft.draft.id) throw new ProgramError('changed');
  let programs = saveProgramDraft(pair.programs, { ...draft, draft: current }, current.id);
  const before = draft.draft.source;
  if (before && current.source && current.source.id === before.id && !equalData(before, current.source)) {
    const info = groupsFor(programs, before);
    if (info) programs = saveGroups(programs, { ...info, basis: current.source }, info);
  }
  return { workouts, programs };
}
