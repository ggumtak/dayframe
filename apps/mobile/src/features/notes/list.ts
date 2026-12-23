import { type NotePage, noteTime } from '../../../../../packages/shared/notes.ts';

import { type NoteBook, noteValues } from './state.ts';

/** Newest writing first. */
export const liveNotes = (book: NoteBook): NotePage[] =>
  noteValues(book).filter(page => page.removed.value === null).sort((a, b) => noteTime(b) - noteTime(a) || (a.id < b.id ? -1 : 1));
