import { type DayTypeState, isDayKind, isoWeekday } from '../../../../../packages/shared/dayTypes.ts';

/*
 * 실행 취소 of a value the chat has written over: `before` and `after` are what it found and left. Only what it changed
 * goes back, and only where it still stands as the chat left it. `whole` is false when something newer stays.
 */
export interface TakenBack<T> { value: T; whole: boolean }

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

/** One entry's fields, such as a list's look. Undefined: there is none. */
export function takeBackFields<T extends object>(now: T | undefined, before: T | undefined, after: T): TakenBack<T | undefined> {
  if (!now) return { value: now, whole: false };
  const fields = Object.keys({ ...before, ...after }) as (keyof T)[];
  const stands = (field: keyof T) => now[field] === after[field];
  // The chat made the entry. Its fields are needed together, so it goes as a whole or not at all.
  if (!before) return fields.concat(Object.keys(now) as (keyof T)[]).every(stands) ? { value: undefined, whole: true } : { value: now, whole: false };
  const value = { ...now };
  let whole = true;
  for (const field of fields) {
    if (before[field] === after[field]) continue;
    if (!stands(field)) whole = false;
    else if (before[field] === undefined) delete value[field];
    else value[field] = before[field];
  }
  return { value, whole };
}

/** The usual week, and the dates set by hand that a new usual kind had made redundant. */
export function takeBackWeek(now: DayTypeState, before: DayTypeState, after: DayTypeState): TakenBack<DayTypeState> {
  const week = { ...now.week }, kinds = { ...now.kinds }, restored = new Set<number>();
  let whole = true;
  for (let day = 1; day <= 7; day += 1) {
    const kind = before.week[day];
    const changed = kind !== after.week[day];
    // A kind deleted since cannot come back.
    if (now.week[day] !== after.week[day] || (kind && !isDayKind(kind, now.custom, now.hiddenBuiltins))) {
      if (changed) whole = false;
      continue;
    }
    restored.add(day);
    if (!changed) continue;
    if (kind) week[day] = kind;
    else delete week[day];
  }
  for (const [date, kind] of Object.entries(before.kinds)) {
    if (after.kinds[date] === undefined && now.kinds[date] === undefined && restored.has(isoWeekday(date))
      && isDayKind(kind, now.custom, now.hiddenBuiltins)) kinds[date] = kind;
  }
  return { value: { ...now, week, kinds }, whole };
}

/** An order of ids. What was added since keeps its place, and what is gone stays gone. */
export function takeBackOrder(now: string[], before: readonly string[], after: readonly string[]): TakenBack<string[]> {
  if (same(before, after)) return { value: now, whole: true };
  const here = new Set(now), left = after.filter((id) => here.has(id)), known = new Set(left);
  // Moved by hand since.
  if (!same(now.filter((id) => known.has(id)), left)) return { value: now, whole: false };
  if (same(now, after)) return { value: [...before], whole: true };
  const old = before.filter((id) => known.has(id)), wasThere = new Set(old);
  const order = [...old, ...left.filter((id) => !wasThere.has(id))];
  let index = 0;
  return { value: now.map((id) => (known.has(id) ? order[index++] : id)), whole: true };
}

/** For an undo step: false tells that something newer stayed. */
export function takeBackIn<T>(store: { get: () => T; set: (value: T) => void }, restore: (now: T) => TakenBack<T>): boolean {
  const { value, whole } = restore(store.get());
  store.set(value);
  return whole;
}
