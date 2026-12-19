// A finite, additive quantity. All counts are in the caller's units and
// eligible calendar days. The baseline changes only at an explicit replan.
export type PaceInput = {
  initial: number;
  remainingAtStartOfDay: number;
  doneToday: number;
  days: number;
  elapsed: number;
  minimum: number;
  maximum: number;
};
export type PaceStatus = 'onTrack' | 'caution' | 'behind';
export type Pace = {
  daysLeft: number;
  required: number;
  cap: number;
  capped: boolean;
  target: number;
  left: number;
  status: PaceStatus;
};

export function calculatePace(input: PaceInput): Pace {
  const { initial, remainingAtStartOfDay: remaining, doneToday, days, elapsed, minimum, maximum } = input;
  if (![initial, remaining, doneToday, days, elapsed, minimum, maximum].every(n => Number.isSafeInteger(n) && n >= 0)
    || !days || remaining > initial || minimum > maximum || !maximum) throw new Error('Invalid pacing input');

  // A partial plan can run past its reserved window. Never divide by zero
  // or add yesterday's suggestion to what is already in the remaining pool.
  const daysLeft = Math.max(1, days - elapsed);
  const required = Math.ceil(remaining / daysLeft);
  const cap = Math.min(maximum, Math.max(minimum, Math.ceil(3 * initial / (2 * days))));
  const target = Math.min(remaining, Math.max(minimum, Math.min(required, cap)));
  const left = Math.max(0, target - doneToday);
  const capped = required > cap;
  // Compare in whole units times days to avoid rounding 0.999... days of lag.
  const lag = elapsed * initial - (initial - remaining + doneToday) * days;
  const infeasible = capped && remaining - doneToday > cap * (daysLeft - 1);
  const status = doneToday >= remaining ? 'onTrack'
    : infeasible || lag >= 3 * initial ? 'behind' : lag >= initial ? 'caution' : 'onTrack';
  return { daysLeft, required, cap, capped, target, left, status };
}
