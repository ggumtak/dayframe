/**
 * 하루 유형 정리: the pure model behind the management sheet. Reading builds a usage directory and never writes.
 * Every destructive step goes through the shared transaction (`dayTransaction`) and the atomic server RPC behind
 * `saveDays()`; this file only prepares exact previews and classifies refusals. No React or `@/` imports, so plain
 * node tests run it.
 */
import {
  type changeDays, DayError, dayTransaction, dayView, type DayData, equalData, type DayHabit, type DayRow, readDayData, type Removal,
} from '../../../../../packages/shared/dayChanges.ts';
import {
  DAY_KIND_LABEL, habitDaysList, isBuiltinDayKind, normalizeHabitDays, type HabitDays,
} from '../../../../../packages/shared/dayTypes.ts';

import { cleanupCopy, shortDate, weekdayList } from './copy.ts';

export type UsageHabit = { id: string; name: string | null; status: 'active' | 'archived' | 'missing' };
export type CleanupType = {
  id: string;
  label: string;
  builtin: boolean;
  active: UsageHabit[];
  archived: UsageHabit[];
  missing: UsageHabit[];
  /** Explicitly set dates, sorted. */
  dates: string[];
  /** Every weekday this type is, explicit (`week`) or by the default rule. */
  weekdays: number[];
  explicitWeekdays: number[];
  implicitWeekdays: number[];
  inUse: boolean;
  /** Other active types whose label reads the same (advisory only; IDs stay distinct). */
  duplicates: string[];
};
export type OrphanHabit = UsageHabit & { orphaned: string[] };
export type CleanupView = {
  types: CleanupType[];
  duplicateGroups: string[][];
  /** Habits whose day links point at no active type. Shown apart; never converted to "every day". */
  orphans: OrphanHabit[];
  orphanIds: string[];
  hidden: { id: string; label: string }[];
};

type Result = ReturnType<typeof changeDays>['results'][number];

/** Comparison key for advisory duplicate detection: NFC, trimmed, collapsed whitespace, lowercase. */
export function duplicateLabel(label: string): string {
  return label.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** One pass over metadata, dates and weekdays. Pure: opening management never changes data. */
export function buildCleanupView(data: DayData, habits: readonly DayHabit[], habitsKnown = true): CleanupView {
  const view = dayView(data, habits);
  // Before the habit list has loaded (cold start offline), an unmatched link is unknown, not missing.
  const status = (value: string) => (!habitsKnown && value === 'missing' ? 'active' : value) as UsageHabit['status'];
  const week = data.calendar.week;
  const groups = new Map<string, string[]>();
  for (const type of view.types) {
    const key = duplicateLabel(type.label);
    groups.set(key, [...(groups.get(key) ?? []), type.id]);
  }
  const types = view.types.map((type): CleanupType => {
    const usage = type.habits.map((h) => ({ id: h.id, name: h.name, status: status(h.status) }));
    const explicitWeekdays = type.weekdays.filter((day) => week[day] === type.id);
    return {
      id: type.id, label: type.label, builtin: type.builtin,
      active: usage.filter((h) => h.status === 'active'),
      archived: usage.filter((h) => h.status === 'archived'),
      missing: usage.filter((h) => h.status === 'missing'),
      dates: type.dates,
      weekdays: type.weekdays,
      explicitWeekdays,
      implicitWeekdays: type.weekdays.filter((day) => !explicitWeekdays.includes(day)),
      inUse: type.habits.length > 0 || type.dates.length > 0 || type.weekdays.length > 0,
      duplicates: (groups.get(duplicateLabel(type.label)) ?? []).filter((id) => id !== type.id),
    };
  });
  const orphans = view.habits.filter((h) => h.orphaned.length > 0)
    .map((h) => ({ id: h.id, name: h.name, status: status(h.status), orphaned: h.orphaned }));
  return {
    types,
    duplicateGroups: [...groups.values()].filter((ids) => ids.length > 1),
    orphans,
    orphanIds: [...new Set(orphans.flatMap((h) => h.orphaned))],
    hidden: view.hidden.map(({ id, label }) => ({ id, label })),
  };
}

/** Readable name of a day ID that no active type owns (a hidden built-in, or an unknown ID). */
export function orphanLabel(id: string): string {
  return isBuiltinDayKind(id) ? cleanupCopy.orphanHidden(DAY_KIND_LABEL[id]) : cleanupCopy.orphanUnknown;
}

/** One-line usage for a management row. */
export function usageSummary(type: CleanupType): string {
  const { usage } = cleanupCopy;
  if (!type.inUse) return usage.none;
  return [
    type.active.length ? usage.habits(type.active.length) : '',
    type.archived.length ? usage.archived(type.archived.length) : '',
    type.missing.length ? usage.missing(type.missing.length) : '',
    type.dates.length ? usage.dates(type.dates.length) : '',
    type.explicitWeekdays.length ? usage.weekdays(type.explicitWeekdays, false) : '',
    type.implicitWeekdays.length ? usage.weekdays(type.implicitWeekdays, true) : '',
  ].filter(Boolean).join(' · ');
}

/**
 * An open editor (new-habit form, batch bar) keeps a local selection. After a committed clean-up, replace the
 * merged source with its target, deduplicate, and keep every untouched choice, so the form cannot write a deleted ID back.
 */
export function replaceHabitDaysSource(value: HabitDays, source: string, target?: string): HabitDays {
  const list = habitDaysList(value);
  if (!list.includes(source)) return value;
  return normalizeHabitDays(list.flatMap((id) => (id === source ? (target ? [target] : []) : [id])));
}

export type CleanupBlock = keyof typeof cleanupCopy.blocks;

/** Why destructive actions are unavailable right now (inspection always works). */
export function cleanupBlock(state: {
  account: boolean; online: boolean; typesReady: boolean; metaReady: boolean; habitsReady: boolean;
}): CleanupBlock | null {
  if (!state.account) return 'account';
  if (!state.online) return 'offline';
  if (!state.typesReady || !state.metaReady) return 'loading';
  if (!state.habitsReady) return 'habits';
  return null;
}

export type CleanupFailure = keyof typeof cleanupCopy.failures;

export function cleanupFailure(error: unknown): CleanupFailure {
  const message = error instanceof Error ? error.message : '';
  if (message === 'Stale' || message === 'Changed preview' || message === 'Save failed') return 'stale';
  // The RPC's compare-and-set refusal (sqlstate PT409) arrives from syncFetchJson as `Account save failed (409)`.
  if (/\(409\)$/.test(message)) return 'stale';
  if (message === 'Unsynced edit') return 'unsynced';
  if (message === 'Sync required' || message === 'Account storage is not ready') return 'sync';
  if (error instanceof DayError) {
    if (message.startsWith('Type in use')) return 'inUse';
    if (message === 'Habit removed.' || message.startsWith('Assignments changed')) return 'replay';
    if (message === 'No previous day types.') return 'empty';
    // Source or target vanished since the preview (another device or MCP merged first).
    if (message === 'Use active IDs and a surviving target.') return 'stale';
    return 'invalid';
  }
  return 'network';
}

export type CleanupPreview = {
  changes: Removal[];
  revisions: number[];
  preview: DayData;
  results: Result[];
};
export type UndoPreview = { undoRevision: number; revisions: number[]; results: Result[]; frames: number };

const revisionsOf = (rows: DayRow[]) => rows.map((row) => row?.revision ?? 0);

/** Runs the shared transaction on the synced rows without saving. Throws `DayError` when it would be refused. */
export function previewCleanup(rows: DayRow[], habits: DayHabit[], changes: Removal[]): CleanupPreview {
  const { results } = dayTransaction(rows, habits, changes);
  return { changes, revisions: revisionsOf(rows), preview: readDayData(rows[0]?.payload, rows[1]?.payload), results };
}

export function previewUndo(rows: DayRow[], habits: DayHabit[]): UndoPreview {
  const { results } = dayTransaction(rows, habits, 'undo');
  const undoRevision = rows[2]?.revision;
  if (!undoRevision) throw new DayError('No previous day types.');
  return { undoRevision, revisions: revisionsOf(rows), results, frames: frameList(rows[2]?.payload).length };
}

const frameList = (payload: unknown): { changes?: unknown }[] => {
  const frames = (payload as { frames?: unknown } | null | undefined)?.frames;
  return Array.isArray(frames) ? frames : [];
};

/**
 * Whether the synced rows show that exactly this previewed transaction committed: the RPC advanced all three
 * revisions by one, and the history gained this frame (clean-up) or lost the newest one (undo). Used after a lost
 * response, so a save the server already applied is reported as done instead of failed.
 */
export function committed(prepared: CleanupPreview | UndoPreview, rows: DayRow[]): boolean {
  if (rows.length !== prepared.revisions.length
    || !rows.every((row, i) => row?.revision === prepared.revisions[i] + 1)) return false;
  const frames = frameList(rows[2]?.payload);
  if ('undoRevision' in prepared) return frames.length === prepared.frames - 1;
  return equalData(frames[frames.length - 1]?.changes, prepared.changes);
}

/**
 * Undo that can never succeed from these rows (links changed or habit metadata removed after the frame). Pure and
 * local: `null` when it would apply or cannot be decided yet (unsynced, not loaded).
 */
export function undoRefusal(readRows: () => DayRow[]): CleanupFailure | null {
  try {
    dayTransaction(readRows(), [], 'undo');
    return null;
  } catch (error) {
    if (!(error instanceof DayError)) return null;
    const failure = cleanupFailure(error);
    return failure === 'replay' || failure === 'invalid' ? failure : null;
  }
}

const names = (list: Result['habits'], limit = 8) => {
  const shown = list.slice(0, limit).map((h) => h.name ?? h.id);
  return shown.join(', ') + (list.length > shown.length ? cleanupCopy.andMore(list.length - shown.length) : '');
};

/** Exact lines for the confirmation sheet: source, target, affected names, counts, dates and weekdays. */
export function previewLines(results: readonly Result[]): string[] {
  const c = cleanupCopy.confirm;
  return results.flatMap((r) => {
    const active = r.habits.filter((h) => h.status === 'active');
    const archived = r.habits.filter((h) => h.status === 'archived');
    const missing = r.habits.filter((h) => h.status === 'missing');
    const lines = [r.targetName ? c.move(r.name, r.targetName) : c.remove(r.name)];
    if (active.length) lines.push(c.habits(active.length, names(active)));
    if (archived.length) lines.push(c.archived(archived.length, names(archived)));
    if (missing.length) lines.push(c.missing(missing.length));
    if (r.dates.length) {
      const shown = r.dates.slice(0, 6).map(shortDate).join(', ');
      lines.push(c.dates(r.dates.length, shown + (r.dates.length > 6 ? cleanupCopy.andMoreDays(r.dates.length - 6) : '')));
    }
    if (r.weekdays.length) lines.push(c.weekdays(weekdayList(r.weekdays)));
    if (!r.habits.length && !r.dates.length && !r.weekdays.length) lines.push(c.nothing);
    if (r.builtin) lines.push(c.builtin);
    return lines;
  });
}

export function undoLines(results: readonly Result[]): string[] {
  return results.flatMap((r) => [
    cleanupCopy.undo.restore(r.name),
    cleanupCopy.undo.counts(r.counts.habits, r.counts.dates, r.counts.weekdays),
  ]);
}

/** Summary of the newest recovery frame for the undo button. Tolerant: a malformed record shows nothing. */
export function lastFrameSummary(payload: unknown): string | null {
  const frames = (payload as { frames?: unknown } | null | undefined)?.frames;
  if (!Array.isArray(frames) || !frames.length) return null;
  const frame = frames[frames.length - 1] as {
    before?: { calendar?: { custom?: unknown } }; changes?: unknown;
  } | null;
  if (!frame || !Array.isArray(frame.changes) || !frame.changes.length) return null;
  const custom = Array.isArray(frame.before?.calendar?.custom) ? frame.before.calendar.custom as unknown[] : [];
  const label = (id: unknown) => {
    if (typeof id !== 'string') return '?';
    if (isBuiltinDayKind(id)) return DAY_KIND_LABEL[id];
    const found = custom.find((item) => (item as { id?: unknown } | null)?.id === id) as { label?: unknown } | undefined;
    return typeof found?.label === 'string' ? found.label : id;
  };
  return (frame.changes as { source?: unknown; target?: unknown }[]).map((change) => (change?.target
    ? cleanupCopy.undo.frameMove(label(change.source), label(change.target))
    : cleanupCopy.undo.frameRemove(label(change?.source)))).join(', ');
}

/** I/O the flow needs, injected so the refusal paths are testable without a phone. */
export type CleanupDeps = {
  /** Push local edits and pull the latest account records. Throws offline. */
  refresh: () => Promise<void>;
  /** The acknowledged rows for `dayKeys`. Throws `Unsynced edit` / `Sync required`. */
  rows: () => DayRow[];
  /** The complete active and archived habit inventory, fetched fresh. */
  habits: () => Promise<DayHabit[]>;
  /** `saveDays()` bound to the owner. Resolves `false` when the server committed but the follow-up pull failed. */
  save: (habits: DayHabit[], request:
    { changes: Removal[]; preview: DayData; revisions: number[]; results: unknown[] }
    | { undoRevision: number; revisions: number[] }) => Promise<boolean>;
};

export type Outcome<T> = { ok: true; value: T } | { ok: false; failure: CleanupFailure };

async function fresh(deps: CleanupDeps) {
  const [, habits] = await Promise.all([deps.refresh(), deps.habits()]);
  return { rows: deps.rows(), habits };
}

/** Refresh, then preview against the same revisions that `apply` will guard. */
export async function loadCleanupPreview(deps: CleanupDeps, changes: Removal[]): Promise<Outcome<CleanupPreview>> {
  try {
    const { rows, habits } = await fresh(deps);
    return { ok: true, value: previewCleanup(rows, habits, changes) };
  } catch (error) {
    return { ok: false, failure: cleanupFailure(error) };
  }
}

export async function loadUndoPreview(deps: CleanupDeps): Promise<Outcome<UndoPreview>> {
  try {
    const { rows, habits } = await fresh(deps);
    return { ok: true, value: previewUndo(rows, habits) };
  } catch (error) {
    return { ok: false, failure: cleanupFailure(error) };
  }
}

/**
 * Commits one previewed clean-up. Any refusal refreshes and requires a fresh preview; a committed save is never
 * replayed (`value: false` means saved, sync pending).
 */
export async function applyCleanup(deps: CleanupDeps, prepared: CleanupPreview | UndoPreview): Promise<Outcome<boolean>> {
  try {
    const request = 'undoRevision' in prepared
      ? { undoRevision: prepared.undoRevision, revisions: prepared.revisions }
      : { changes: prepared.changes, preview: prepared.preview, revisions: prepared.revisions, results: prepared.results };
    // A fresh inventory: a habit deleted, archived or renamed after the preview changes the results, so `saveDays()`
    // refuses with `Changed preview` instead of committing something the owner did not see.
    const habits = await deps.habits();
    return { ok: true, value: await deps.save(habits, request) };
  } catch (error) {
    // A timeout or dropped response can follow a commit. Never resend: pull, and if the rows show this exact
    // transaction, report success so open editors still swap the removed ID.
    const pulled = await deps.refresh().then(() => true, () => false);
    if (pulled) {
      try {
        if (committed(prepared, deps.rows())) return { ok: true, value: true };
      } catch {
        // Unsynced or not loaded: fall through to the original refusal.
      }
    }
    return { ok: false, failure: cleanupFailure(error) };
  }
}
