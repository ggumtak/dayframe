import { parseRecordDate } from './recordDate.ts';

// Companion records for daily planning. 3.6.0 reads `dayframe-planning-v1` with a strict
// validator that rejects unknown fields, so role bindings live in their own record.
export const planningBindingsKey = 'dayframe-planning-bindings-v1';
// The evening draft for one target day. `readPlanningExtra` still refuses it (bindings only): drafts live in
// their own account book, so a client without drafts quarantines the row and never blocks a valid binding.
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

// ---- B: the evening draft ---------------------------------------------------------------------------------------
// Tomorrow's proposed frame, saved the night before and confirmed in the morning. Proposals only: saving one never
// moves a task, changes the calendar or writes the day's priorities. The morning acceptance does that, once.

export const MAX_DRAFT_PRIORITIES = 3;
export type DraftOccurrence = { id: string; due: string };
export type PlanningDraft = {
  version: 1;
  /** The target day, equal to the key suffix. */
  date: string;
  /** null: keep the calendar's kind for that day. Otherwise a day-kind id, revalidated before it is applied. */
  dayKind: string | null;
  /** 0–3 unique task ids in the chosen order. */
  mitIds: string[];
  /** The chosen tasks' exact `due_at` at save time, same order: a repeating task keeps its id when it advances. */
  occurrences: DraftOccurrence[];
  /** Canonical UTC ISO. With `writeId` it orders concurrent saves. */
  updatedAt: string;
  writeId: string;
};

export function planningDraftKey(date: string): string {
  if (!parseRecordDate(date)) throw new Error('Invalid planning date');
  return draftPrefix + date;
}
export const planningDraftDate = (key: string) => key.slice(draftPrefix.length);

const dayKindId = /^[A-Za-z0-9_-]{1,64}$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const validInstant = (value: unknown) => typeof value === 'string' && instant.test(value) && Number.isFinite(Date.parse(value));
const canonicalUtc = (value: unknown) => typeof value === 'string' && validInstant(value) && new Date(value).toISOString() === value;
const exactly = (row: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(row).length === keys.length && keys.every(k => Object.hasOwn(row, k));
const draftFields = ['version', 'date', 'dayKind', 'mitIds', 'occurrences', 'updatedAt', 'writeId'] as const;

/** Strict: unknown fields and versions are refused, so a newer shape is quarantined rather than half-read. */
export function readPlanningDraft(key: string, raw: unknown): PlanningDraft {
  check(isPlanningDraftKey(key) && raw && typeof raw === 'object' && !Array.isArray(raw));
  const row = raw as Record<string, unknown>;
  check(row.version === 1 && exactly(row, draftFields) && row.date === planningDraftDate(key));
  check(row.dayKind === null || (typeof row.dayKind === 'string' && dayKindId.test(row.dayKind)));
  const ids = row.mitIds, occurrences = row.occurrences;
  check(Array.isArray(ids) && ids.length <= MAX_DRAFT_PRIORITIES && new Set(ids).size === ids.length);
  check(ids.every(id => typeof id === 'string' && uuid.test(id)));
  check(Array.isArray(occurrences) && occurrences.length === ids.length);
  occurrences.forEach((item: unknown, i) => {
    check(item && typeof item === 'object' && !Array.isArray(item));
    const o = item as Record<string, unknown>;
    check(exactly(o, ['id', 'due']) && o.id === ids[i] && validInstant(o.due));
  });
  check(canonicalUtc(row.updatedAt) && typeof row.writeId === 'string' && uuid.test(row.writeId));
  return row as PlanningDraft;
}

/** What the owner chose, ignoring when and where it was saved. */
export function sameDraftContent(a: PlanningDraft, b: PlanningDraft) {
  return a.date === b.date && a.dayKind === b.dayKind && a.mitIds.join() === b.mitIds.join()
    && a.occurrences.every((o, i) => o.due === b.occurrences[i]?.due) && a.occurrences.length === b.occurrences.length;
}

/** The later save by `(updatedAt, writeId)`. Deterministic on every device. */
export function laterDraft(a: PlanningDraft, b: PlanningDraft): PlanningDraft {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  return a.writeId >= b.writeId ? a : b;
}

/**
 * Whole-draft merge. An unchanged side yields to the changed side. Two different saves since the last acknowledged
 * version keep the later `(updatedAt, writeId)`; the other comes back as `loser` (only when its choices differ) so
 * the device can keep a recoverable copy. Priority arrays are never unioned.
 */
export function mergePlanningDrafts(base: PlanningDraft | undefined, local: PlanningDraft | undefined, remote: PlanningDraft):
  { value: PlanningDraft; loser?: PlanningDraft } {
  if (!local || local.writeId === remote.writeId) return { value: remote };
  if (base && local.writeId === base.writeId) return { value: remote };
  if (base && remote.writeId === base.writeId) return { value: local };
  const value = laterDraft(local, remote);
  const loser = value === local ? remote : local;
  return sameDraftContent(value, loser) ? { value } : { value, loser };
}
