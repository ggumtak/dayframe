import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { Block, Lift } from './model.ts';
import { timed } from './program/live.ts';
import type { Issue } from './review.ts';

/** Finished sets of one exercise whose weight was left empty. */
export type Unweighted = Issue & { field: 'kg'; ids: string[] };

const empty = (s: Lift) => !/\d/.test(s.kg);

/** Last time this set was done without weight. A set that has no last time goes by the ones before it, then after it. */
function usual(sets: Lift[], at: number) {
  for (let i = at; i >= 0; i--) if (sets[i].last) return !sets[i].last!.kg;
  const later = sets.find(s => s.last);
  return !!later && !later.last!.kg;
}

/** Warm-ups are not counted either, and a set measured in seconds has no weight to miss. */
function exempt(meta: ExerciseGroups[]) {
  const ids = new Set<string>();
  for (const { groups, sets } of meta) {
    const free = new Set(groups.filter(g => g.kind === 'warmup' || timed(g)).map(g => g.id));
    for (const s of sets) if (free.has(s.groupId)) ids.add(s.id);
  }
  return ids;
}

/**
 * An empty weight is stored as 맨몸, on purpose or not, and the next workout starts from it. Only a set that was not
 * 맨몸 last time either is in doubt. An empty target in a routine proves nothing: a new exercise starts that way.
 */
export function unweighted(blocks: Block[], meta: ExerciseGroups[], confirmed?: ReadonlySet<string>): Unweighted[] {
  const skip = exempt(meta);
  return blocks.flat().flatMap(({ id, name, sets }) => {
    const found = sets.flatMap((s, index) =>
      s.done && empty(s) && !skip.has(s.id) && !confirmed?.has(s.id) && !usual(sets, index) ? [{ id: s.id, index, done: true }] : []);
    return found.length ? [{ exerciseId: id, name, missing: found.length, unfinished: 0, first: found[0],
      field: 'kg' as const, ids: found.map(s => s.id) }] : [];
  });
}

/** 다음 after a weight typed into a finished set: the next one of that exercise still without. */
export function nextUnweighted(blocks: Block[], meta: ExerciseGroups[], id: string, confirmed?: ReadonlySet<string>) {
  const sets = blocks.flat().find(ex => ex.sets.some(s => s.id === id))?.sets ?? [];
  const at = sets.findIndex(s => s.id === id);
  const open = new Set(unweighted(blocks, meta, confirmed).flatMap(row => row.ids));
  return sets.slice(at + 1).find(s => open.has(s.id))?.id;
}
