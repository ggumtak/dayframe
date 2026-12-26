import { equalData } from './dayChanges.ts';
import { type Entry, exerciseInfo, exerciseLabel, uid, validKg, validReps, validWriting } from './workout.ts';
import { groupKind } from './workoutPlan.ts';
import {
  dayKey, type DayRef, type LoggedExercise, type ProgramDay, ProgramError, type ProgramIndex, type ProgramOrigin, type ProgramTemplate, type Rpe,
  type SessionExtra, type SessionLog, type SetKind, validRpe,
} from './workoutProgram.ts';
import { activateProgram, afterFinish, jumpTo } from './workoutProgress.ts';

export function programPosition(index: ProgramIndex, template: ProgramTemplate) {
  const id = template.id;
  const cursor = index.progress.find(p => p.id === id);
  if (!cursor || index.otherActiveIds?.length || index.otherProgress?.some(p => p.id === id))
    throw new ProgramError('conflict');
  const day = cursor.next && template.days.find(d => dayKey(d) === dayKey(cursor.next!));
  if (cursor.next && !day) throw new ProgramError('changed');
  return { cursor, day };
}

export type Move = { action: 'activate' } | { action: 'jump'; day: DayRef } | { action: 'advance'; log: SessionLog };
export function moveProgram(index: ProgramIndex, template: ProgramTemplate, move: Move) {
  const { cursor } = programPosition(index, template);
  if (move.action === 'activate') {
    if (index.activeId === template.id) throw new ProgramError();
    return activateProgram(index, template.id);
  }
  if (index.activeId !== template.id) throw new ProgramError('changed');
  if (move.action === 'jump') {
    if (equalData(cursor.next, move.day)) throw new ProgramError();
    return jumpTo(index, template, move.day, cursor.cursorId, uid());
  }
  if (!move.log.blocks.flat().some(ex => ex.sets.some(s => s.done &&
      ex.groups.find(g => g.id === s.groupId)?.kind !== 'warmup'))) throw new ProgramError();
  const next = afterFinish(index, template, move.log);
  if (next === index) throw new ProgramError('changed');
  return next;
}

// Logging by request creates a saved, partial day. Never read or mutate a live
// editor. The pointer can only advance separately against that saved session.
export function startProgramLog(index: ProgramIndex, template: ProgramTemplate, date: string, now: number, name: string): SessionLog {
  const { cursor, day } = programPosition(index, template);
  if (!day || !cursor.next || template.id !== index.activeId) throw new ProgramError('changed');
  return plannedLog(day, { id: template.id, day: cursor.next, expectedCursorId: cursor.cursorId }, date, now, name);
}

export function plannedLog(day: ProgramDay, program: ProgramOrigin, date: string, now: number, name: string): SessionLog {
  const blocks: LoggedExercise[][] = [];
  for (const item of day.items) {
    if (item.type !== 'exercise') continue;
    blocks.push([{
      id: uid(), name: item.name, plannedExerciseId: item.id, groups: item.groups,
      sets: item.groups.flatMap(g => Array.from({ length: g.sets }, () => ({
        id: uid(), groupId: g.id, kg: '', reps: '', done: false, actualRpe: null, restSeconds: g.restSeconds ?? 90,
      }))),
    }]);
  }
  return { id: uid(), name, start: now, end: now, date, blocks, program };
}

export function regularLog(basis: Entry, date: string): SessionExtra {
  return { ...basis, basis, date, blocks: basis.blocks.map(block => block.map(([label, sets]) => {
    const { name, memo } = exerciseInfo(label);
    const id = uid();
    return { id, name, ...(memo ? { memo } : {}),
      groups: [{ id, kind: 'work', sets: sets.length, reps: null, targetRpe: null }],
      sets: sets.map(([kg, reps, restSeconds, done]) => ({
        id: uid(), groupId: id, kg, reps, restSeconds, done, actualRpe: null,
      })),
    };
  })) };
}

// v1 memo writers (including an older server) know nothing about annotations.
// Rebind only if replacing the memo lines alone reproduces the exact entry.
export function matchRegular(extra: SessionExtra, basis: Entry): SessionExtra | undefined {
  if (equalData(extra.basis, basis)) return extra;
  const blocks = extra.blocks.map((block, i) => block.map((ex, j) => {
    const { memo } = exerciseInfo(basis.blocks[i]?.[j]?.[0] ?? '');
    const next = { ...ex };
    if (memo) next.memo = memo;
    else delete next.memo;
    return next;
  }));
  const expected = extra.basis.blocks.map((block, i) => block.map(([label, sets], j) => {
    const { name, note } = exerciseInfo(label);
    return [exerciseLabel(name, note, blocks[i][j].memo), sets];
  }));
  if (equalData({ ...extra.basis, blocks: expected }, basis)) return { ...extra, blocks, basis };
}

export type SetPatch = {
  set: number; kg?: string; reps?: string; seconds?: number; rpe?: Rpe | null; kind?: SetKind;
} | { memo: string };

// One-based set number within a verified performed slot. Unspecified values
// are never cleared. A change of kind splits just that set out of its group.
export function editExercise(ex: LoggedExercise, patch: SetPatch): LoggedExercise {
  if ('memo' in patch) {
    if (!validWriting(patch.memo, 'memo') || !patch.memo.trim() || patch.memo.trim() === ex.memo) throw new ProgramError();
    return { ...ex, memo: patch.memo.trim() };
  }
  const { set, kg, reps, seconds, rpe, kind } = patch;
  const old = ex.sets[set - 1];
  const group = ex.groups.find(g => g.id === old?.groupId);
  if (!old || !group) throw new ProgramError();
  const timed = group.reps && typeof group.reps === 'object' && 'seconds' in group.reps;
  if ((kg !== undefined && (kg.length > 16 || !validKg(kg) || kg === '.')) ||
      (reps !== undefined && (timed || !reps || reps.length > 9 || !validReps(reps))) ||
      (seconds !== undefined && (!timed || !Number.isInteger(seconds) || seconds <= 0 || seconds > 86400)) ||
      (rpe != null && !validRpe(rpe))) throw new ProgramError();
  const updated = { ...old };
  if (kg !== undefined) updated.kg = kg;
  if (reps !== undefined) updated.reps = reps;
  if (seconds !== undefined) updated.actualSeconds = seconds;
  if (rpe !== undefined) updated.actualRpe = rpe;
  if (reps !== undefined || seconds !== undefined) updated.done = true;
  if (!updated.done && (kg !== undefined || rpe != null)) throw new ProgramError();
  if (updated.done || (kind && kind !== 'warmup')) delete updated.skipped;
  let sets = ex.sets.map(s => s === old ? updated : s);
  let groups = ex.groups;
  if (kind && kind !== group.kind) {
    const members = sets.filter(s => s.groupId === group.id);
    const at = members.indexOf(updated);
    const parts = [members.slice(0, at), [updated], members.slice(at + 1)];
    const ids = new Map<string, string>();
    const split = parts.flatMap((rows, i) => {
      if (!rows.length) return [];
      const id = uid();
      rows.forEach(s => ids.set(s.id, id));
      return [{ ...group, id, sets: rows.length, kind: i === 1 ? kind : group.kind }];
    });
    if (group.rawLabel && groupKind(group.rawLabel)) delete split.find(g => g.kind === kind)!.rawLabel;
    groups = groups.flatMap(g => g === group ? split : [g]);
    sets = sets.map(s => ids.has(s.id) ? { ...s, groupId: ids.get(s.id)! } : s);
  }
  const next = { ...ex, sets, groups };
  if (equalData(ex, next)) throw new ProgramError();
  return next;
}

export function editLog(log: SessionLog, block: number, exercise: number, name: string, patch: SetPatch): SessionLog | SessionExtra {
  const old = log.blocks[block]?.[exercise];
  if (!old || old.name !== name) throw new ProgramError('changed');
  const edited = editExercise(old, patch);
  const blocks = log.blocks.map(group => group.map(ex => ex === old ? edited : ex));
  if (!('basis' in log)) return { ...log, blocks };
  const basis = (log as SessionExtra).basis;
  const entries = basis.blocks.map(group => group.slice());
  const note = exerciseInfo(entries[block][exercise][0]).note;
  entries[block][exercise] = [exerciseLabel(name, note, edited.memo),
    edited.sets.map(s => [s.kg, s.reps, s.restSeconds, s.done])];
  return { ...log, blocks, basis: { ...basis, blocks: entries } };
}
