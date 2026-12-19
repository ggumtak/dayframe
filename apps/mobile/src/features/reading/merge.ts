import {
  type ReadingBookPage, type ReadingCell, type ReadingChange, type ReadingPage, type ReadingPlanPage,
  type ReadingShelf, validReadingTimeline,
} from '../../../../../packages/shared/reading.ts';
import { same, type Json } from '../sync/records.ts';

type Cell<T> = ReadingCell<T>;
type Edit<T> = ReadingChange<T>;
type Prefer<T> = (a: T, b: T, before: T | undefined) => number;

// Compare operation identities, not device clocks. Repeated delivery of the
// same conflict must neither duplicate copies nor bring resolved ones back.
function keep<T extends Json>(head: Edit<T>, others: Edit<T>[]): Cell<T> {
  const edits = new Map([[head.op, head]]);
  for (const edit of others) {
    const previous = edits.get(edit.op);
    if (previous && !same(previous, edit)) throw new Error('Reading edit collision');
    edits.set(edit.op, edit);
  }
  const copies: Edit<T>[] = [];
  for (const edit of [...edits.values()].sort((a, b) => a.op.localeCompare(b.op))) {
    if (!same(edit.value, head.value) && !copies.some(c => same(c.value, edit.value))) copies.push(edit);
  }
  return { head, copies };
}

function mergeCell<T extends Json>(old: Cell<T> | undefined, a: Cell<T>, b: Cell<T>, prefer?: Prefer<T>): Cell<T> {
  if (same(a, b) || same(a, old)) return b;
  if (same(b, old)) return a;
  const copies = [...a.copies, ...b.copies].filter(edit =>
    !old?.copies.some(c => c.op === edit.op) ||
    (a.copies.some(c => c.op === edit.op) && b.copies.some(c => c.op === edit.op)));
  if (same(a.head, old?.head)) return keep(b.head, copies);
  if (same(b.head, old?.head)) return keep(a.head, copies);
  const priority = prefer?.(a.head.value, b.head.value, old?.head.value) || a.head.op.localeCompare(b.head.op);
  return keep(priority > 0 ? a.head : b.head, [a.head, b.head, ...copies]);
}

function optional<T extends Json>(old?: Cell<T>, a?: Cell<T>, b?: Cell<T>, prefer?: Prefer<T>) {
  return a && b ? mergeCell(old, a, b, prefer) : a ?? b;
}

const preferNull = (a: unknown, b: unknown) => Number(a === null) - Number(b === null);
const preferRemoval: Prefer<ReadingShelf> = (a, b) => Number(a === 'removed') - Number(b === 'removed');
const preferMark: Prefer<number | null> = (a, b, before) => {
  if (a === null || b === null) return preferNull(a, b);
  // Two advances to the same date describe a single position. A deliberate
  // downward correction outranks an advance, but retain the alternative.
  return Number(a < (before ?? 0)) - Number(b < (before ?? 0)) || a - b;
};

function mergePlan(base: ReadingPlanPage | undefined, local: ReadingPlanPage, remote: ReadingPlanPage): ReadingPlanPage {
  const target = optional(base?.target, local.target, remote.target, preferNull);
  const minimum = optional(base?.minimum, local.minimum, remote.minimum);
  const order = optional(base?.order, local.order, remote.order);
  return { ...remote, ...(target && { target }), ...(minimum && { minimum }), ...(order && { order }) };
}

function retain<T extends Json>(accepted: Cell<T>, candidate: Cell<T>) {
  return keep(accepted.head, [candidate.head, ...candidate.copies]);
}

function mergeBook(base: ReadingBookPage | undefined, local: ReadingBookPage, remote: ReadingBookPage): ReadingBookPage {
  if (local.createdAt !== remote.createdAt || local.addedOn !== remote.addedOn) throw new Error('Reading identity collision');
  const marks = { ...remote.marks };
  for (const [date, cell] of Object.entries(local.marks)) {
    marks[date] = marks[date] ? mergeCell(base?.marks[date], cell, marks[date], preferMark) : cell;
  }
  const merged = {
    ...remote, marks, replanOn: local.replanOn > remote.replanOn ? local.replanOn : remote.replanOn,
    edition: mergeCell(base?.edition, local.edition, remote.edition),
    start: mergeCell(base?.start, local.start, remote.start),
    shelf: mergeCell(base?.shelf, local.shelf, remote.shelf, preferRemoval),
    finishedOn: mergeCell(base?.finishedOn, local.finishedOn, remote.finishedOn, preferNull),
  };
  if (validReadingTimeline(merged)) return merged;

  // A shorter edition, earlier finish or backdated mark can be valid on its
  // own but incompatible with a concurrent bookmark. Retain the accepted
  // timeline plus recoverable alternatives, never truncate or fabricate pages.
  for (const [day, candidate] of Object.entries(marks)) {
    const accepted = remote.marks[day] ?? {
      head: { op: remote.id, on: remote.addedOn, value: null }, copies: [],
    };
    marks[day] = retain(accepted, candidate);
  }
  return {
    ...merged, edition: retain(remote.edition, merged.edition), start: retain(remote.start, merged.start),
    finishedOn: retain(remote.finishedOn, merged.finishedOn),
  };
}

export function mergeReading(base: ReadingPage | undefined, local: ReadingPage, remote: ReadingPage): ReadingPage {
  if (local.kind === 'book' && remote.kind === 'book' && local.id === remote.id && base?.kind !== 'plan') {
    return mergeBook(base, local, remote);
  }
  if (local.kind === 'plan' && remote.kind === 'plan' && local.month === remote.month && base?.kind !== 'book') {
    return mergePlan(base, local, remote);
  }
  throw new Error('Reading page mismatch');
}
