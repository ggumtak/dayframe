import { equalData } from '../../../../../../packages/shared/dayChanges.ts';
import {
  type DayRef, type ExerciseGroups, type LoggedExercise, type OneRM, type PlanExercise, type ProgramDay,
  type ProgramDraft, type ProgramOrigin, programLimits, type RoutineGroups, type Rpe, type SessionExtra, type SessionLog,
  type SetGroup, type SetKind, type SetResult,
} from '../../../../../../packages/shared/workoutProgram.ts';
import type { Following } from '../carry.ts';
import { archive, clean, type Draft, type Entry, type Exercise, exerciseLabel, type Lift, lift, openDraft, uid } from '../model.ts';
import { copy } from './copy.ts';

export const dayRef = ({ block, week, day }: DayRef): DayRef => ({ block, week, day });
export function timed(group?: SetGroup) {
  const target = group?.reps;
  return target && typeof target === 'object' && 'seconds' in target ? target.seconds : undefined;
}
function targetReps(group: SetGroup, last?: string) {
  const { reps } = group;
  if (typeof reps === 'number') return String(reps);
  if (!reps) return group.amrap || group.rawReps ? '' : last || '';
  if ('seconds' in reps) return String(reps.seconds);
  return last && +last >= reps.min && +last <= reps.max ? last : String(reps.min);
}

// A swap clears weights by default, but does not erase the prescription.
// A time target always stays in seconds, even for a substitute with a
// previous record measured in repetitions.
export function prescribedSwap(next: Draft, prior: ExerciseGroups) {
  const byId = new Map(prior.sets.map(s => [s.id, prior.groups.find(g => g.id === s.groupId)!]));
  return { ...next, blocks: next.blocks.map(block => {
    if (!block.some(e => e.sets.some(s => byId.has(s.id)))) return block;
    return block.map(ex => {
      if (!ex.sets.some(s => !s.done && byId.has(s.id))) return ex;
      return { ...ex, sets: ex.sets.map(s => {
        const group = byId.get(s.id);
        if (!group || s.done) return s;
        if (timed(group)) return { ...s, reps: targetReps(group), last: null };
        return s.reps ? s : { ...s, reps: targetReps(group) };
      }) };
    });
  }) };
}

function planned(item: PlanExercise, prior?: LoggedExercise) {
  const id = uid();
  const info: ExerciseGroups = { id, plannedExerciseId: item.id, groups: item.groups, sets: [] };
  const counts = new Map<SetKind, number>();
  const sets = item.groups.flatMap(group => {
    const matches = prior?.sets.filter(s => prior.groups.find(g => g.id === s.groupId)?.kind === group.kind &&
      !!timed(prior.groups.find(g => g.id === s.groupId)) === !!timed(group));
    const start = counts.get(group.kind) ?? 0;
    counts.set(group.kind, start + group.sets);
    return Array.from({ length: group.sets }, (_, i) => {
      const old = matches?.[start + i];
      const last = old?.done ? old : undefined;
      const reps = targetReps(group, last?.reps);
      const set = lift({ kg: '', reps, seconds: group.restSeconds ?? 90 },
        last && [last.kg, last.actualSeconds != null ? String(last.actualSeconds) : last.reps, last.restSeconds, true]);
      // Last time is a hint. Keep the current week's rep/time prescription.
      set.reps = reps;
      info.sets.push({ id: set.id, groupId: group.id, actualRpe: null });
      return set;
    });
  });
  return { exercise: { id, name: item.name, sets }, info };
}

// Materialize only one selected day. Never put a program label in a v1
// source, a routine, a sync journal for v1, or an automatic AI attachment.
export function materialiseDay(day: ProgramDay, origin: ProgramOrigin, date: string, logs: SessionLog[], now = Date.now()): ProgramDraft {
  const draft = openDraft(null, true, [], now);
  draft.name = copy.when(day);
  const exercises: ExerciseGroups[] = [];
  for (const item of day.items) {
    if (item.type !== 'exercise') continue;
    const name = clean(item.name);
    let previous: LoggedExercise | undefined;
    for (const log of logs) {
      if (log.program?.id !== origin.id || log.start >= now) continue;
      previous = log.blocks.flat().find(e => clean(e.name) === name && e.sets.some(s => s.done));
      if (previous) break;
    }
    const { exercise, info } = planned(item, previous);
    draft.blocks.push([exercise]);
    exercises.push(info);
  }
  return { version: 1, draft, date, program: { ...origin, day: dayRef(day) }, exercises };
}

// An in-memory view for previous values and the existing archive editor.
// Time uses its usual numeric keypad cell, never the rest timer.
export function historyEntry(log: SessionLog): Entry {
  return {
    id: log.id, name: log.name, start: log.start, end: log.end,
    blocks: log.blocks.map(block => block.map(ex => [
      exerciseLabel(ex.name, undefined, ex.memo),
      ex.sets.map(s => [s.kg, s.actualSeconds == null ? s.reps : String(s.actualSeconds), s.restSeconds, s.done]),
    ])),
  };
}

type SavedSets = Entry['blocks'][number][number][1];
/** The seconds of a regular record are only in its notes. This puts them where all other numbers are, to be seen. */
export const withSeconds = (sets: SavedSets, noted?: LoggedExercise): SavedSets => sets.map((set, k) => {
  const [kg, reps, rest, done] = set, seconds = noted?.sets[k]?.actualSeconds;
  return reps || seconds == null ? set : [kg, String(seconds), rest, done];
});

// Opening a history row creates temporary v1 editor IDs. Keep the real
// session IDs across edits so two devices can merge disjoint set changes.
export function historyIds(draft: Draft, log?: SessionLog | SessionExtra): Draft {
  if (!log || draft.id !== log.id || draft.start !== log.start) return draft;
  // The seconds of a regular record are only in its notes. An edit that is resumed may have emptied the field: it stays.
  const source = 'basis' in log && draft.source, fill = source && equalData(archive(draft, false, source.end), source);
  return { ...draft, blocks: draft.blocks.map((block, i) => block.map((ex, j) => {
    const row = log.blocks[i]?.[j];
    if (!row || row.name !== ex.name || row.sets.length !== ex.sets.length) return ex;
    return { ...ex, id: row.id, sets: ex.sets.map((s, k) => {
      const { id, actualSeconds } = row.sets[k];
      return { ...s, id, ...(fill && !s.reps && actualSeconds != null ? { reps: String(actualSeconds) } : {}) };
    }) };
  })) };
}

const plain = (sets: number, id = uid()): SetGroup => ({ id, kind: 'work', sets, reps: null, targetRpe: null });
const unfit = (name: string) => name.length > programLimits.name || /[\r\n\u2028\u2029]/.test(name);
/** Whether the rated sets of this workout can be stored. A name past the limit would refuse to finish at the very end. */
export const supportsGroups = (draft: Draft) => {
  const rows = draft.blocks.flat();
  return !unfit(draft.name) && !rows.some(e => unfit(e.name)) && rows.length <= programLimits.exercises && rows.reduce((n, e) => n + e.sets.length, 0) <= programLimits.sets;
};

// Only callers with an exact basis match may bind positional v1 records.
// After this step all changes are by stable set ID, including a mid-set swap.
// The same draft always gets the same ones: a running workout is read again before they are saved.
export function initialGroups(draft: Draft, routine?: RoutineGroups, log?: SessionLog | SessionExtra): ExerciseGroups[] {
  return draft.blocks.flatMap((block, i) => block.map((ex, j) => {
    const candidate = log?.blocks[i]?.[j];
    const old = candidate?.name === ex.name && candidate.sets.length === ex.sets.length ? candidate : undefined;
    const source = routine?.slots.find(s => s.block === i && s.exercise === j);
    const groups = old?.groups ?? source?.groups ?? [plain(ex.sets.length, ex.id)];
    const ids = groups.flatMap(g => Array<string>(g.sets).fill(g.id));
    return {
      id: ex.id, groups, ...(old?.plannedExerciseId ? { plannedExerciseId: old.plannedExerciseId } : {}),
      sets: ex.sets.map((set, k) => {
        const prev = old?.sets[k];
        return {
          id: set.id, groupId: prev?.groupId ?? ids[k], actualRpe: prev?.actualRpe ?? null,
          // Those of a regular record that its field shows go with the field, also when that is emptied.
          ...(prev?.actualSeconds != null && !(set.reps && 'basis' in log!) ? { actualSeconds: prev.actualSeconds } : {}),
          ...(prev?.skipped ? { skipped: true as const } : {}),
        };
      }),
    };
  }));
}

export function groupOf(info: ExerciseGroups | undefined, id: string) {
  const result = info?.sets.find(s => s.id === id);
  return info?.groups.find(g => g.id === result?.groupId);
}

export function sameGroup(meta: ExerciseGroups[], exercise: string, set: string) {
  const info = meta.find(e => e.id === exercise);
  if (!info || info.groups.length === 1) return;
  const groupId = info.sets.find(s => s.id === set)?.groupId;
  return new Set(info.sets.filter(s => s.groupId === groupId).map(s => s.id));
}

export function warmupIds(meta: ExerciseGroups[]) {
  const ids = new Set<string>();
  for (const ex of meta) {
    const warm = new Set(ex.groups.filter(g => g.kind === 'warmup').map(g => g.id));
    for (const set of ex.sets) if (warm.has(set.groupId)) ids.add(set.id);
  }
  return ids;
}

type Mapped = { group: SetGroup; result: SetResult };
// Rebuild contiguous runs after deleting, splitting, regrouping or changing
// one set's kind. Never combine two distinct imported prescriptions.
function runs(id: string, plan: string | undefined, rows: Mapped[]): ExerciseGroups {
  const groups: SetGroup[] = [], sets: SetResult[] = [];
  const used = new Set<string>();
  let last: SetGroup | undefined;
  for (const { group, result } of rows) {
    if (last !== group) {
      const key = used.has(group.id) ? uid() : group.id;
      used.add(key);
      groups.push({ ...group, id: key, sets: 0 });
      last = group;
    }
    const next = groups[groups.length - 1];
    next.sets++;
    const row = { ...result, groupId: next.id };
    if (next.kind !== 'warmup') delete row.skipped;
    sets.push(row);
  }
  return { id, ...(plan ? { plannedExerciseId: plan } : {}), groups, sets };
}

export function reconcile(draft: Draft, meta: ExerciseGroups[]) {
  const prior = new Map<string, Mapped & { owner: ExerciseGroups }>();
  for (const ex of meta) for (const result of ex.sets) {
    prior.set(result.id, { result, owner: ex, group: ex.groups.find(g => g.id === result.groupId)! });
  }
  const next = draft.blocks.flat().map(ex => {
    const first = prior.get(ex.sets[0]?.id)?.owner;
    if (first?.id === ex.id && first.sets.length === ex.sets.length && first.sets.every((s, i) =>
      s.id === ex.sets[i].id && !(s.skipped && ex.sets[i].done))) return first;
    const rows: Mapped[] = [];
    for (const set of ex.sets) {
      const prev = prior.get(set.id);
      if (prev) {
        const result = { ...prev.result };
        if (set.done) delete result.skipped;
        rows.push({ group: prev.group, result });
      } else {
        const group = rows.at(-1)?.group ?? plain(1);
        rows.push({ group, result: { id: set.id, groupId: group.id, actualRpe: null } });
      }
    }
    return runs(ex.id, first?.plannedExerciseId, rows);
  });
  return next.length === meta.length && next.every((e, i) => e === meta[i]) ? meta : next;
}

/** An exercise nobody prescribed is counted like the sets it is made from: in seconds where those were. */
export function timeSets(meta: ExerciseGroups[], id: string, seconds: (number | undefined)[] = []) {
  return meta.map(ex => {
    if (ex.id !== id) return ex;
    let from: SetGroup | undefined, group: SetGroup;
    return runs(id, ex.plannedExerciseId, ex.sets.map((row, k) => {
      const own = groupOf(ex, row.id)!, target = seconds[Math.min(k, seconds.length - 1)];
      if (own !== from || !target !== !timed(group)) group = { ...own, reps: target ? { seconds: target } : timed(own) ? null : own.reps };
      from = own;
      const result = { ...row };
      if (!target) delete result.actualSeconds;
      return { group, result };
    }));
  });
}

export function updateResult(meta: ExerciseGroups[], id: string, actualRpe: Rpe | null, kind?: SetKind) {
  return meta.map(ex => {
    const at = ex.sets.findIndex(s => s.id === id);
    if (at < 0) return ex;
    const sets = ex.sets.map(s => s.id === id ? { ...s, actualRpe } : s);
    const group = groupOf(ex, id)!;
    if (!kind || group.kind === kind) return { ...ex, sets };
    const changed = { ...group, kind, id: uid() };
    const merge = !ex.plannedExerciseId && !group.reps && !group.targetRpe;
    let prior: SetGroup | undefined;
    return runs(ex.id, ex.plannedExerciseId, sets.map(result => {
      const candidate = result.id === id ? changed : groupOf(ex, result.id)!;
      if (!merge || prior?.kind !== candidate.kind || candidate.reps || candidate.targetRpe) prior = candidate;
      return { group: prior, result };
    }));
  });
}

export function skipWarmup(meta: ExerciseGroups[], ex: Exercise, groupId: string) {
  return meta.map(info => {
    if (info.id !== ex.id) return info;
    const undo = info.sets.some(s => s.groupId === groupId && s.skipped);
    return { ...info, sets: info.sets.map((s, i) => {
      if (s.groupId !== groupId || ex.sets[i].done) return s;
      const next = { ...s };
      if (undo) delete next.skipped;
      else next.skipped = true;
      return next;
    }) };
  });
}

export function backoffHint(ex: Exercise, info: ExerciseGroups, groupId: string, following?: Following) {
  const target = info.groups.findIndex(g => g.id === groupId);
  if (info.groups[target]?.kind !== 'backoff') return;
  const top = info.groups.slice(0, target).reverse().find(g => g.kind === 'top');
  if (!top) return;
  const set = ex.sets.find((s, i) => info.sets[i].groupId === top.id && s.done && +s.kg > 0);
  const kg = set && Math.round(+set.kg * 1.8) / 2;
  if (!kg || !Number.isFinite(kg)) return;
  const canFill = (s: Lift, i: number) => info.sets[i].groupId === groupId && !s.done &&
    (!s.kg || (following?.get(s.id)?.kg === 'prefill' && +s.kg !== kg));
  if (!ex.sets.some(canFill)) return;
  return { kg, fill: () => {
    const auto = new Map(following);
    const sets = ex.sets.map((s, i) => {
      if (!canFill(s, i)) return s;
      auto.set(s.id, { ...auto.get(s.id), kg: false });
      return { ...s, kg: String(kg) };
    });
    return { sets, following: auto };
  } };
}

export function relevantMax(name: string, max: Partial<OneRM>) {
  const key = clean(name).replace(/^(?:바벨|barbell)/, '');
  if (/^(?:스쿼트|스쾃|squat|backsquat|백스쿼트)$/.test(key)) return max.squatKg;
  if (/^(?:벤치프레스|benchpress|bench|벤치)$/.test(key)) return max.benchKg;
  if (/^(?:데드리프트|deadlift|데드)$/.test(key)) return max.deadliftKg;
}
