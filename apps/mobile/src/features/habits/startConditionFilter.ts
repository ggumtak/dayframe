export type HabitDayKind = 'work' | 'rest' | undefined;

/**
 * Whether a habit scheduled for `childDays` can follow a parent habit scheduled for `parentDays`.
 *
 * - `'work'` child: compatible only with `'work'` or everyday (`undefined`) parents.
 * - `'rest'` child: compatible only with `'rest'` or everyday (`undefined`) parents.
 * - `undefined` (everyday) child: compatible with any parent.
 */
export function isCompatibleParentDays(childDays: HabitDayKind, parentDays: HabitDayKind): boolean {
  if (childDays === 'work') return parentDays === undefined || parentDays === 'work';
  if (childDays === 'rest') return parentDays === undefined || parentDays === 'rest';
  return true;
}
