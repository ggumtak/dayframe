import {
  copyNote, isNoteKey, mergeNotes, noteKey, type NoteCopy, type NotePage, readNote,
} from '../../../../../packages/shared/notes.ts';
import { type Book, type Change, type Incoming, pageStore, type ReplicaPage } from '../sync/pages.ts';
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

// Copies beyond the limit become notes of their own. A note that is already there is the same copy, perhaps edited.
function keepSpill(book: Map<string, ReplicaPage<NotePage>>, page: NotePage, spill: NoteCopy[], blocked?: ReadonlySet<string>) {
  for (const copy of spill) {
    const note = copyNote(copy, page.book.value);
    const key = noteKey(note.id);
    if (blocked?.has(key)) throw new Error('Note copy has no room');
    if (!book.has(key)) book.set(key, { revision: 0, pending: note });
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
        else if (!prior.imported?.includes(key)) {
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

const pages = pageStore(notePrefix, isNoteKey, readNote, receiveNotes);
export const notePages = {
  ...pages,
  /** Long texts share one request with everything else, which has 20 seconds. */
  weight: (page: NotePage) => page.text.value.length + page.copies.reduce((sum, copy) => sum + (copy.text?.length ?? 0), 0),
  /** Typing goes on for minutes. Send it every two seconds, not at every pause. */
  slow: true as const,
  // One batch normally. Only when that fails, find the unreadable notes and set just those aside (as with habit steps).
  async loadBook(owner: string, disk: Parameters<typeof pages.loadBook>[1], blocked = new Set<string>(),
    inventory?: readonly string[], damaged = new Set<string>()): Promise<NoteBook> {
    const prefix = notePrefix(owner);
    const keys = (inventory ?? await disk.getAllKeys()).filter(k => k.startsWith(prefix));
    async function read(some: readonly string[]): Promise<NoteBook> {
      try { return await pages.loadBook(owner, disk, blocked, some); }
      catch (error) {
        if (some.length < 2) {
          const key = some[0]?.slice(prefix.length);
          if (!key || !isNoteKey(key)) throw error;
          damaged.add(key);
          blocked.add(key);
          return new Map();
        }
        const mid = Math.floor(some.length / 2);
        const left = await read(some.slice(0, mid));
        return new Map([...left, ...await read(some.slice(mid))]);
      }
    }
    return read(keys);
  },
};
