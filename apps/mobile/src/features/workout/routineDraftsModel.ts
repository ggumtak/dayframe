import { equalData } from '../../../../../packages/shared/dayChanges.ts';
import { readWorkout, routinesKey } from '../../../../../packages/shared/workout.ts';
import { encodeProgramPage, type ExerciseGroups, groupsKey, ProgramError, type RoutineGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { AutoFields, Following } from './carry.ts';
import { archive, type Draft, type Entry, exerciseInfo, exerciseLabel, openDraft, uid } from './model.ts';
import { initialGroups, reconcile, supportsGroups } from './program/live.ts';
import { type NewExercise, readNewExercise } from './register.ts';
import { routineSlots, saveRegularEntry, type WorkoutPair } from './program/regular.ts';
import { matchGroups, type ProgramBook, storedGroups } from './program/state.ts';
import { conflictCopy, routines, type WorkoutBook } from './state.ts';

/** Only routine fields. Editor IDs are temporary, so the groups travel with the edited positions. */
export type RoutineDraft = {
  source: Entry | null;
  before: RoutineGroups | null;
  edited: Entry;
  slots: RoutineGroups['slots'] | null;
  copyId?: string;
  /** One digit per set, in block order. Only fields still following an earlier set need a bit. */
  links?: string;
  /** A new exercise typed but not added yet. An older app ignores it. */
  adding?: NewExercise;
};
export type RoutineDrafts = { version: 1; owner: string; drafts: Record<string, RoutineDraft> };
export const routineKey = (source: Entry | null) => source ? 'routine:' + source.id : 'new';

// Reserve the copy's ID before saving. Keep it off the shared workout format and restore it on reopen.
const copyIds = new WeakMap<Draft, string>();
function copyIdFor(draft: Draft) {
  if (!draft.source) return;
  if (!copyIds.has(draft)) copyIds.set(draft, uid());
  return copyIds.get(draft);
}

export function snapshotRoutine(draft: Draft, meta: ExerciseGroups[] | undefined, before?: RoutineGroups,
  following?: Map<string, Following>, adding?: NewExercise): RoutineDraft {
  // A name can still be empty and a number can still be mid-entry. Only 저장 normalizes them.
  let links = '';
  const edited: Entry = {
    id: draft.id, name: draft.name, start: 0, end: 0,
    blocks: draft.blocks.map(block => block.map(ex => [exerciseLabel(ex.name, ex.note),
      ex.sets.map(s => {
        const auto = following?.get(ex.id)?.get(s.id);
        links += (auto?.kg === true ? 1 : 0) + (auto?.reps === true ? 2 : 0) + (auto?.seconds === true ? 4 : 0);
        return [s.kg, s.reps, s.seconds, s.done];
      })])),
  };
  const copyId = copyIdFor(draft);
  return { source: draft.source, before: before ?? null, edited, slots: meta ? routineSlots(edited, meta) : null,
    ...(copyId ? { copyId } : {}), ...(/[1-7]/.test(links) ? { links } : {}), ...(adding && { adding }) };
}

export function resumeRoutine({ source, before, edited, slots, links, copyId }: RoutineDraft, row?: RoutineGroups, legacy = false) {
  const initial = { ...openDraft(edited, false, []), source };
  if (copyId) copyIds.set(initial, copyId);
  const following = new Map<string, Following>();
  if (links) {
    let i = 0;
    for (const ex of initial.blocks.flat()) {
      const fields = new Map<string, AutoFields>();
      for (const set of ex.sets) {
        const mask = Number(links[i++]);
        if (mask) fields.set(set.id, { kg: !!(mask & 1), reps: !!(mask & 2), seconds: !!(mask & 4) });
      }
      if (fields.size) following.set(ex.id, fields);
    }
  }
  // A legacy edit never saw groups. Match through its source so a replacement cannot inherit an older row.
  if (slots) return { initial, links: following, before: before ?? undefined,
    details: initialGroups(initial, { id: edited.id, basis: edited, slots }) };
  const original = source ? matchGroups(row, source) : undefined;
  const details = !legacy && supportsGroups(initial) ? initialGroups(initial, matchGroups(original, edited)) : undefined;
  if (details && row && source) {
    // Bind the recovered groups to editor IDs in saved order only for a unique, exact permutation. The groups must
    // still belong to the sets this edit began with: a later save during the recovery leaves them behind.
    for (const [i, [label, sets]] of edited.blocks.flat().entries()) {
      const info = details[i];
      if (info.groups.length < 2) continue;
      const same = (entry: Entry) => entry.blocks.flat().filter(([name, old]) =>
        old.length === sets.length && exerciseInfo(name).name === exerciseInfo(label).name);
      const matches = same(row.basis), begun = same(source);
      if (matches.length !== 1 || begun.length !== 1 || !equalData(matches[0][1], begun[0][1])) continue;
      const order = matches[0][1].map(set => sets.findIndex(s => equalData(s, set)));
      if (order.includes(-1) || new Set(order).size !== sets.length) continue;
      info.sets = info.sets.map((s, j) => ({ ...s, id: info.sets[order[j]].id }));
    }
  }
  return { initial, details: details && reconcile(initial, details), links: following, before: source ? row : undefined };
}

/** Ignore generated group IDs, including the plain work group supplied for an unannotated exercise. */
export function sameRoutine({ source, edited, slots, copyId }: RoutineDraft, saved: Entry | null, row?: RoutineGroups, cleanup = false) {
  if (!saved) return !source && !edited.name.trim() && !edited.blocks.length;
  if (saved.id !== edited.id && saved.id !== copyId) return false;
  // Only crash cleanup can recognize a new routine or a conflict copy after a later rename.
  if (!cleanup || (source && saved.id === edited.id)) {
    const name = saved.id === copyId ? conflictCopy(edited, copyId).name : edited.name;
    if (name.trim() !== saved.name.trim()) return false;
  }
  if (!equalData(edited.blocks, saved.blocks)) return false;
  if (!slots) return true;
  const original = matchGroups(row, saved);
  return slots.every(({ block, exercise, groups }) => {
    const prior = original?.slots.find(s => s.block === block && s.exercise === exercise)?.groups;
    const expected = prior?.map(({ id: _, ...g }) => g) ??
      [{ kind: 'work', sets: saved.blocks[block][exercise][1].length, targetRpe: null, reps: null }];
    return equalData(groups.map(({ id: _, ...g }) => g), expected);
  });
}

export function routineSaved(edit: RoutineDraft, plans: Entry[], programs?: ProgramBook, cleanup = false) {
  return plans.some(plan => (plan.id === edit.edited.id || plan.id === edit.copyId) &&
    sameRoutine(edit, plan, programs && storedGroups(programs, plan.id), cleanup));
}

/** Nothing left to keep. A half-typed exercise over a routine as it is saved stays, one from a finished 저장 does not. */
export function routineDone(edit: RoutineDraft, plans: Entry[], programs?: ProgramBook, cleanup = false) {
  return routineSaved(edit, plans, programs, cleanup) &&
    !(edit.adding && edit.source && routineSaved({ ...edit, copyId: undefined }, plans, programs, cleanup));
}

export function putRoutineDraft(all: RoutineDrafts | null, owner: string, key: string, next: RoutineDraft | null,
  plans: Entry[] = [], programs?: ProgramBook) {
  const drafts = all?.owner === owner ? all.drafts : {};
  if (next && ((!next.adding && sameRoutine(next, null)) || routineDone(next, plans, programs))) next = null;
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
      const { source, before, edited, slots, links, copyId } = item;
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
      const draft: RoutineDraft = { source, before, edited, slots };
      if (source && typeof copyId === 'string' && /^[a-z0-9]+$/.test(copyId) && copyId !== edited.id) draft.copyId = copyId;
      if (typeof links === 'string' && /^[0-7]+$/.test(links) &&
          links.length === edited.blocks.flat().reduce((n, ex) => n + ex[1].length, 0)) draft.links = links;
      const adding = readNewExercise(item.adding);
      if (adding) draft.adding = adding;
      if (adding || !sameRoutine(draft, null)) drafts[key] = draft;
    } catch { /* A damaged edit must not hide the other routines. */ }
  }
  return { version: 1, owner: value.owner, drafts };
}

/** Check inside the record queue. An earlier attempt may already have saved either the edit or its copy. */
export function routineTarget(book: WorkoutBook, draft: Draft, programs?: ProgramBook,
  meta?: ExerciseGroups[], before?: RoutineGroups) {
  const edited = archive(draft, true, 0), plans = routines(book);
  const { source } = draft, copyId = copyIdFor(draft);
  if (routineSaved({ source, edited, copyId, before: before ?? null, slots: meta ? routineSlots(edited, meta) : null }, plans, programs)) return;
  if (!source || (equalData(plans.find(p => p.id === source.id), source) &&
      (!programs || equalData(storedGroups(programs, source.id), before)))) return draft;
  const { id, name } = conflictCopy(edited, copyId);
  return { ...draft, id, name, source: null };
}

export function saveRoutineEdit(pair: WorkoutPair, draft: Draft, meta: ExerciseGroups[], date: string, before?: RoutineGroups) {
  const target = routineTarget(pair.workouts, draft, pair.programs, meta, before);
  return target ? saveRegularEntry(pair, target, meta, date, target.source ? before : undefined) : pair;
}
