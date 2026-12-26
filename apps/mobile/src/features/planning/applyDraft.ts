import { draftFocusToApply, draftKindToApply, type DraftReview, type FocusChoice } from './draft.ts';
import type { PlanningDraft } from './extras.ts';

/**
 * `ok`: applied (and planning finished when asked). `stale`: another account, another day, or the draft changed.
 * `changed`: something on screen moved since the owner looked; the screen already shows the new review.
 * `settled`: the morning is already finished, nothing written. `needsKind`: the draft's day kind was deleted.
 * `needsFocus`: today already has other priorities; the owner has to pick which list stays.
 * `failed`: a write did not reach the disk. `finishFailed`: written, but planning is not finished (retry is safe).
 */
export type ApplyResult = 'ok' | 'stale' | 'changed' | 'settled' | 'needsKind' | 'needsFocus' | 'failed' | 'finishFailed';

/** Thrown by a write when the stored value moved on since the review (another device): nothing was written. */
export class AcceptChanged extends Error {
  constructor() { super('Changed since the review'); }
}

/** The owner's explicit picks on the confirm screen. `kind` null keeps the calendar. */
export type AcceptChoices = { kind?: string | null; focus?: FocusChoice };

export type ApplyDeps = {
  owner: () => string | undefined;
  today: () => string;
  /** The morning is settled already (planning day or a terminal morning log). undefined: still unknown. */
  settled: () => boolean | undefined;
  draft: () => PlanningDraft | null | undefined;
  /** A fresh reconciliation from the current caches. undefined while tasks or stores are unknown. */
  review: () => DraftReview | undefined;
  /**
   * Awaitable writes: resolve only once on disk, always written (never skipped because memory already matches).
   * `expected` is what the review showed; a store that moved on to anything else rejects with `AcceptChanged`.
   */
  commitKind: (date: string, kind: string, expected: string | null) => Promise<void>;
  commitPriorities: (date: string, ids: readonly string[], expected: readonly string[]) => Promise<void>;
  /** Finishes the morning through the existing path (habit log, then native settlement). False when it failed. */
  finish: () => Promise<boolean>;
};

const join = (ids: readonly string[]) => ids.join('\n');

/**
 * What the owner reviewed must still hold. The day's priorities and the calendar may already be what this
 * acceptance writes (a retry after a partial failure); anything else is a change she hasn't seen.
 */
export function sameReview(fresh: DraftReview, seen: DraftReview, kind: string | undefined) {
  return fresh.writeId === seen.writeId && join(fresh.ids) === join(seen.ids)
    && fresh.items.map(item => item.status).join() === seen.items.map(item => item.status).join()
    && fresh.kind.state === seen.kind.state && join(fresh.newTimed) === join(seen.newTimed)
    && (join(fresh.focus.before) === join(seen.focus.before) || join(fresh.focus.before) === join(seen.ids))
    && (fresh.kind.manual === seen.kind.manual || (kind !== undefined && fresh.kind.calendar === kind));
}

/**
 * Accepts a reviewed evening draft for `date`: rechecks owner, day, settlement, draft identity and the review,
 * writes the day kind and the priorities (each a guarded write that is repeated on a retry, so a value that only
 * reached memory is never taken as saved), then finishes the morning. Any failure stops before `finish`: a failed
 * acceptance never completes planning. Priorities already chosen today are never replaced without her pick, and
 * never cleared by a draft with nothing left. `complete: false` applies the choices only (she wants to edit).
 */
export async function acceptPlanningDraft(owner: string, date: string, expectedWriteId: string, seen: DraftReview,
  choices: AcceptChoices, deps: ApplyDeps, complete = true): Promise<ApplyResult> {
  const current = () => !!owner && deps.owner() === owner && deps.today() === date;
  if (!current() || seen.date !== date || seen.writeId !== expectedWriteId) return 'stale';
  const settled = deps.settled();
  if (settled === undefined) return 'stale';
  if (settled) return 'settled';
  if (deps.draft()?.writeId !== expectedWriteId) return 'stale';
  const fresh = deps.review();
  if (!fresh) return 'stale';
  const kind = draftKindToApply(fresh, choices.kind);
  if (kind === 'needed') return 'needsKind';
  if (!sameReview(fresh, seen, kind)) return 'changed';
  const focus = draftFocusToApply(fresh, choices.focus);
  if (focus === 'needed') return 'needsFocus';
  // Each disk write yields to incoming sync. Only our own calendar choice and priorities may have changed.
  const recheck = (prioritiesWritten = false): ApplyResult | undefined => {
    if (!current() || deps.draft()?.writeId !== expectedWriteId) return 'stale';
    const done = deps.settled();
    if (done === undefined) return 'stale';
    if (done) return 'settled';
    const now = deps.review();
    if (!now) return 'stale';
    if (kind !== undefined && now.kind.calendar !== kind) return 'changed';
    if (prioritiesWritten && join(now.focus.before) !== join(fresh.ids)) return 'changed';
    // Applying the chosen kind can itself resolve a calendar conflict.
    const reviewed = kind === undefined ? now : { ...now, kind: { ...now.kind, state: seen.kind.state } };
    if (!sameReview(reviewed, seen, kind)) return 'changed';
  };
  try {
    if (kind !== undefined) {
      await deps.commitKind(date, kind, seen.kind.manual);
      const stop = recheck();
      if (stop) return stop;
    }
    if (focus === 'write') {
      await deps.commitPriorities(date, fresh.ids, seen.focus.before);
      const stop = recheck(true);
      if (stop) return stop;
    }
  } catch (error) {
    return error instanceof AcceptChanged ? 'changed' : 'failed';
  }
  if (!complete) return 'ok';
  return await deps.finish() ? 'ok' : 'finishFailed';
}
