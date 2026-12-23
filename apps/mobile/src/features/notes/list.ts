import { type NotePage, noteTime } from '../../../../../packages/shared/notes.ts';

import { type NoteBook, noteValues } from './state.ts';

/** Newest writing first. */
export const liveNotes = (book: NoteBook): NotePage[] =>
  noteValues(book).filter(page => page.removed.value === null).sort((a, b) => noteTime(b) - noteTime(a) || (a.id < b.id ? -1 : 1));

/** Deleted notes whose writing is still there, the last deleted first. */
export const removedNotes = (book: NoteBook): NotePage[] =>
  noteValues(book).filter(page => page.removed.value !== null && !page.purged)
    .sort((a, b) => b.removed.value! - a.removed.value! || (a.id < b.id ? -1 : 1));

export const bookNotes = (book: NoteBook, bookId: string): NotePage[] => liveNotes(book).filter(page => page.book.value?.id === bookId);

/** A note with the words around the match when its row would not show them. */
export type NoteHit = { page: NotePage; found?: string };
export const searchWords = (query: string) => query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);

/** Notes that hold every word, in the title, the text or the linked book's title. The order stays. */
export function findNotes(pages: readonly NotePage[], words: readonly string[]): NoteHit[] {
  if (!words.length) return pages.map(page => ({ page }));
  const hits: NoteHit[] = [];
  for (const page of pages) {
    const name = (page.title.value + '\n' + (page.book.value?.title ?? '')).toLowerCase();
    let text: string | undefined, at = -1;
    const all = words.every(word => {
      if (name.includes(word)) return true;
      const i = (text ??= page.text.value.toLowerCase()).indexOf(word);
      if (at < 0) at = i;
      return i >= 0;
    });
    if (!all) continue;
    const start = Math.max(0, at - 16);
    hits.push(at < 40 ? { page } : { page, found: '…' + page.text.value.slice(start, start + 160).replace(/\s+/g, ' ').trim() });
  }
  return hits;
}
