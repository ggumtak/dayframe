import { type ReadingBookPage, type ReadingDay, type ReadingPage, type ReadingPlanPage, type ReadingStamp, READING_LIMITS } from '../../../../../packages/shared/reading.ts';
import { editReadingBook, readingBook } from '../../../../../packages/shared/readingEdits.ts';
import { readingMonth, type ReadingSummary } from '../../../../../packages/shared/readingMonth.ts';
import { mostRecentReading } from '../../../../../packages/shared/readingPlan.ts';
import { same } from '../sync/records.ts';

import { readingConflicts, readingKey, readingPage, readingValues, type ReadingReplica, ReadingChanged, saveReading } from './state.ts';

export * from '../../../../../packages/shared/reading.ts';
export * from '../../../../../packages/shared/readingEdits.ts';
export * from '../../../../../packages/shared/readingPlan.ts';
export * from '../../../../../packages/shared/readingMonth.ts';

export type ReadingView = {
  day: string;
  pages: ReadingPage[];
  plans: ReadingPlanPage[];
  books: Map<string, ReadingBookPage>;
  summary: ReadingSummary | null;
  recent?: ReadingBookPage;
  active: ReadingBookPage[];
  paused: ReadingBookPage[];
  finished: ReadingBookPage[];
  conflicts: { page: ReadingPage; field: string }[];
};
const views = new WeakMap<ReadingReplica, ReadingView>();

export function readingView(replica: ReadingReplica, day: ReadingDay): ReadingView {
  const cached = views.get(replica);
  if (cached?.day === day) return cached;
  const pages = readingValues(replica);
  const summary = readingMonth(pages, day);
  const plans: ReadingPlanPage[] = [];
  const books = new Map<string, ReadingBookPage>();
  const active: ReadingBookPage[] = [], paused: ReadingBookPage[] = [], finished: ReadingBookPage[] = [];
  const conflicts: ReadingView['conflicts'] = [];
  for (const page of pages) {
    for (const field of readingConflicts(page)) conflicts.push({ page, field });
    if (page.kind === 'plan') { plans.push(page); continue; }
    books.set(page.id, page);
    const shelf = page.shelf.head.value;
    if (shelf === 'removed') continue;
    if (page.finishedOn.head.value) finished.push(page);
    else if (shelf === 'paused') paused.push(page);
    else active.push(page);
  }
  const month = day.slice(0, 7) + '-01';
  plans.sort((a, b) => b.month.localeCompare(a.month));
  const order = plans.find(p => p.month <= month && p.order)?.order?.head.value ?? [];
  const priority = new Map([...new Set([...(summary?.queue ?? []), ...order])].map((value, index) => [value, index]));
  active.sort((a, b) => (priority.get(a.id) ?? priority.size) - (priority.get(b.id) ?? priority.size)
    || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  finished.sort((a, b) => b.finishedOn.head.value!.localeCompare(a.finishedOn.head.value!));
  const recent = summary ? mostRecentReading(summary, books) : undefined;
  const view = { day, pages, plans, books, summary, recent, active, paused, finished, conflicts };
  views.set(replica, view);
  return view;
}

// Time in the high 48 bits of a UUIDv7 orders same-day updates across books.
// The random suffix comes from the app's existing secure UUID generator.
export function readingStamp(day: string, random: string, now: number): ReadingStamp {
  const time = now.toString(16).padStart(12, '0');
  return { on: day, op: time.slice(0, 8) + '-' + time.slice(8) + '-7' + random.slice(15) };
}

export type ReadingWrite = { before?: ReadingPage; after: ReadingPage; resolving?: string[] };
export function changesForPlans(view: ReadingView, next: ReadingPlanPage[]): ReadingWrite[] {
  return next.map(after => ({ before: view.plans.find(p => p.month === after.month), after }));
}

// Validate the entire preview inside the serialized disk queue. An ACK alone
// may change the replica wrapper, so compare the actual current records.
export function saveChanges(replica: ReadingReplica, changes: ReadingWrite[], guard?: ReadingPage[]) {
  if (guard && (guard.length !== replica.size || guard.some(page => {
    const current = readingPage(replica, readingKey(page));
    return !same(current, page);
  }))) throw new ReadingChanged();
  return changes.reduce((next, { before, after, resolving }) => saveReading(next, before, after, resolving), replica);
}

/**
 * Moves today's bookmark of a book being read, counted from the page that is saved now. It stays between the days around
 * it, as the editor of a record does. The same page writes nothing, and back on the page the day began with, nothing was
 * read today: no record of 0 pages is left behind.
 */
export function moveBookmark(replica: ReadingReplica, id: string, day: string, stamp: ReadingStamp, to: (at: number) => number) {
  const book = readingPage(replica, readingKey({ kind: 'book', id }));
  if (book?.kind !== 'book' || book.finishedOn.head.value || book.shelf.head.value !== 'active') throw new ReadingChanged();
  const { atDate, lower, upper } = bookProgress(book, day);
  const through = Math.max(lower, Math.min(upper ?? READING_LIMITS.pages, to(atDate)));
  return through === atDate ? replica : saveReading(replica, book, editReadingBook(book, stamp, { mark: { day, through: through > lower ? through : null } }));
}

export function finishEvent(before: ReadingReplica, after: ReadingReplica, day: string, writes: ReadingWrite[]) {
  const finish = writes.find(w => !w.resolving && w.after.kind === 'book' && w.after.finishedOn.head.value
    && w.before?.kind === 'book' && !w.before.finishedOn.head.value && w.after.shelf.head.value !== 'removed');
  if (!finish || finish.after.kind !== 'book') return undefined;
  const key = readingKey(finish.after);
  const prior = readingPage(before, key), saved = readingPage(after, key);
  if (prior?.kind !== 'book' || prior.finishedOn.head.value || saved?.kind !== 'book'
    || saved.finishedOn.head.op !== finish.after.finishedOn.head.op) return undefined;
  const goal = readingView(after, day).summary;
  const reached = goal?.status === 'complete' && readingView(before, day).summary?.status !== 'complete';
  return { title: finish.after.edition.head.value.title, reached, count: goal?.goal.targetBooks ?? 0 };
}

export function bookProgress(book: ReadingBookPage, day: string) {
  const { currentPage, totalPages } = readingBook(book);
  const dates = Object.keys(book.marks).filter(d => book.marks[d].head.value !== null).sort();
  const previous = dates.filter(d => d < day).at(-1);
  const next = dates.find(d => d > day);
  const lower = previous ? book.marks[previous].head.value! : book.start.head.value.initialPage;
  const upper = next ? book.marks[next].head.value! : totalPages;
  return { currentPage, totalPages, lower, upper, atDate: book.marks[day]?.head.value ?? lower, next };
}
