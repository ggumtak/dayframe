import {
  editEbook, ebookKey, ebookMark, type EbookNote, type EbookPage, ebookTotal, isEbookKey, mergeEbooks, readEbook, toOriginalPage,
} from '../../../../../packages/shared/ebook.ts';
import { type Book, type Change, type Incoming, isolatedPages, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';
import { ReadingChanged } from './state.ts';

export * from '../../../../../packages/shared/ebook.ts';

export type EbookReplica = Book<EbookPage>;
// Its own directory: an older version rejects every unfamiliar page under `local/reading-v1/`.
export const ebookPrefix = (owner: string) => 'local/ebook-v1/' + encodeURIComponent(owner) + '/';
export function ebookPage(book: EbookReplica, bookId: string) {
  const row = book.get(ebookKey(bookId));
  return row?.pending ?? row?.base;
}

/**
 * The e-reader page a sheet opens with. Only while it still converts to this bookmark: after either total is corrected
 * the old page would stand for another one, ready to save without her typing anything.
 */
export function ebookStart(page: EbookPage | undefined, day: string, bookmark: number, originalTotal: number | null) {
  const typed = ebookMark(page, day, bookmark), total = ebookTotal(page);
  return typed && total === typed.total && toOriginalPage(typed.page, total, originalTotal ?? 0) === bookmark ? typed.page : undefined;
}

/** The bookmark conversion depends on the total the editor showed, even when it did not edit that total. */
export function noteEbooks(book: EbookReplica, notes: EbookNote[], op: string): EbookReplica {
  const next = new Map(book);
  for (const { id, edit } of notes) {
    const key = ebookKey(id);
    const before = ebookPage(next, id);
    if (before && edit.mark && edit.total === undefined && ebookTotal(before) !== edit.mark.total) throw new ReadingChanged();
    next.set(key, { revision: 0, ...next.get(key), imported: undefined, pending: editEbook(before, id, op, edit) });
  }
  return next;
}

function receive(book: EbookReplica, rows: Incoming[], sent: Map<string, Change<EbookPage>>, blocked?: Set<string>): EbookReplica {
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    const prior = next.get(key);
    try {
      if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('Invalid e-book revision');
      if (prior && revision <= prior.revision) continue;
      const base = readEbook(key, payload);
      const local = prior?.pending;
      let value = base;
      if (local && !same(local, base)) {
        // As in the reading book: the row may be our own earlier edit coming back.
        if (same(sent.get(key)?.value, base) || same(prior.unconfirmed, base)) value = local;
        else if (!prior.imported?.length) value = mergeEbooks(prior.base, local, base);
      }
      next.set(key, same(value, base) ? { revision, base } : { revision, base, pending: value });
    } catch (error) {
      if (!blocked) throw error;
      blocked.add(key);
    }
  }
  return next;
}

export const ebookPages = isolatedPages(pageStore(ebookPrefix, isEbookKey, readEbook, receive), true);

export function exportEbooks(book: EbookReplica): Record<string, string> {
  return Object.fromEntries([...book].flatMap(([key, row]) => {
    const page = row.pending ?? row.base;
    return page ? [[key, JSON.stringify(page)]] : [];
  }));
}

/** Like the reading book: whole missing rows only, never over a resident or not yet downloaded one. */
export function importEbook(book: EbookReplica, key: string, raw: string): EbookReplica {
  const pending = readEbook(key, JSON.parse(raw));
  return book.has(key) ? book : new Map(book).set(key, { revision: 0, pending, imported: [key] });
}
