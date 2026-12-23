/** The set counts offered beside 계속 반복. */
export const SET_COUNTS = [2, 3, 4, 6] as const;

export const parseSetCount = (value: unknown): number | null =>
  (typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 12 ? value : null);

/** Sets still to do of a chosen count whose break was skipped, or ended with nothing starting by itself. */
export interface OpenSets { left: number; total: number; day: string }

type Rounds = { remainingRounds?: number; totalRounds?: number };

/** The sets a habit has of its own: those still left today, and all of them. */
export interface OwnSets { left: number; total: number }

/**
 * What a break or a running set holds of its count, for the next press of 집중 시작 after it is gone. It belongs to the
 * day the break ended, however late the app notices; one skipped, or still going, belongs to the day it is now.
 */
export function openSetsOf(sets: (Rounds & { endsAt?: number }) | null, now: number, dayOf: (at: number) => string): OpenSets | null {
  const left = sets?.remainingRounds, total = sets?.totalRounds;
  return left && total && left < total ? { left, total, day: dayOf(Math.min(sets.endsAt ?? now, now)) } : null;
}

/**
 * The sets a plain 뽀모도로 start runs with `count` chosen: those the break is waiting for, else the linked habit's own,
 * else those left of the same count today, else all of them. Null leaves the start as it is, without an end: nothing
 * was chosen, or the break belongs to a run without an end and goes on that way, by itself or by hand.
 */
export function setsForStart(count: number | null, rest: Rounds | null, open: OpenSets | null, day: string, own: OwnSets | null = null):
  { targetRounds: number; totalRounds: number } | null {
  if (count === null) return null;
  if (rest) return rest.remainingRounds ? { targetRounds: rest.remainingRounds, totalRounds: rest.totalRounds ?? rest.remainingRounds } : null;
  if (own) return { targetRounds: own.left, totalRounds: own.total };
  if (open && open.day === day && open.total === count) return { targetRounds: open.left, totalRounds: count };
  return { targetRounds: count, totalRounds: count };
}

/**
 * Whether a start is the owner's plain one, which the chosen count goes with. `targetRounds` left out means that nobody
 * decided it; null with a mode means without an end, as a habit's endless 뽀모도로 or the next set of such a run says.
 */
export function takesCount(asked: { mode?: string; targetRounds?: number | null; sessionId?: string } | undefined): boolean {
  if (asked?.sessionId || typeof asked?.targetRounds === 'number') return false;
  return asked?.mode === undefined || asked.targetRounds === undefined;
}

/** Whether these sets are the task's own plan, and not a count chosen after the plan was skipped. */
export function followsPlan(plan: { rest: number; rounds: number } | undefined, sets: { totalRounds?: number | null; shortBreakMinutes?: number | null }): boolean {
  return !!plan && sets.totalRounds === plan.rounds && sets.shortBreakMinutes === plan.rest;
}
