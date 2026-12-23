import {
  addFileNote, copyNote, isNoteKey, mergeNotes, NOTE_KEEP_MS, noteKey, type NoteCopy, type NotePage, purgeNote, readNote,
} from '../../../../../packages/shared/notes.ts';
import { type Book, type Change, type Incoming, isolatedPages, pageStore, type ReplicaPage } from '../sync/pages.ts';
import { same } from '../sync/records.ts';

export { isNoteKey, noteKey, readNote };
export type NoteBook = Book<NotePage>;
export const notePrefix = (owner: string) => 'local/notes-v1/' + encodeURIComponent(owner) + '/';
const current = (row?: ReplicaPage<NotePage>) => row?.pending ?? row?.base;
export const notePage = (book: NoteBook, id: string) => current(book.get(noteKey(id)));
export function noteValues(book: NoteBook): NotePage[] {
  const pages: NotePage[] = [];
  for (const row of book.values()) {
    const page = current(row);
    if (page) pages.push(page);
  }
  return pages;
}

// Copies beyond the limit become notes of their own.
function keepSpill(book: Map<string, ReplicaPage<NotePage>>, page: NotePage, spill: NoteCopy[], blocked?: ReadonlySet<string>) {
  for (const copy of spill) {
    const note = copyNote(copy, page.book.value);
    const key = noteKey(note.id);
    if (blocked?.has(key)) throw new Error('Note copy has no room');
    const prior = book.get(key), here = current(prior);
    if (!here) book.set(key, { revision: 0, ...prior, pending: note });
    else {
      // Perhaps from an earlier save of the same writing, or written on since. Only what is not in it is added.
      const added = addFileNote(here, note).page;
      if (added !== here) book.set(key, { ...prior!, pending: added });
    }
  }
}

/**
 * Writes `next`, which was made from `before`. When the note changed meanwhile (another device, or the assistant), the
 * two are merged like any two devices, so neither side's writing is lost.
 */
export function saveNote(book: NoteBook, before: NotePage | undefined, next: NotePage): NoteBook {
  const key = noteKey(next.id);
  const prior = book.get(key), now = current(prior);
  const { page, spill } = now && !same(now, before) ? mergeNotes(before, next, now) : { page: next, spill: [] };
  if (same(page, now)) return book;
  readNote(key, page);
  const result = new Map(book).set(key, { revision: 0, ...prior, imported: undefined, pending: page });
  keepSpill(result, page, spill);
  return result;
}

export function receiveNotes(book: NoteBook, rows: Incoming[], sent: Map<string, Change<NotePage>>, blocked?: Set<string>): NoteBook {
  if (!rows.length) return book;
  const result = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    const prior = result.get(key);
    try {
      if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('Invalid note revision');
      if (prior && revision <= prior.revision) continue;
      const base = readNote(key, payload);
      const local = prior?.pending;
      let value = base;
      if (local && !same(local, base)) {
        // The version just sent may already be the parent of later writing, also after a lost reply and a restart.
        if (same(sent.get(key)?.value, base) || same(prior.unconfirmed, base)) value = local;
        else if (prior.imported?.includes(key)) value = addFileNote(base, local).page;
        else {
          const merged = mergeNotes(prior.base, local, base);
          value = readNote(key, merged.page);
          keepSpill(result, value, merged.spill, blocked);
        }
      }
      result.set(key, same(value, base) ? { revision, base } : { revision, base, pending: value });
    } catch (error) {
      if (!blocked) throw error;
      blocked.add(key);
    }
  }
  return result;
}

export const notePages = {
  // A damaged note is set aside alone, and a broken list of those is made again (as with e-book pages).
  ...isolatedPages(pageStore(notePrefix, isNoteKey, readNote, receiveNotes), true),
  /** Long texts share one request with everything else, which has 20 seconds. */
  weight: (page: NotePage) => page.text.value.length + page.copies.reduce((sum, copy) => sum + (copy.text?.length ?? 0), 0),
  /** Typing goes on for minutes. Send it every five seconds, not at every pause. Leaving the note sends it at once. */
  slow: true as const,
};

/** When this device first saw each deleted note, by the server's clock. */
export type TrashSeen = Record<string, number>;
const deletion = (page: NotePage) => page.id + '/' + page.removed.op + '/' + page.removed.at;
/**
 * `now` is a time the server gave after it had these deletions, so nothing here is ever older than the deletion itself.
 * The time written in the note comes from a phone, whose clock may be far behind.
 */
export function trashSeen(book: NoteBook, seen: TrashSeen, now: number): TrashSeen {
  const next: TrashSeen = {};
  for (const { pending, base } of book.values()) {
    if (pending || !base || base.purged || base.removed.value === null) continue;
    const at = seen[deletion(base)];
    // The server's time has whole seconds.
    next[deletion(base)] = Number.isFinite(at) ? at : now + 1000;
  }
  return next;
}
/**
 * Removes the writing of notes deleted 30 days ago, by the note and by what this device saw. Only where this device holds exactly what the server had, so a note
 * restored or written in elsewhere meanwhile refuses the change by its revision and stays.
 */
export function purgeExpired(book: NoteBook, uuid: () => string, now: number, seen: TrashSeen): NoteBook {
  let result: Map<string, ReplicaPage<NotePage>> | undefined;
  for (const [key, row] of book) {
    if (row.pending || !row.base || !(now - seen[deletion(row.base)] >= NOTE_KEEP_MS)) continue;
    const gone = purgeNote(row.base, uuid(), now);
    if (gone !== row.base) (result ??= new Map(book)).set(key, { ...row, pending: gone });
  }
  return result ?? book;
}

/** Every note as it is now, with the marks of those removed for good. `sanitizeDevice` leaves the marks out of a file. */
export const exportNotes = (book: NoteBook): Record<string, string> =>
  Object.fromEntries(noteValues(book).map(page => [noteKey(page.id), JSON.stringify(page)]));

/** A missing note comes back whole; one that is here keeps its text and gets the file's as a copy. */
export function importNotes(book: NoteBook, rows: readonly (readonly [string, string])[]): { book: NoteBook; left: number } {
  const next = new Map(book);
  let left = 0;
  for (const [key, raw] of rows) {
    const file = readNote(key, JSON.parse(raw)), prior = next.get(key), here = current(prior);
    if (!here) next.set(key, { revision: 0, pending: file, imported: [key] });
    else {
      const added = addFileNote(here, file);
      left += added.left;
      if (added.page !== here) next.set(key, { ...prior!, pending: added.page });
    }
  }
  return { book: rows.some(([key]) => next.get(key) !== book.get(key)) ? next : book, left };
}
