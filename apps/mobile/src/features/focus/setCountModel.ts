/** The set counts offered beside 계속 반복. */
export const SET_COUNTS = [2, 3, 4, 6] as const;

export const parseSetCount = (value: unknown): number | null =>
  (typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 12 ? value : null);

/** Sets still to do of a chosen count whose break was skipped, or ended with nothing starting by itself. */
export interface OpenSets { left: number; total: number; day: string }

type Rounds = { remainingRounds?: number; totalRounds?: number };

/** What a break holds of its count, for the next press of 집중 시작 after the break is gone. */
export function openSetsOf(rest: Rounds | null, day: string): OpenSets | null {
  const left = rest?.remainingRounds, total = rest?.totalRounds;
  return left && total && left < total ? { left, total, day } : null;
}

/**
 * The sets a plain 뽀모도로 start runs with `count` chosen: those the break is waiting for, else those left of the same
 * count today, else all of them. Null (nothing chosen) leaves the start as it is, without an end.
 */
export function setsForStart(count: number | null, rest: Rounds | null, open: OpenSets | null, day: string):
  { targetRounds: number; totalRounds: number } | null {
  if (count === null) return null;
  if (rest?.remainingRounds) return { targetRounds: rest.remainingRounds, totalRounds: rest.totalRounds ?? rest.remainingRounds };
  if (open && open.day === day && open.total === count) return { targetRounds: open.left, totalRounds: count };
  return { targetRounds: count, totalRounds: count };
}

/**
 * The set total written to a habit's own progress for today. A count chosen on this phone is only how long the timer
 * goes on: with one, the habit's saved plan alone decides, and a habit without a plan records none.
 */
export function habitSetTotal(count: number | null, rounds: number | undefined, planned: number | null | undefined) {
  return count === null ? rounds ?? planned : planned;
}
