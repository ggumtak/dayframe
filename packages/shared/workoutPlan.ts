import { clean, lift, openDraft, uid } from './workout.ts';
import {
  type DayRef, type ExerciseGroups, type LoggedExercise, type PlanExercise, type ProgramDay, type ProgramDraft,
  type ProgramOrigin, programLimits, type RepTarget, type SessionLog, type SetGroup, type SetKind, validRpe,
} from './workoutProgram.ts';

// The workbook reader and server preview interpret the same cells.
export const compact = (s = '') => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const number = (text: string, max: number) => {
  const n = Number(text);
  return /^\d+(?:\.0+)?$/.test(text) && n > 0 && n <= max ? n : undefined;
};
export function durationSeconds(input: string, rest = false) {
  const match = /^(\d{1,5})(s|sec|초|min|분)?$/.exec(compact(input));
  if (!match || (!rest && !match[2])) return;
  const seconds = +match[1] * (match[2] === '분' || match[2] === 'min' ? 60 : 1);
  if ((rest || seconds > 0) && seconds <= 86400) return seconds;
}

export function repTarget(input: string): RepTarget | null {
  const seconds = durationSeconds(input);
  if (seconds) return { seconds };
  const value = compact(input).replace(/회$/, '');
  const count = number(value, 9999);
  if (count) return count;
  const range = /^(\d{1,4})[~∼–—-](\d{1,4})$/.exec(value);
  return range && +range[1] > 0 && +range[2] >= +range[1] ? { min: +range[1], max: +range[2] } : null;
}

// RIR and RPE have different scales. Never infer an RPE from a reserve
// value, or multiply a sets column by an embedded set count a second time.
export function prescription(sets: string, reps: string, rpe: string) {
  const value = compact(reps);
  const side = /^(?:(\d{1,3})[x×])?(\d{1,4})(?:\/side|each|회씩)$/.exec(value);
  const embedded = side?.[1] && number(side[1], programLimits.sets);
  const count = number(compact(sets), programLimits.sets) ?? (!sets && embedded);
  if (!count) return;
  const each = side && number(side[2], 9999);
  const target = each || repTarget(reps);
  const effort = compact(rpe);
  const reserve = /^rir(\d{1,2}(?:\.[05])?)$/.exec(effort);
  const rating = /^@?(?:rpe)?(\d{1,2}(?:\.[05])?)$/.exec(effort);
  const n = rating ? Number(rating[1]) : null;
  const result: Omit<SetGroup, 'id'|'kind'> = {
    sets: count, reps: target, targetRpe: validRpe(n) ? n : null,
  };
  if (each) result.perSide = true;
  if (value === 'amrap') result.amrap = true;
  else if (reps && (!target || (side?.[1] && count !== embedded))) result.rawReps = reps;
  if (reserve && +reserve[1] <= 10) result.targetRir = +reserve[1];
  else if (rpe && result.targetRpe === null) result.rawRpe = rpe;
  return result;
}

export function groupKind(heading: string): SetKind | undefined {
  const type = compact(heading);
  if (/^(?:warm-?up|워밍업|웜업|준비)(?:세트|set)?$/.test(type)) return 'warmup';
  if (/^(?:top|탑|톱)(?:세트|set)?$/.test(type)) return 'top';
  if (/^(?:back-?off|백오프)(?:세트|set)?$/.test(type)) return 'backoff';
  if (/^(?:work(?:ing)?|본)(?:세트|set)?$/.test(type)) return 'work';
}

export const dayRef = ({ block, week, day }: DayRef): DayRef => ({ block, week, day });
export function timed(group?: SetGroup) {
  const target = group?.reps;
  return target && typeof target === 'object' && 'seconds' in target ? target.seconds : undefined;
}
export function targetReps(group: SetGroup, last?: string) {
  const { reps } = group;
  if (typeof reps === 'number') return String(reps);
  if (!reps) return group.amrap || group.rawReps ? '' : last || '';
  if ('seconds' in reps) return String(reps.seconds);
  return last && +last >= reps.min && +last <= reps.max ? last : String(reps.min);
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
export function plannedDay(day: ProgramDay, origin: ProgramOrigin, date: string, logs: SessionLog[],
  title: string, now = Date.now()): ProgramDraft {
  const draft = openDraft(null, true, [], now);
  draft.name = title;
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
