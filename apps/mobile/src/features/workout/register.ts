import { addedSet, type Following } from './carry.ts';
import { clean, type Entry, type Exercise, exerciseInfo, lift, uid } from './model.ts';
import { previousSet } from './previous.ts';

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
type Plan = { sets: number; rest: number };

/** Sets and rest of every exercise the last time it was done, else as it is planned. Logs are newest first. */
export function knownPlans(logs: Entry[], plans: Entry[]) {
  const known = new Map<string, Plan>();
  const names = new Set<string>();
  const read = (entries: Entry[], done: boolean) => {
    for (const { blocks } of entries) for (const group of blocks) for (const [label, sets] of group) {
      const { name } = exerciseInfo(label), key = clean(name);
      names.add(name);
      if (!known.has(key) && (!done || sets.some(s => s[3]))) known.set(key, { sets: Math.min(mostSets, sets.length), rest: sets[0][2] });
    }
  };
  read(logs, true);
  read(plans, false);
  return { known, names };
}

/** What a press on 추가 would add now. An emptied rest field falls back like an untouched one. */
export function planOf({ name, sets, rest }: NewExercise, known: ReadonlyMap<string, Plan>, standard: number): Plan {
  const last = known.get(clean(name));
  return { sets: sets ?? last?.sets ?? startSets, rest: rest ? +rest : last?.rest ?? standard };
}

/** The same sets as one new set and 세트 추가 for each of the others. */
export function newExercise(name: string, plan: Plan, last?: SavedSets, done = false) {
  const sets: Exercise['sets'] = [];
  let following: Following | undefined;
  for (let i = 0; i < plan.sets; i++) {
    const set = { ...lift(sets[i - 1] ?? { kg: '', reps: '', seconds: plan.rest }, previousSet(last, i)), done };
    sets.push(set);
    following = addedSet(following, set);
  }
  return { exercise: { id: uid(), name: name.trim(), sets } satisfies Exercise, following: following! };
}

/** A stored half-typed exercise, or nothing when there is none or it is damaged. */
export function readNewExercise(value: unknown): NewExercise | undefined {
  if (!value || typeof value !== 'object') return;
  const { name, sets, rest } = value as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim()) return;
  return {
    name,
    ...(typeof sets === 'number' && Number.isInteger(sets) && sets >= 1 && sets <= mostSets ? { sets } : {}),
    ...(typeof rest === 'string' && /^\d{1,5}$/.test(rest) && +rest <= longestRest ? { rest } : {}),
  };
}

/** 90초, or 60–90초 when the sets differ. */
export function restOf(sets: { seconds: number }[]) {
  const times = sets.map(s => s.seconds);
  const least = Math.min(...times), most = Math.max(...times);
  return (least === most ? least : least + '–' + most) + '초';
}
