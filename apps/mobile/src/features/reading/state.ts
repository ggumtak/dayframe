import {
  isReadingKey, readingKey, readReading, type ReadingCell, type ReadingPage,
} from '../../../../../packages/shared/reading.ts';
import { type Book, type Change, type Incoming, pageStore, type ReplicaPage } from '../sync/pages.ts';
import { same, type Json } from '../sync/records.ts';

import { mergeReading } from './merge.ts';

export { isReadingKey, readReading, readingKey };
export type ReadingReplica = Book<ReadingPage>;
type Row = ReplicaPage<ReadingPage>;
export const readingPrefix = (owner: string) => 'local/reading-v1/' + encodeURIComponent(owner) + '/';
const current = (row?: Row) => row?.pending ?? row?.base;
export const readingPage = (book: ReadingReplica, key: string) => current(book.get(key));
export function readingValues(book: ReadingReplica): ReadingPage[] {
  const pages: ReadingPage[] = [];
  for (const row of book.values()) {
    const page = current(row);
    if (page) pages.push(page);
  }
  return pages;
}

function fields(page: ReadingPage) {
  const cells = new Map<string, ReadingCell<Json>>();
  if (page.kind === 'plan') {
    if (page.target) cells.set('target', page.target);
    if (page.minimum) cells.set('minimum', page.minimum);
    if (page.order) cells.set('order', page.order);
  } else {
    cells.set('edition', page.edition);
    cells.set('start', page.start);
    cells.set('shelf', page.shelf);
    cells.set('finishedOn', page.finishedOn);
    for (const [day, mark] of Object.entries(page.marks)) cells.set(day, mark);
  }
  return cells;
}

export const readingConflicts = (page: ReadingPage) =>
  [...fields(page)].filter(([, cell]) => cell.copies.length).map(([key]) => key);

export class ReadingChanged extends Error {}

// An editor (including a previewed assistant edit) must still be looking at
// the very same page. Only an explicit choice can consume a conflict.
export function saveReading(book: ReadingReplica, expected: ReadingPage | undefined, next: ReadingPage,
  resolving: readonly string[] = []): ReadingReplica {
  const key = readingKey(next);
  const prior = book.get(key);
  if (!same(expected, current(prior))) throw new ReadingChanged('Reading record changed');
  readReading(key, next);
  if (same(expected, next)) return book;
  if (expected) {
    if (expected.kind === 'book' && (next.kind !== 'book' || next.createdAt !== expected.createdAt
      || next.addedOn !== expected.addedOn)) throw new ReadingChanged('Reading identity changed');
    const after = fields(next);
    for (const [name, old] of fields(expected)) {
      const cell = after.get(name);
      if (!cell || (old.head.op === cell.head.op && !same(old.head, cell.head))
        || (old.copies.length && !same(old, cell) && !resolving.includes(name))) {
        throw new ReadingChanged('Reading edit needs review');
      }
    }
  }
  const pending: ReadingPage = JSON.parse(JSON.stringify(next));
  return new Map(book).set(key, { revision: 0, ...prior, imported: undefined, pending });
}

export function receiveReading(book: ReadingReplica, rows: Incoming[], sent: Map<string, Change<ReadingPage>>,
  blocked?: Set<string>): ReadingReplica {
  if (!rows.length) return book;
  const result = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    const prior = result.get(key);
    try {
      if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('Invalid reading revision');
      if (prior && revision <= prior.revision) continue;
      const base = readReading(key, payload);
      const local = prior?.pending;
      let value = base;
      if (local && !same(local, base)) {
        // The submitted page may already be the parent of a later offline
        // correction, including after a lost reply and process restart.
        if (same(sent.get(key)?.value, base) || same(prior.unconfirmed, base)) value = local;
        else if (!prior.imported?.includes(key)) value = readReading(key, mergeReading(prior.base, local, base));
      }
      result.set(key, same(value, base) ? { revision, base } : { revision, base, pending: value });
    } catch (error) {
      // A union can exceed v1's limits even if both pages fit. Keep the local
      // edit intact and let the exchange protect just this domain from writes.
      if (!blocked) throw error;
      blocked.add(key);
    }
  }
  return result;
}

export const readingPages = pageStore(readingPrefix, isReadingKey, readReading, receiveReading);

export function exportReading(book: ReadingReplica): Record<string, string> {
  return Object.fromEntries(readingValues(book).map(page => [readingKey(page), JSON.stringify(page)]));
}

// Restore whole missing runs/months only. No file (including a tombstone)
// can replace a resident row or a server row that has not downloaded yet.
export function importReading(book: ReadingReplica, key: string, raw: string): ReadingReplica {
  const pending = readReading(key, JSON.parse(raw));
  return book.has(key) ? book : new Map(book).set(key, { revision: 0, pending, imported: [key] });
}
