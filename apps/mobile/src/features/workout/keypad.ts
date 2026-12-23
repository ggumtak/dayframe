import { type Block, validKg, validReps } from './model.ts';
import { workingTurns } from './rounds.ts';

export type Field = 'kg' | 'reps' | 'seconds';
export type Target = { id: string; field: Field };
export type Range = { start: number; end: number };

export function validNumber(field: Field, value: string) {
  return field === 'kg' ? validKg(value) : validReps(value) && (field !== 'seconds' || +value <= 86400);
}

export function pressKey(field: Field, value: string, key: string, selection: Range) {
  const end = Math.max(0, Math.min(selection.end, value.length));
  let start = Math.max(0, Math.min(selection.start, end));
  if (key === 'backspace') {
    if (start === end) start = Math.max(0, start - 1);
    key = '';
  } else if (!/^(\d|00|\.)$/.test(key)) return;
  const next = value.slice(0, start) + key + value.slice(end);
  if (validNumber(field, next)) return { value: next, cursor: start + key.length };
}

/** On an open set's last field the big key records the set, as its box does. Not ready: nothing usable is typed. */
export function recordTarget(blocks: Block[], { id, field }: Target): { id: string; ready: boolean } | undefined {
  if (field !== 'reps') return;
  for (const block of blocks) for (const { sets } of block) {
    const set = sets.find(s => s.id === id);
    // An empty weight is a bodyweight set. A lone decimal point is no weight.
    if (set) return set.done ? undefined : { id, ready: /\d/.test(set.reps) && set.kg !== '.' };
  }
}

// Follow the same interleaved rounds as the live timer. Find the next eligible
// round per member without constructing a sequence for the whole workout.
export function nextField(blocks: Block[], target: Target, past = false, warmups?: ReadonlySet<string>): Target | undefined {
  if (target.field === 'seconds') return;
  let found = false;
  for (const block of blocks) {
    const group = workingTurns(block, warmups?.has(target.id) ? undefined : warmups);
    let round = 0, member = -1;
    if (!found) {
      member = group.findIndex(ex => (round = ex.sets.findIndex(s => s.id === target.id)) >= 0);
      if (member < 0) continue;
      if (target.field === 'kg') return { id: target.id, field: 'reps' };
      found = true;
    }
    let earliest = Infinity, id: string | undefined;
    for (let i = 0; i < group.length; i++) {
      const sets = group[i].sets;
      let k = round + (i <= member ? 1 : 0);
      while (k < sets.length && k < earliest && !past && sets[k].done) k++;
      if (k < earliest && k < sets.length) {
        earliest = k;
        id = sets[k].id;
      }
    }
    if (id) return { id, field: 'kg' };
  }
}
