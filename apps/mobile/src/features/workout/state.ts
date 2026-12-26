import {
  archive, clean, type Draft, type Entry, exerciseInfo, exerciseLabel, type File, isWorkoutKey, liveKey, monthKey, type Page,
  readWorkout, readWorkoutPage as readPage, type Row, routinesKey, uid,
} from '../../../../../packages/shared/workout.ts';
import { mergeOrders, setTip, splitOrders, type Tip } from '../../../../../packages/shared/workoutWriting.ts';
import { type Book, type Change, type Incoming, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';
import { parseAlternatives, sourceSlot } from './alternatives.ts';
import { resumeMemos, writingPrefix } from './memoDraft.ts';
import { importedDeletions, keepAccountRows } from './restore.ts';
import { archiveBlocks, performed } from './rounds.ts';

export { isWorkoutKey, liveKey, monthKey, readWorkout, routinesKey } from '../../../../../packages/shared/workout.ts';

export const workoutPrefix = (owner: string) => 'local/workout-v1/' + encodeURIComponent(owner) + '/';
export type WorkoutBook = Book<Page>;

function page(book: WorkoutBook, key: string) {
  const row = book.get(key);
  return row?.pending ?? row?.base;
}
const rows = (book: WorkoutBook, key: string) => (page(book, key) as File | undefined)?.rows ?? [];
const active = (row: Row): row is Entry => !('deleted' in row);
export const routines = (book: WorkoutBook) => rows(book, routinesKey).filter(active);
export const history = (book: WorkoutBook) => [...book.keys()].filter(k => k !== liveKey && k !== routinesKey)
  .flatMap(k => rows(book, k).filter(active)).sort((a, b) => b.start - a.start);

// Starting or updating a draft changes the book, but not the monthly pages.
export function createHistorySelector() {
  let prior: WorkoutBook | undefined;
  let logs: Entry[] = [];
  return (book: WorkoutBook) => {
    const months = [...book.keys()].filter(k => k !== liveKey && k !== routinesKey);
    if (!prior || months.length !== prior.size || months.some(k => prior?.get(k) !== book.get(k))) {
      prior = new Map(months.map(k => [k, book.get(k)!]));
      logs = history(prior);
    }
    return logs;
  };
}
function storedLive(book: WorkoutBook) {
  const current = page(book, liveKey);
  return current && 'live' in current ? current.live : null;
}
export function liveOf(book: WorkoutBook) {
  const d = storedLive(book);
  if (!d) return null;
  // A draft started before slot ids can be linked by an unambiguous label.
  const legacy = new Map<string, string>();
  if (d.source && !d.blocks.some(g => g.some(e => e.id.includes('/slot/')))) {
    d.source.blocks.forEach((g, i) => g.forEach(([label], j) => {
      if (label.includes('대체')) legacy.set(label, legacy.has(label) ? '' : '/slot/' + i + '/' + j);
    }));
  }
  return { ...d, blocks: d.blocks.map(g => g.map(e => ({
    ...e, id: e.id + (legacy.get(e.name) ?? ''), ...exerciseInfo(e.name),
  }))) };
}

function write(book: WorkoutBook, key: string, pending: Page, restoring = false): WorkoutBook {
  if (same(page(book, key), pending)) return book;
  const prior = book.get(key);
  const imported = 'rows' in pending ? importedDeletions(rows(book, key), pending.rows, prior?.imported, restoring) : undefined;
  return new Map(book).set(key, { revision: 0, ...prior, pending, imported });
}

export function saveLive(book: WorkoutBook, live: Draft | null, expected: string | undefined) {
  if (storedLive(book)?.id !== expected) throw new Error('Workout changed');
  const stored = live && { ...live, blocks: live.blocks.map(g => g.map(({ note, memo, ...e }) => ({
    ...e, name: exerciseLabel(e.name, note, memo),
  }))) };
  // Never carry a restarted draft's unconfirmed snapshot into a discard.
  const pending = readPage(liveKey, { version: 1, live: stored });
  return new Map(book).set(liveKey, { revision: 0, pending });
}

function file(rows: Row[], orders: string[][] = []): File {
  const saved = [...new Map(orders.map(ids => [JSON.stringify(ids), ids])).values()];
  return saved.length ? { version: 1, rows, orders: saved } : { version: 1, rows };
}
function savedOrders(book: WorkoutBook) {
  return (page(book, routinesKey) as File | undefined)?.orders ?? [];
}
export function tipsOf(book: WorkoutBook) {
  return splitOrders(savedOrders(book)).tips;
}

export function saveTip(book: WorkoutBook, name: string, text: string, before: Tip[] = []) {
  const current = page(book, routinesKey) as File | undefined;
  if (!same(tipsOf(book).get(clean(name)) ?? [], before)) throw new Error('Tip changed');
  if (!before.length && !text.trim()) return book;
  const next = setTip(current ?? { version: 1, rows: [] }, name, text);
  return write(book, routinesKey, readWorkout(routinesKey, next));
}
export function otherOrders(book: WorkoutBook) {
  const list = routines(book);
  const existing = new Map(list.map(v => [v.id, v]));
  return splitOrders(savedOrders(book)).rotations.map(ids => [
    ...ids.flatMap(id => existing.get(id) ?? []), ...list.filter(e => !ids.includes(e.id)),
  ]).filter(order => !same(order, list));
}
const keyOf = (entry: Entry) => entry.start ? monthKey(entry.start) : routinesKey;
const copy = (entry: Entry): Entry => ({ ...entry, id: uid(), name: entry.name + ' · 보관본' });

// A draft can outlive the version that was on screen. Preserve both edits. A
// stale delete must never remove a newer version the owner hasn't seen.
export function saveEntry(book: WorkoutBook, value: Entry | null, before?: Entry): WorkoutBook {
  const ref = value ?? before!;
  const key = keyOf(ref);
  const list = [...rows(book, key)];
  const i = list.findIndex(row => row.id === ref.id);
  const prior = list[i];
  if (same(prior, value)) return book;
  if (!same(prior, before)) {
    if (!value) throw new Error('Workout changed');
    list.push(copy(value));
  } else if (i < 0 && value) list.push(value);
  else list[i] = value ?? { id: ref.id, deleted: true };
  return write(book, key, readWorkout(key, file(list, key === routinesKey ? savedOrders(book) : [])));
}

export function restoreEntry(book: WorkoutBook, entry: Entry) {
  const key = keyOf(entry);
  return write(book, key, file(rows(book, key).map(r => r.id === entry.id && !active(r) ? entry : r), key === routinesKey ? savedOrders(book) : []));
}

export function orderRoutines(book: WorkoutBook, order: Entry[], recover = false) {
  const existing = new Map(rows(book, routinesKey).map(e => [e.id, e]));
  const result: Row[] = [];
  for (const e of order) {
    const here = existing.get(e.id);
    if (here) result.push(here);
    existing.delete(e.id);
  }
  const orders = savedOrders(book);
  return write(book, routinesKey, file(result.concat([...existing.values()]),
    recover ? [...orders, routines(book).map(v => v.id)] : orders));
}

// A queued input can follow an undo before the screen receives the new
// snapshot. Only a routine save or undo may replace the stored source.
export function saveProgress(book: WorkoutBook, d: Draft) {
  return saveLive(book, { ...d, source: storedLive(book)?.source ?? null }, d.id);
}

export type DefaultUndo = { session: string; before: Entry | null; saved: Entry };

export function saveDefault(book: WorkoutBook, d: Draft, value: Entry) {
  const prior = d.source;
  if (!prior || prior.id !== value.id || !same(storedLive(book)?.source, prior)) throw new Error('Workout changed');
  const next = saveEntry(book, value, prior);
  const plans = routines(next);
  const conflict = !same(plans.find(p => p.id === prior.id), value);
  // saveEntry appends a protected copy on a stale edit. Never rebind the
  // session to that copy or offer undo for another device's identical edit.
  const undo: DefaultUndo | undefined = next === book ? undefined : {
    session: d.id, before: conflict ? null : prior, saved: conflict ? plans[plans.length - 1] : value,
  };
  return { book: saveLive(next, { ...d, source: conflict ? prior : value }, d.id), undo };
}

export function undoDefault(book: WorkoutBook, { session, before, saved }: DefaultUndo) {
  if (!same(routines(book).find(p => p.id === saved.id), saved)) throw new Error('Workout changed');
  const next = saveEntry(book, before, saved);
  const live = storedLive(book);
  if (!before || live?.id !== session || !same(live.source, saved)) return next;
  // This is the encoded live page. Keep all intervening set edits and the performed name.
  return write(next, liveKey, readPage(liveKey, { version: 1, live: { ...live, source: before } }));
}

export function finish(book: WorkoutBook, d: Draft, update: boolean, end: number) {
  const recorded = saveEntry(book, archive({ ...d, blocks: archiveBlocks(d.blocks) }, false, end));
  const source = storedLive(book)?.source;
  let next = recorded;
  if (update && source) {
    const blocks = archiveBlocks(d.blocks, member => !!sourceSlot(source, member.id));
    const plan = archive({ ...d, blocks, source }, true, 0);
    // “루틴에도 반영” keeps edits to sets and order without promoting a temporary choice.
    blocks.forEach((g, i) => g.forEach((ex, j) => {
      const slot = sourceSlot(source, ex.id);
      if (!slot) return;
      const { name, note } = exerciseInfo(slot[0]);
      const choices = parseAlternatives(name, note).names;
      // A first alternative entered during this session lives only in its local note.
      const options = choices.length ? choices : parseAlternatives(name, ex.note).names;
      if (!ex.parts && name !== ex.name && !options.includes(ex.name)) return;
      const target = plan.blocks[i][j];
      target[0] = slot[0];
      // A temporary substitute's load isn't a target for the default (and
      // vice versa after promotion). Keep the slot's own targets by round.
      ex.sets.forEach((set, k) => {
        if (clean(performed(ex, k).name) === clean(name)) return;
        const prior = slot[1][k];
        target[1][k] = [prior?.[0] ?? '', prior?.[1] ?? '', set.seconds, false];
      });
    }));
    next = saveEntry(recorded, plan, source);
  }
  return saveLive(next, null, d.id);
}

function merge(key: string, local: File, remote: File, base?: File, imported?: string[]): File {
  const prior = new Map(base?.rows.map(v => [v.id, v]));
  const result = new Map(remote.rows.map(v => [v.id, v]));
  const copies: Entry[] = [];
  for (const v of keepAccountRows(local.rows, remote.rows, imported)) {
    const here = result.get(v.id);
    const original = prior.get(v.id);
    if (same(v, original) || same(v, here)) continue;
    if (!here || same(here, original)) result.set(v.id, v);
    else {
      const displaced = active(v) ? v : active(here) ? here : undefined;
      if (!active(v)) result.set(v.id, v);
      if (displaced) copies.push(copy(displaced));
    }
  }
  const common = (list: Row[]) => list.filter(e => prior.has(e.id)).map(e => e.id);
  const orders = key === routinesKey ? mergeOrders(local, remote, base) : [];
  const reordered = key === routinesKey && base && !same(common(local.rows), common(base.rows));
  if (reordered && same(common(remote.rows), common(base.rows))) {
    const moved = local.rows.flatMap(v => {
      const row = result.get(v.id);
      result.delete(v.id);
      return row ? [row] : [];
    });
    return file([...moved, ...result.values(), ...copies], orders);
  }
  // Keep both orders when two devices moved the same routines offline.
  if (reordered && !same(common(local.rows), common(remote.rows))) orders.push(local.rows.filter(active).map(e => e.id));
  return file([...result.values(), ...copies], orders);
}

function receive(book: WorkoutBook, incoming: Incoming[], sent: Map<string, Change<Page>>): WorkoutBook {
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of incoming) {
    const prior = next.get(key);
    if (!Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new Error('Invalid revision');
    const base = readWorkout(key, payload);
    const local = prior?.pending as File | undefined;
    const accepted = same(sent.get(key)?.value, base) || same(prior?.unconfirmed, base);
    const value = local && !accepted ? merge(key, local, base, prior?.base as File | undefined, prior?.imported) : local;
    next.set(key, { revision, base, pending: same(value, base) ? undefined : value });
  }
  return next;
}

const pages = pageStore(workoutPrefix, k => k === liveKey || isWorkoutKey(k), readPage, receive);
export async function clearFinishedJournal(owner: string, disk: Parameters<typeof pages.writeBook>[1],
  before: WorkoutBook, after: WorkoutBook) {
  if (before.get(liveKey) !== after.get(liveKey) && !storedLive(after)) {
    // The atomic finish/discard already succeeded. An obsolete recovery
    // copy can never apply to the next session, even if cleanup fails.
    await disk.removeItem(writingPrefix(owner) + 'live').catch(() => {});
  }
}
export const workoutPages: typeof pages = {
  ...pages,
  async loadBook(owner, disk, blocked) {
    const book = await pages.loadBook(owner, disk, blocked);
    if (!storedLive(book) || blocked?.size) return book;
    const raw = await disk.getStrict(writingPrefix(owner) + 'live');
    if (!raw) return book;
    const draft = liveOf(book)!;
    const resumed = resumeMemos(draft, raw);
    const restored = resumed === draft ? book : saveProgress(book, resumed);
    // Make recovery durable before another keystroke can replace the journal.
    await pages.writeBook(owner, disk, book, restored);
    await disk.removeItem(writingPrefix(owner) + 'live').catch(() => {});
    return restored;
  },
  async writeBook(owner, disk, before, after, blocked) {
    await pages.writeBook(owner, disk, before, after, blocked);
    await clearFinishedJournal(owner, disk, before, after);
  },
};
export const exportWorkouts = (book: WorkoutBook): Record<string, string> =>
  Object.fromEntries([...book.keys()].filter(isWorkoutKey).map(key => [key, JSON.stringify(page(book, key))]));

export function importWorkout(book: WorkoutBook, key: string, raw: string): WorkoutBook {
  const value = readWorkout(key, JSON.parse(raw));
  const list = rows(book, key);
  const existing = new Map(list.map(r => [r.id, r]));
  const additions: Row[] = [];
  for (const row of value.rows) {
    const here = existing.get(row.id);
    if (!here) { additions.push(row); continue; }
    if (key === routinesKey || !active(here) || !active(row) || same(row, here)) continue;
    // Restore never overwrites the device or resurrects a deleted session.
    // Keep a missing backed-up line once, even on repeated imports.
    const missing = row.blocks.some((g, i) => g.some(([label], j) => {
      const { name, memo } = exerciseInfo(label);
      const local = exerciseInfo(here.blocks[i]?.[j]?.[0] ?? '');
      return memo && (local.name !== name || local.memo !== memo);
    }));
    if (missing && !list.some(r => active(r) && r.start === row.start && same(r.blocks, row.blocks))) additions.push(copy(row));
  }
  return write(book, key, file([...list, ...additions],
    key === routinesKey ? [...savedOrders(book), ...value.orders ?? []] : []), true);
}

// While the editor owns a live draft, its disk acknowledgements do not
// invalidate the routine list or sort the complete history on each input.
export function createWorkoutSelector() {
  let prior: WorkoutBook | undefined;
  return (book: WorkoutBook | null | undefined) => {
    if (!book) { prior = undefined; return book; }
    if (prior === book) return prior;
    const live = storedLive(book);
    const earlier = prior && storedLive(prior);
    if (prior && live && live.id === earlier?.id && live.source === earlier.source && prior.size === book.size) {
      let samePages = true;
      for (const [key, row] of book) {
        if (key !== liveKey && prior.get(key) !== row) { samePages = false; break; }
      }
      if (samePages) return prior;
    }
    prior = book;
    return book;
  };
}
