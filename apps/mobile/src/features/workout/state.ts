import {
  archive, type Draft, type Entry, exerciseInfo, exerciseLabel, type File, isWorkoutKey, liveKey, monthKey, type Page,
  readWorkout, readWorkoutPage as readPage, type Row, routinesKey, uid,
} from '../../../../../packages/shared/workout.ts';
import { type Book, type Change, type Incoming, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';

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
  return d && { ...d, blocks: d.blocks.map(g => g.map(e => ({ ...e, ...exerciseInfo(e.name) }))) };
}

function write(book: WorkoutBook, key: string, pending: Page): WorkoutBook {
  if (same(page(book, key), pending)) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending });
}

export function saveLive(book: WorkoutBook, live: Draft | null, expected: string | undefined) {
  if (storedLive(book)?.id !== expected) throw new Error('Workout changed');
  const stored = live && { ...live, blocks: live.blocks.map(g => g.map(({ note, ...e }) => ({
    ...e, name: exerciseLabel(e.name, note),
  }))) };
  // Never carry a restarted draft's unconfirmed snapshot into a discard.
  const pending = readPage(liveKey, { version: 1, live: stored });
  return new Map(book).set(liveKey, { revision: 0, pending });
}

function file(rows: Row[], orders: string[][] = []): File {
  const saved = orders.filter((ids, i) => orders.findIndex(o => same(o, ids)) === i);
  return saved.length ? { version: 1, rows, orders: saved } : { version: 1, rows };
}
function savedOrders(book: WorkoutBook) {
  return (page(book, routinesKey) as File | undefined)?.orders ?? [];
}
export function otherOrders(book: WorkoutBook) {
  const list = routines(book);
  const existing = new Map(list.map(v => [v.id, v]));
  return savedOrders(book).map(ids => [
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

export function finish(book: WorkoutBook, d: Draft, update: boolean, end: number) {
  const recorded = saveEntry(book, archive(d, false, end));
  const next = update && d.source ? saveEntry(recorded, archive(d, true, 0), d.source) : recorded;
  return saveLive(next, null, d.id);
}

function merge(key: string, local: File, remote: File, base?: File): File {
  const prior = new Map(base?.rows.map(v => [v.id, v]));
  const result = new Map(remote.rows.map(v => [v.id, v]));
  const copies: Entry[] = [];
  for (const v of local.rows) {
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
  const orders = [...remote.orders ?? [], ...local.orders ?? []];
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
    const value = local && !accepted ? merge(key, local, base, prior?.base as File | undefined) : local;
    next.set(key, { revision, base, pending: same(value, base) ? undefined : value });
  }
  return next;
}

export const workoutPages = pageStore(workoutPrefix, k => k === liveKey || isWorkoutKey(k), readPage, receive);
export const exportWorkouts = (book: WorkoutBook): Record<string, string> =>
  Object.fromEntries([...book.keys()].filter(isWorkoutKey).map(key => [key, JSON.stringify(page(book, key))]));

export function importWorkout(book: WorkoutBook, key: string, raw: string): WorkoutBook {
  const value = readWorkout(key, JSON.parse(raw));
  const list = rows(book, key);
  const existing = new Set(list.map(r => r.id));
  return write(book, key, file([...list, ...value.rows.filter(r => !existing.has(r.id))],
    key === routinesKey ? [...savedOrders(book), ...value.orders ?? []] : []));
}

// While the editor owns a live draft, its disk acknowledgements do not
// invalidate the routine list or sort the complete history on each input.
export function createWorkoutSelector() {
  let prior: WorkoutBook | undefined;
  return (book: WorkoutBook | null | undefined) => {
    if (!book) { prior = undefined; return book; }
    if (prior === book) return prior;
    const id = storedLive(book)?.id;
    if (prior && id && id === storedLive(prior)?.id && prior.size === book.size) {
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
