/**
 * A task's own 뽀모도로: focus and break minutes and how many sets. Nothing else is stored: which set comes next is
 * read from the day's focus records, so a second device, a restart and a deleted record all agree without a counter.
 */
export type TaskPomo = { focus: number; rest: number; rounds: number };
export type TaskPomos = Record<string, TaskPomo>;

export const POMO_LIMITS = { focus: 479, rest: 60, rounds: 12 } as const;
export const DEFAULT_POMO: TaskPomo = { focus: 25, rest: 5, rounds: 3 };

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const within = (x: unknown, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= max;

export function parseTaskPomo(x: unknown): TaskPomo | undefined {
  if (!object(x)) return undefined;
  const { focus, rest, rounds } = x;
  return within(focus, POMO_LIMITS.focus) && within(rest, POMO_LIMITS.rest) && within(rounds, POMO_LIMITS.rounds)
    ? { focus, rest, rounds } : undefined;
}

export const samePomo = (a?: TaskPomo, b?: TaskPomo) =>
  a?.focus === b?.focus && a?.rest === b?.rest && a?.rounds === b?.rounds;

export function parseTaskPomos(x: unknown): TaskPomos {
  const plans: TaskPomos = {};
  if (object(x)) for (const [id, value] of Object.entries(x)) {
    const plan = parseTaskPomo(value);
    if (plan && id && !Object.hasOwn(Object.prototype, id)) plans[id] = plan;
  }
  return plans;
}

export type Round = { id?: string; task_id: string | null; status: string; started_at: string; planned_seconds: number };

/**
 * Sets already finished in the current pass of the plan: completed records of this task, of the plan's length, begun in
 * [start, end). A full pass starts over at 0, and another length (an old plan, a one-off timer) is not a set of it.
 * Nor is one in `cut`, which the owner left for something else before its time was up.
 */
export function finishedRounds(plan: TaskPomo, taskId: string, sessions: readonly Round[], start: number, end: number,
  cut: Readonly<Record<string, true>> = {}): number {
  let count = 0;
  for (const s of sessions) {
    if (s.task_id !== taskId || s.status !== 'completed' || s.planned_seconds !== plan.focus * 60 || (s.id && cut[s.id])) continue;
    const at = Date.parse(s.started_at);
    if (at >= start && at < end) count++;
  }
  return count % plan.rounds;
}
