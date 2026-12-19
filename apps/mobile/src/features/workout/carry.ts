import type { Lift, Values } from './model.ts';

export type SetEdit = { field: 'kg' | 'reps'; value: string } | { field: 'seconds'; value: number };
export type AutoFields = Partial<Record<SetEdit['field'], boolean>>;
// Editor-only, keyed by set ID so folding, virtualization and reordering are harmless.
export type Following = ReadonlyMap<string, AutoFields>;

export function carry(sets: Lift[], following: Following | undefined, id: string, { field, value }: SetEdit) {
  const start = sets.findIndex(s => s.id === id);
  if (start < 0 || sets[start].done) return { sets, following };
  const forward = value !== '' && value !== '.';
  let changed: Map<string, AutoFields> | undefined;
  const next = sets.map((s, i) => {
    if (i < start || s.done) return s;
    const auto = following?.get(s.id);
    const later = i > start;
    if (later && (!forward || (s[field] !== '' && !auto?.[field]))) return s;
    if (!!auto?.[field] !== later) {
      changed ??= new Map(following);
      changed.set(s.id, { ...auto, [field]: later });
    }
    return s[field] === value ? s : { ...s, [field]: value };
  });
  return { sets: next, following: changed ?? following };
}

export function reuseValues(sets: Lift[], following: Following | undefined, id: string, { kg, reps }: Values) {
  const weight = carry(sets, following, id, { field: 'kg', value: kg });
  return carry(weight.sets, weight.following, id, { field: 'reps', value: reps });
}

// Adding a set copies its neighbour, except where a previous workout supplied
// a value. Seconds are always present in v1, even for a new default timer.
export function addedSet(following: Following | undefined, set: Lift): Following {
  return new Map(following).set(set.id, {
    kg: !!set.kg && !set.last, reps: !!set.reps && !set.last?.reps, seconds: true,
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
