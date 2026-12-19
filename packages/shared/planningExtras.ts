import { parseRecordDate } from './recordDate.ts';

// Companion records for daily planning. 3.6.0 reads `dayframe-planning-v1` with a strict
// validator that rejects unknown fields, so role bindings live in their own record.
export const planningBindingsKey = 'dayframe-planning-bindings-v1';
// Reserved for the evening draft. This version recognizes the family but cannot read it,
// so such a row is quarantined on its own and never blocks a valid binding.
const draftPrefix = 'dayframe-planning-drafts-v1/';

export type PlanningRole = 'morning' | 'evening';
export const planningRoles: readonly PlanningRole[] = ['morning', 'evening'];
export type PlanningBindings = {
  version: 1;
  morningHabitId: string | null;
  eveningHabitId: string | null;
  writeId?: string;
};
export type PlanningExtra = PlanningBindings;
/** What an absent record means: nothing bound yet. Not written until the owner chooses. */
export const unboundPlanning: PlanningBindings = Object.freeze({ version: 1, morningHabitId: null, eveningHabitId: null });

const field = (role: PlanningRole) => role === 'morning' ? 'morningHabitId' : 'eveningHabitId';
export const boundHabitId = (bindings: PlanningBindings | undefined, role: PlanningRole) =>
  bindings ? bindings[field(role)] : null;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const writeId = /^[A-Za-z0-9_-]{1,80}$/;

export const isPlanningDraftKey = (key: string) => key.startsWith(draftPrefix) && !!parseRecordDate(key.slice(draftPrefix.length));
export const isPlanningExtraKey = (key: string) => key === planningBindingsKey || isPlanningDraftKey(key);

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid or newer planning record');
}

export function readPlanningBindings(raw: unknown): PlanningBindings {
  check(raw && typeof raw === 'object' && !Array.isArray(raw));
  const row = raw as Record<string, unknown>;
  check(row.version === 1 && Object.keys(row).every(k => ['version', 'writeId', 'morningHabitId', 'eveningHabitId'].includes(k)));
  check(Object.hasOwn(row, 'morningHabitId') && Object.hasOwn(row, 'eveningHabitId'));
  check(row.writeId === undefined || (typeof row.writeId === 'string' && writeId.test(row.writeId)));
  for (const id of [row.morningHabitId, row.eveningHabitId]) check(id === null || (typeof id === 'string' && uuid.test(id)));
  check(row.morningHabitId === null || row.morningHabitId !== row.eveningHabitId);
  return row as PlanningBindings;
}

export function readPlanningExtra(key: string, raw: unknown): PlanningExtra {
  if (key === planningBindingsKey) return readPlanningBindings(raw);
  // Drafts arrive with a later version. Until then, quarantine them rather than guess.
  throw new Error('Invalid or newer planning record');
}

/** One explicit choice. Validates the pair, never the habit itself (that needs the live habit list). */
export function setPlanningBinding(current: PlanningBindings | undefined, role: PlanningRole, habitId: string | null): PlanningBindings {
  const { morningHabitId, eveningHabitId } = current ?? unboundPlanning;
  return readPlanningBindings({ version: 1, morningHabitId, eveningHabitId, [field(role)]: habitId });
}

/** Roles where both sides changed the same binding differently since the last acknowledged base. */
export function bindingConflicts(base: PlanningBindings | undefined, local: PlanningBindings, remote: PlanningBindings): PlanningRole[] {
  const before = base ?? unboundPlanning;
  const result = planningRoles.filter(role => {
    const k = field(role);
    return local[k] !== before[k] && remote[k] !== before[k] && local[k] !== remote[k];
  });
  const merged = rebase(before, local, remote);
  return merged.morningHabitId !== null && merged.morningHabitId === merged.eveningHabitId ? [...planningRoles] : result;
}

function rebase(before: PlanningBindings, local: PlanningBindings, remote: PlanningBindings) {
  const pick = (role: PlanningRole) => {
    const k = field(role);
    if (local[k] === before[k] || local[k] === remote[k]) return remote[k];
    if (remote[k] === before[k]) return local[k];
    // Concurrent different choices: an unbind wins, otherwise keep the accepted remote one.
    return local[k] === null ? null : remote[k];
  };
  return { morningHabitId: pick('morning'), eveningHabitId: pick('evening') };
}

/** Three-way merge per role. Never produces one habit in both roles. */
export function mergeBindings(base: PlanningBindings | undefined, local: PlanningBindings, remote: PlanningBindings): PlanningBindings {
  const merged = rebase(base ?? unboundPlanning, local, remote);
  if (merged.morningHabitId !== null && merged.morningHabitId === merged.eveningHabitId) return remote;
  if (merged.morningHabitId === remote.morningHabitId && merged.eveningHabitId === remote.eveningHabitId) return remote;
  // A synthesized value is a new write. Never reuse either side's write id.
  return { version: 1, ...merged };
}
