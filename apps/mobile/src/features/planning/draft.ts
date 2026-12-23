import { Temporal } from '@js-temporal/polyfill';

import { dueDate, dueMinutes } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';
import { type BuiltinDayKind, type CustomDayKind, dayKindOn, type DayKind, type WeekPattern } from '../dayType/model.ts';
import { type Book, type Change, type Incoming, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';
import {
  isPlanningDraftKey, MAX_DRAFT_PRIORITIES, mergePlanningDrafts, planningDraftKey, readPlanningDraft, sameDraftContent,
  type PlanningDraft,
} from './extras.ts';

// B: the evening draft for tomorrow, in its own account book. Never under `local/planning-extras-v1/`: the version
// without drafts loads every page there strictly, so one local draft page would make its bindings unreadable.
export type PlanningDraftsBook = Book<PlanningDraft>;
export const planningDraftsPrefix = (owner: string) => 'local/planning-drafts-v1/' + encodeURIComponent(owner) + '/';
// Losing copies of concurrent saves. Local only, outside the scanned page directory, never synced or backed up.
export const draftConflictPrefix = (owner: string) => 'local/planning-draft-conflicts-v1/' + encodeURIComponent(owner) + '/';
export const draftConflictKey = (owner: string, draft: PlanningDraft) =>
  draftConflictPrefix(owner) + planningDraftKey(draft.date) + '/' + draft.writeId;

/** The calendar day after `date`. Calendar arithmetic, never elapsed milliseconds (DST days are 23 or 25 hours). */
export const tomorrowOf = (date: string) => Temporal.PlainDate.from(date).add({ days: 1 }).toString();

function current(book: PlanningDraftsBook, key: string) {
  const row = book.get(key);
  return row?.pending ?? row?.base;
}

/** The draft for one target day, whether still unsent or acknowledged. */
export const planningDraft = (book: PlanningDraftsBook, date: string): PlanningDraft | undefined =>
  current(book, planningDraftKey(date));

/** Thrown when the draft changed (another device, another screen) since the editor loaded it. */
export class DraftChanged extends Error {
  constructor() { super('Planning draft changed'); }
}

/**
 * Saves a whole draft. `expectedWriteId` is the draft the editor started from (null: none); a different one means
 * someone else saved first, and nothing is written. Saving the same choices again writes nothing.
 */
export function putPlanningDraft(book: PlanningDraftsBook, draft: PlanningDraft, expectedWriteId?: string | null): PlanningDraftsBook {
  const key = planningDraftKey(draft.date);
  readPlanningDraft(key, draft);
  const before = current(book, key);
  if (expectedWriteId !== undefined && (before?.writeId ?? null) !== expectedWriteId) throw new DraftChanged();
  if (before && sameDraftContent(before, draft)) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: draft });
}

/** A validated draft from the editor's choices. Each priority records the exact occurrence it was chosen for. */
export function makePlanningDraft({ date, dayKind, picks, updatedAt, writeId }: {
  date: string; dayKind: string | null; picks: readonly Pick<Task, 'id' | 'due_at'>[]; updatedAt: Date; writeId: string;
}): PlanningDraft {
  if (picks.length > MAX_DRAFT_PRIORITIES || picks.some(task => !task.due_at)) throw new Error('Invalid priorities');
  return readPlanningDraft(planningDraftKey(date), {
    version: 1, date, dayKind,
    mitIds: picks.map(task => task.id),
    occurrences: picks.map(task => ({ id: task.id, due: task.due_at! })),
    updatedAt: updatedAt.toISOString(),
    writeId: writeId.toLowerCase(),
  });
}

/** A fresh write of an older version's choices (restoring a conflict copy): new time, new write id. */
export const restoredDraft = (draft: PlanningDraft, updatedAt: Date, writeId: string): PlanningDraft =>
  readPlanningDraft(planningDraftKey(draft.date), { ...draft, updatedAt: updatedAt.toISOString(), writeId: writeId.toLowerCase() });

// Losing drafts found while receiving, keyed by the exact book `receive` returned. Its persist writes them in the
// same disk batch as the pages, so a crash never keeps the winner and loses the copy.
const losers = new WeakMap<PlanningDraftsBook, PlanningDraft[]>();

function receive(book: PlanningDraftsBook, rows: Incoming[], sent: Map<string, Change<PlanningDraft>>): PlanningDraftsBook {
  const next = new Map(book);
  const lost: PlanningDraft[] = [];
  for (const { record_key: key, revision, payload } of rows) {
    const prior = next.get(key);
    if (!Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new Error('Invalid revision');
    const base = readPlanningDraft(key, payload);
    const local = prior?.pending;
    // A lost reply: the server already holds what we sent. A later local save still wins over its own echo.
    const accepted = same(sent.get(key)?.value, base) || same(prior?.unconfirmed, base);
    let value = local;
    if (local && !accepted) {
      const merged = mergePlanningDrafts(prior?.base, local, base);
      value = merged.value;
      if (merged.loser) lost.push(merged.loser);
    }
    next.set(key, { revision, base, pending: value && !same(value, base) ? value : undefined });
  }
  if (lost.length) losers.set(next, lost);
  return next;
}

const stored = pageStore(planningDraftsPrefix, isPlanningDraftKey, readPlanningDraft, receive);
export const planningDraftsPages: typeof stored = {
  ...stored,
  async writeBook(owner, disk, before, after, blocked) {
    const pairs = stored.writes(owner, before, after, blocked);
    for (const loser of losers.get(after) ?? []) pairs.push([draftConflictKey(owner, loser), JSON.stringify(loser)]);
    if (pairs.length) await disk.multiSet(pairs);
  },
};

/** Whether persisting `book` also wrote conflict copies (so a screen showing them reads them again). */
export const wroteDraftConflicts = (book: PlanningDraftsBook) => losers.has(book);

/** Each draft is sent on its own: an unreadable (newer) draft for one day never holds back another. */
export const canSendPlanningDraft = (key: string, book: PlanningDraftsBook) => !!book.get(key)?.pending;

/** The day a conflict copy's disk name is for, or undefined for a name that isn't one. */
export function draftConflictDate(owner: string, name: string): string | undefined {
  const prefix = draftConflictPrefix(owner);
  if (!name.startsWith(prefix)) return;
  const key = name.slice(prefix.length).split('/').slice(0, 2).join('/');
  return isPlanningDraftKey(key) ? key.slice(key.indexOf('/') + 1) : undefined;
}

/** The conflict copies for `date` from raw disk rows. An unreadable copy is ignored, never thrown. */
export function readDraftConflicts(owner: string, date: string, pairs: readonly (readonly [string, string | null])[]) {
  const prefix = draftConflictPrefix(owner) + planningDraftKey(date) + '/';
  const copies: PlanningDraft[] = [];
  for (const [name, raw] of pairs) {
    if (!name.startsWith(prefix) || !raw) continue;
    try {
      const draft = readPlanningDraft(planningDraftKey(date), JSON.parse(raw));
      if (name === prefix + draft.writeId) copies.push(draft);
    } catch { /* A newer or damaged copy: leave it on disk. */ }
  }
  return copies.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export function exportPlanningDrafts(book: PlanningDraftsBook): Record<string, string> {
  return Object.fromEntries([...book.keys()].flatMap(key => {
    const value = current(book, key);
    return value ? [[key, JSON.stringify(value)]] : [];
  }));
}

/**
 * Additive: a draft already on this phone (sent or not) is kept. A draft for a day before `today` is history, not
 * a plan: it is never brought back (it would only be uploaded again and conflict with nothing useful).
 */
export function importPlanningDrafts(book: PlanningDraftsBook, key: string, raw: string, today: string): PlanningDraftsBook {
  const value = readPlanningDraft(key, JSON.parse(raw));
  if (value.date < today || current(book, key)) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: value });
}

/**
 * Whether the open tasks are known well enough to judge or save a draft. A first fetch paused offline (empty cache)
 * is not loading and not an error: without this its empty list reads as "every priority is gone".
 */
export const draftTasksReady = ({ tasks, isPending, isError }: { tasks: readonly unknown[]; isPending: boolean; isError: boolean }) =>
  !isPending && (!isError || tasks.length > 0);

// ---- Morning reconciliation ------------------------------------------------------------------------------------

/**
 * `kept`: same occurrence. `retimed`: same day, other time (kept). `gone`: completed or deleted.
 * `moved`: now on another day. `advanced`: a repeating task that moved on to a later occurrence under the same id.
 */
export type DraftItemStatus = 'kept' | 'retimed' | 'gone' | 'moved' | 'advanced';
export type DraftItem = { id: string; task?: Task; status: DraftItemStatus; edited: boolean };
/** `calendar`: the draft keeps the calendar's kind. `missing`: its kind was deleted, a new choice is required. */
export type DraftKindState = 'calendar' | 'ok' | 'missing' | 'conflict';
export type DraftReview = {
  date: string;
  writeId: string;
  items: DraftItem[];
  /** The priorities acceptance writes, in the chosen order: only surviving occurrences. */
  ids: string[];
  kind: {
    draft: string | null;
    /** The calendar's current kind for the day, and its explicit per-date choice if any. */
    calendar: DayKind;
    manual: DayKind | null;
    state: DraftKindState;
    active: string[];
  };
  /**
   * The day's priorities already set (another device, or an earlier partial acceptance). `conflict`: both lists
   * have priorities and they differ, so the owner has to pick one; acceptance never picks for her.
   */
  focus: { before: string[]; conflict: boolean };
  /** Timed tasks on the day that did not exist when the draft was saved. */
  newTimed: string[];
};
export type CalendarState = {
  kinds: Readonly<Record<string, DayKind>>;
  week?: WeekPattern;
  custom?: readonly CustomDayKind[];
  hiddenBuiltins?: readonly BuiltinDayKind[];
};

const later = (a: string | null | undefined, b: string) => !!a && Date.parse(a) > Date.parse(b);

/**
 * Compares a draft with the live tasks, day kinds, calendar and priorities. Pure: run it on every meaningful
 * revision and again immediately before acceptance. Never adds anything the owner did not choose.
 */
export function reconcileDraft(draft: PlanningDraft, tasks: readonly Task[], activeKinds: readonly { id: string }[],
  currentFocus: { date: string; mitIds: readonly string[] }, calendar: CalendarState): DraftReview {
  const open = new Map(tasks.filter(task => !task.completed_at).map(task => [task.id, task]));
  const items = draft.mitIds.map((id, i): DraftItem => {
    const task = open.get(id);
    if (!task?.due_at) return { id, task, status: 'gone', edited: false };
    const edited = later(task.updated_at, draft.updatedAt);
    const chosen = draft.occurrences[i].due;
    if (Date.parse(task.due_at) === Date.parse(chosen)) return { id, task, status: 'kept', edited };
    if (dueDate(task)?.toString() === draft.date) return { id, task, status: 'retimed', edited };
    const advanced = !!task.recurrence_rule && Date.parse(task.due_at) > Date.parse(chosen);
    return { id, task, status: advanced ? 'advanced' : 'moved', edited };
  });
  const ids = items.filter(item => item.status === 'kept' || item.status === 'retimed').map(item => item.id);
  const active = activeKinds.map(kind => kind.id);
  const manual = calendar.kinds[draft.date] ?? null;
  const state: DraftKindState = draft.dayKind === null ? 'calendar' : !active.includes(draft.dayKind) ? 'missing'
    : manual !== null && manual !== draft.dayKind ? 'conflict' : 'ok';
  const before = currentFocus.date === draft.date ? [...currentFocus.mitIds] : [];
  const newTimed = tasks.filter(task => !task.completed_at && dueDate(task)?.toString() === draft.date
    && dueMinutes(task) !== null && later(task.created_at, draft.updatedAt)).map(task => task.id);
  return {
    date: draft.date, writeId: draft.writeId, items, ids,
    kind: {
      draft: draft.dayKind, manual, state, active,
      calendar: dayKindOn(draft.date, calendar.kinds, calendar.week, calendar.custom, calendar.hiddenBuiltins),
    },
    focus: { before, conflict: before.length > 0 && ids.length > 0 && before.join() !== ids.join() },
    newTimed,
  };
}

/**
 * The kind acceptance writes: undefined writes nothing (the calendar stays), a string sets that day.
 * `choice` is the owner's pick on the confirm screen (null: keep the calendar). A deleted kind needs a choice.
 */
export function draftKindToApply(review: DraftReview, choice?: string | null): string | undefined | 'needed' {
  if (choice === null) return undefined;
  if (choice !== undefined) return review.kind.active.includes(choice) ? choice : 'needed';
  if (review.kind.state === 'missing') return 'needed';
  return review.kind.state === 'calendar' ? undefined : review.kind.draft ?? undefined;
}

/** Which priorities the confirmation keeps: last night's (`draft`) or the ones already set today (`today`). */
export type FocusChoice = 'today' | 'draft';

/**
 * Whether acceptance writes the draft's priorities. Nothing surviving from the draft never clears a list already
 * chosen today (`keep`). Two different non-empty lists need the owner's explicit choice (`needed`).
 */
export function draftFocusToApply(review: DraftReview, choice?: FocusChoice): 'write' | 'keep' | 'needed' {
  if (!review.ids.length) return 'keep';
  if (!review.focus.conflict) return 'write';
  return choice === 'draft' ? 'write' : choice === 'today' ? 'keep' : 'needed';
}
