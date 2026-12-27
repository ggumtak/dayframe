import type { SessionLog, SetGroup } from '../../../../../packages/shared/workoutProgram.ts';
import { addedSet, type Following } from './carry.ts';
import { clean, type Entry, type Exercise, exerciseInfo, lift, uid } from './model.ts';
import { previousSet } from './previous.ts';
import { groupOf, timed, withSeconds } from './program/live.ts';
import { extraFor, groupsFor, type ProgramBook } from './program/state.ts';

type SavedSets = Entry['blocks'][number][number][1];

/** What a new exercise starts with. */
export const startSets = 3;
export const mostSets = 20;
/** Used until the owner sets a 기본 휴식, and whenever the stored one cannot be read. */
export const firstRest = 90;
const longestRest = 86400;

export function parseRest(raw: string | null) {
  return raw && /^\d{1,5}$/.test(raw) && +raw <= longestRest ? +raw : firstRest;
}

/** The exercise being typed in. A number is only there once the owner changed it. */
export type NewExercise = { name: string; sets?: number; rest?: string };
export type Plan = { sets: number; rest: number; last?: SavedSets;
  /** The timed ones of those sets, with their target. Not there when all of them are repetitions. */
  seconds?: (number | undefined)[] };

/** Sets and rest of every exercise the last time it was done, else as it is planned. Logs are newest first.
 * recent is what 지난번 looks through. It comes first, so the numbers of one exercise are all from one workout. */
export function knownPlans(logs: Entry[], plans: Entry[], book?: ProgramBook, sessions?: SessionLog[], recent: Entry[] = []) {
  const known = new Map<string, Plan>();
  const names = new Set<string>();
  const read = (entries: Entry[], done: boolean) => {
    for (const entry of entries) {
      let record: SessionLog | null | undefined;
      const routine = !done && book ? groupsFor(book, entry) : undefined;
      for (const [i, block] of entry.blocks.entries()) for (const [j, [label, sets]] of block.entries()) {
        const { name } = exerciseInfo(label), key = clean(name);
        names.add(name);
        if (known.has(key) || (done && !sets.some(s => s[3]))) continue;
        if (done && record === undefined) {
          record = (sessions ? sessions.find(log => log.id === entry.id && log.start === entry.start) : book && extraFor(book, entry)) ?? null;
        }
        const logged = record?.blocks[i][j];
        const slot = routine?.slots.find(s => s.block === i && s.exercise === j);
        const planned = slot?.groups.flatMap(g => Array<SetGroup>(g.sets).fill(g));
        const group = (k: number) => logged ? groupOf(logged, logged.sets[k].id) : planned?.[k];
        const work = sets.filter((_, k) => group(k)?.kind !== 'warmup');
        const [, , rest] = work.find(s => !done || s[3]) ?? work[0] ?? sets[0];
        const plan: Plan = { sets: Math.min(mostSets, sets.length), rest };
        const seconds = sets.map((_, k) => timed(group(k)));
        if (done) plan.last = withSeconds(sets, logged);
        if (seconds.some(Boolean)) plan.seconds = seconds;
        known.set(key, plan);
      }
    }
  };
  read(recent, true);
  // Suggestions stay newest first.
  names.clear();
  read(logs, true);
  read(plans, false);
  return { known, names };
}

/** What a press on 추가 would add now. An emptied rest field falls back like an untouched one. */
export function planOf({ name, sets, rest }: NewExercise, known: ReadonlyMap<string, Plan>, standard: number): Plan {
  const last = known.get(clean(name));
  return { ...last, sets: sets ?? last?.sets ?? startSets, rest: rest ? +rest : last?.rest ?? standard };
}

/** The same sets as one new set and 세트 추가 for each of the others. */
export function newExercise(name: string, plan: Plan) {
  const sets: Exercise['sets'] = [];
  let following: Following | undefined;
  for (let i = 0; i < plan.sets; i++) {
    const set = lift(sets[i - 1] ?? { kg: '', reps: '', seconds: plan.rest }, previousSet(plan.last, i));
    sets.push(set);
    following = addedSet(following, set);
  }
  return { exercise: { id: uid(), name: name.trim(), sets } satisfies Exercise, following: following! };
}

/** A stored half-typed exercise, or nothing when there is none or it is damaged. */
export function readNewExercise(value: unknown): NewExercise | undefined {
  if (!value || typeof value !== 'object') return;
  const { name, sets, rest } = value as Record<string, unknown>;
  if (typeof name !== 'string') return;
  const next: NewExercise = { name };
  if (typeof sets === 'number' && Number.isInteger(sets) && sets >= 1 && sets <= mostSets) next.sets = sets;
  if (typeof rest === 'string' && /^\d{1,5}$/.test(rest) && +rest <= longestRest) next.rest = rest;
  if (name.trim() || next.sets || next.rest) return next;
}

/** 90초, or 60–90초 when the sets differ. */
export function restOf(sets: { seconds: number }[]) {
  const times = sets.map(s => s.seconds);
  const least = Math.min(...times), most = Math.max(...times);
  return (least === most ? least : least + '–' + most) + '초';
}
