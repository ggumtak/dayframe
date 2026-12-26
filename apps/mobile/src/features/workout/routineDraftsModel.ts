import { equalData } from '../../../../../packages/shared/dayChanges.ts';
import { readWorkout, routinesKey } from '../../../../../packages/shared/workout.ts';
import { encodeProgramPage, type ExerciseGroups, groupsKey, ProgramError, type RoutineGroups } from '../../../../../packages/shared/workoutProgram.ts';
import { archive, type Draft, type Entry, exerciseLabel, openDraft } from './model.ts';
import { initialGroups } from './program/live.ts';
import { type NewExercise, readNewExercise } from './register.ts';
import { routineSlots, saveRegularEntry, type WorkoutPair } from './program/regular.ts';
import { matchGroups, storedGroups } from './program/state.ts';
import { conflictCopy } from './state.ts';

/** Only routine fields. Editor IDs are temporary, so the groups travel with the edited positions. */
export type RoutineDraft = {
  source: Entry | null;
  before: RoutineGroups | null;
  edited: Entry;
  slots: RoutineGroups['slots'] | null;
  /** A new exercise typed but not added yet. An older app ignores it. */
  adding?: NewExercise;
};
export type RoutineDrafts = { version: 1; owner: string; drafts: Record<string, RoutineDraft> };
export const routineKey = (source: Entry | null) => source ? 'routine:' + source.id : 'new';

export function snapshotRoutine(draft: Draft, meta: ExerciseGroups[] | undefined, before?: RoutineGroups, adding?: NewExercise): RoutineDraft {
  // A name can still be empty and a number can still be mid-entry. Only 저장 normalizes them.
  const edited: Entry = {
    id: draft.id, name: draft.name, start: 0, end: 0,
    blocks: draft.blocks.map(block => block.map(ex => [exerciseLabel(ex.name, ex.note),
      ex.sets.map(s => [s.kg, s.reps, s.seconds, s.done])])),
  };
  return { source: draft.source, before: before ?? null, edited, slots: meta ? routineSlots(edited, meta) : null, ...(adding && { adding }) };
}

export function resumeRoutine({ source, before, edited, slots }: RoutineDraft) {
  const initial = { ...openDraft(edited, false, []), source };
  const details = slots ? initialGroups(initial, { id: edited.id, basis: edited, slots }) : undefined;
  return { initial, details, before: before ?? undefined };
}

/** Ignore generated group IDs, including the plain work group supplied for an unannotated exercise. */
export function sameRoutine({ edited, slots }: RoutineDraft, saved: Entry | null, row?: RoutineGroups) {
  if (!saved) return !edited.name.trim() && !edited.blocks.length;
  if (edited.name.trim() !== saved.name.trim() || !equalData(edited.blocks, saved.blocks)) return false;
  if (!slots) return true;
  const original = matchGroups(row, saved);
  return slots.every(({ block, exercise, groups }) => {
    const prior = original?.slots.find(s => s.block === block && s.exercise === exercise)?.groups;
    const expected = prior?.map(({ id: _, ...g }) => g) ??
      [{ kind: 'work', sets: saved.blocks[block][exercise][1].length, targetRpe: null, reps: null }];
    return equalData(groups.map(({ id: _, ...g }) => g), expected);
  });
}

export function putRoutineDraft(all: RoutineDrafts | null, owner: string, key: string, next: RoutineDraft | null) {
  const drafts = all?.owner === owner ? all.drafts : {};
  if (next && !next.adding && sameRoutine(next, next.source, next.before ?? undefined)) next = null;
  if (equalData(drafts[key], next ?? undefined)) return all;
  const rest = { ...drafts };
  if (next) rest[key] = next;
  else delete rest[key];
  return { version: 1 as const, owner, drafts: rest };
}

/** Validate each slot independently, including its source and all positions used by initialGroups. */
export function parseRoutineDrafts(raw: string): RoutineDrafts | null {
  let value: RoutineDrafts;
  try { value = JSON.parse(raw); } catch { return null; }
  if (value?.version !== 1 || typeof value.owner !== 'string' || !value.owner ||
      !value.drafts || typeof value.drafts !== 'object' || Array.isArray(value.drafts)) return null;
  const drafts: Record<string, RoutineDraft> = {};
  for (const [key, item] of Object.entries(value.drafts)) {
    try {
      const { source, before, edited, slots } = item;
      if (typeof edited.name !== 'string' || key !== routineKey(source)) continue;
      const basis = { ...edited, name: edited.name.trim() || '_' };
      readWorkout(routinesKey, { version: 1, rows: [basis] });
      if (source !== null) {
        if (source.id !== edited.id || source.start !== 0) continue;
        readWorkout(routinesKey, { version: 1, rows: [source] });
      }
      if (before !== null) {
        if (!source || before.id !== source.id || !before.basis) continue;
        encodeProgramPage(groupsKey, { version: 1, rows: [before] });
      }
      if (slots !== null) {
        if (slots.length !== edited.blocks.flat().length) continue;
        // Validate the groups against their positions. A v1 routine ID need not be a valid program ID.
        const layout = { ...basis, id: 'draft' };
        // The encoder checks size last. A valid edit that is too large to save still needs to reopen for correction.
        try { encodeProgramPage(groupsKey, { version: 1, rows: [{ id: layout.id, basis: layout, slots }] }); }
        catch (error) { if (!(error instanceof ProgramError && error.code === 'limit')) continue; }
      }
      const adding = readNewExercise(item.adding);
      const draft = { source, before, edited, slots, ...(adding && { adding }) };
      if (adding || !sameRoutine(draft, source, before ?? undefined)) drafts[key] = draft;
    } catch { /* A damaged edit must not hide the other routines. */ }
  }
  return { version: 1, owner: value.owner, drafts };
}

/** saveEntry already protects changed/deleted routines. A group-only edit can leave the entry identical. */
export function saveRoutineEdit(pair: WorkoutPair, draft: Draft, meta: ExerciseGroups[], date: string, before?: RoutineGroups) {
  if (draft.source && !equalData(storedGroups(pair.programs, draft.source.id), before)) {
    const { id, name } = conflictCopy(archive(draft, true, 0));
    return saveRegularEntry(pair, { ...draft, id, name, source: null }, meta, date);
  }
  return saveRegularEntry(pair, draft, meta, date, before);
}
