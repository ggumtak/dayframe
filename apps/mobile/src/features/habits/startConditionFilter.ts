import { type HabitDays, habitDaysList } from '../dayType/model.ts';

export type HabitDayKind = HabitDays;

/**
 * Whether a habit scheduled for `childDays` can follow a parent habit scheduled for `parentDays`.
 *
 * - `undefined` (everyday) child: compatible with any parent.
 * - `undefined` (everyday) parent: compatible with any child.
 * - Specific day-kind(s) on both: compatible when they share at least one day kind.
 */
export function isCompatibleParentDays(childDays: HabitDayKind, parentDays: HabitDayKind): boolean {
  const child = habitDaysList(childDays);
  if (child.length === 0) return true;
  const parent = habitDaysList(parentDays);
  if (parent.length === 0) return true;
  return child.some((kind) => parent.includes(kind));
}
