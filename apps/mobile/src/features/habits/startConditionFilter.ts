import type { DayKind } from '../dayType/model';

export type HabitDayKind = DayKind | undefined;

/**
 * Whether a habit scheduled for `childDays` can follow a parent habit scheduled for `parentDays`.
 *
 * - Specific day-kind child (e.g. `'work'`, `'rest'`, or a custom category): compatible only with the same kind or everyday (`undefined`) parents.
 * - `undefined` (everyday) child: compatible with any parent.
 */
export function isCompatibleParentDays(childDays: HabitDayKind, parentDays: HabitDayKind): boolean {
  return !childDays || parentDays === undefined || parentDays === childDays;
}
