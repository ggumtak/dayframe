import type { Draft, Lift, Values } from './model.ts';
import { sourceSlot } from './alternatives.ts';

export type SetEdit = { field: 'kg' | 'reps'; value: string } | { field: 'seconds'; value: number };
export type AutoFields = Partial<Record<SetEdit['field'], boolean | 'prefill'>>;
// Editor-only, keyed by set ID so folding, virtualization and reordering are harmless.
export type Following = ReadonlyMap<string, AutoFields>;

// Routine and history suggestions look automatic, but an earlier edit must
// never overwrite them. Only true follows edits. False marks a claimed field.
export function initialFollowing(draft: Draft, live: boolean) {
  const result = new Map<string, Following>();
  if (!live) return result;
  for (const group of draft.blocks) for (const ex of group) {
    const targets = sourceSlot(draft.source, ex.id)?.[1];
    const fields = new Map<string, AutoFields>();
    ex.sets.forEach((set, i) => {
      if (set.done) return;
      const kg = set.kg && set.kg === (set.last?.kg ?? targets?.[i]?.[0]);
      const reps = set.reps && set.reps === (set.last?.reps || targets?.[i]?.[1]);
      if (kg || reps) fields.set(set.id, { kg: kg ? 'prefill' : false, reps: reps ? 'prefill' : false });
    });
    if (fields.size) result.set(ex.id, fields);
  }
  return result;
}

export function carry(sets: Lift[], following: Following | undefined, id: string, { field, value }: SetEdit,
  within?: ReadonlySet<string>) {
  const start = sets.findIndex(s => s.id === id);
  if (start < 0 || sets[start].done) return { sets, following };
  const forward = value !== '' && value !== '.';
  let changed: Map<string, AutoFields> | undefined;
  const next = sets.map((s, i) => {
    if (i < start || s.done || (within && !within.has(s.id))) return s;
    const auto = following?.get(s.id);
    const later = i > start;
    if (later && (!forward || (s[field] !== '' && auto?.[field] !== true))) return s;
    if ((auto?.[field] ?? false) !== later) {
      changed ??= new Map(following);
      changed.set(s.id, { ...auto, [field]: later });
    }
    return s[field] === value ? s : { ...s, [field]: value };
  });
  return { sets: next, following: changed ?? following };
}

export function reuseValues(sets: Lift[], following: Following | undefined, id: string, { kg, reps }: Values,
  within?: ReadonlySet<string>) {
  const weight = carry(sets, following, id, { field: 'kg', value: kg }, within);
  return carry(weight.sets, weight.following, id, { field: 'reps', value: reps }, within);
}

// Adding a set copies its neighbour, except where a previous workout supplied
// a value. Seconds are always present in v1, even for a new default timer.
export function addedSet(following: Following | undefined, set: Lift): Following {
  return new Map(following).set(set.id, {
    kg: set.last?.kg ? 'prefill' : !!set.kg, reps: set.last?.reps ? 'prefill' : !!set.reps, seconds: true,
  });
}

export function applyRestToAll(sets: Lift[], following: Following | undefined, seconds: number) {
  const changed = new Map(following);
  const next = sets.map(s => {
    if (s.done) return s;
    const auto = following?.get(s.id);
    if (auto?.seconds) changed.set(s.id, { ...auto, seconds: false });
    return s.seconds === seconds ? s : { ...s, seconds };
  });
  return { sets: next, following: changed };
}
