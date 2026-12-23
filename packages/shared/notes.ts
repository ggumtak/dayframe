import { object } from './bucket.ts';

// 자유노트: one record per note, so a long note never slows another one down and a note this version cannot read
// protects only itself. Every field carries the edit that wrote it. Two devices are merged against the version both
// had seen, and writing that loses is kept in `copies`, never dropped.
export type NoteStamp = { op: string; at: number };
export type NoteCell<T> = NoteStamp & { value: T };
export type NoteBookLink = { id: string; title: string };
/** Writing from another device that is not the current text. `text: null` means only its title differs. */
export type NoteCopy = NoteStamp & { title: string; text: string | null };
export type NotePage = {
  version: 1;
  id: string;
  createdAt: number;
  title: NoteCell<string>;
  text: NoteCell<string>;
  /** The book's id with its title at that time. The book record itself knows nothing of notes. */
  book: NoteCell<NoteBookLink | null>;
  /** When it was deleted, or null. */
  removed: NoteCell<number | null>;
  copies: NoteCopy[];
  /** Deleted more than 30 days ago. The writing is gone; only this mark stays, so no old copy brings the note back. */
  purged?: true;
};
export type NoteFields = { title: string; text: string; book: NoteBookLink | null };

export const NOTE_LIMITS = { title: 200, text: 50_000, copies: 8, bookTitle: 200 } as const;
export const NOTE_KEEP_MS = 30 * 86_400_000;
const prefix = 'dayframe-note-v1-';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isNoteId = (v: unknown): v is string => typeof v === 'string' && uuid.test(v);
export const noteKey = (id: string) => prefix + id;
export const isNoteKey = (key: string) => key.startsWith(prefix) && isNoteId(key.slice(prefix.length));

// The database refuses these in JSON. One such letter would stop every record in the same exchange.
const unstorable = /[\0\uD800-\uDFFF]/gu;
export const cleanNoteText = (text: string) => text.replace(unstorable, '');

const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every(k => keys.includes(k));
const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 8.64e15;
const writing = (v: unknown, limit: number): v is string => typeof v === 'string' && v.length <= limit && v.search(unstorable) < 0;
const stamp = (v: Record<string, unknown>) => isNoteId(v.op) && time(v.at);
const cell = (v: unknown, valid: (value: unknown) => boolean) =>
  object(v) && only(v, ['op', 'at', 'value']) && stamp(v) && valid(v.value);

export function readNote(key: string, raw: unknown): NotePage {
  const valid = object(raw) && raw.version === 1 && isNoteId(raw.id) && noteKey(raw.id) === key
    && only(raw, ['version', 'id', 'createdAt', 'title', 'text', 'book', 'removed', 'copies', 'purged']) && time(raw.createdAt)
    && cell(raw.title, v => writing(v, NOTE_LIMITS.title)) && cell(raw.text, v => writing(v, NOTE_LIMITS.text))
    && cell(raw.book, v => v === null || (object(v) && only(v, ['id', 'title']) && isNoteId(v.id) && writing(v.title, NOTE_LIMITS.bookTitle)))
    && cell(raw.removed, v => v === null || time(v))
    && Array.isArray(raw.copies) && raw.copies.length <= NOTE_LIMITS.copies && raw.copies.every(copy => object(copy)
      && only(copy, ['op', 'at', 'title', 'text']) && stamp(copy) && writing(copy.title, NOTE_LIMITS.title)
      && (copy.text === null || writing(copy.text, NOTE_LIMITS.text)))
    && (raw.purged === undefined || raw.purged === true);
  if (!valid) throw new Error('Unreadable note');
  return raw as unknown as NotePage;
}

export function newNote(id: string, op: string, at: number, fields: Partial<NoteFields> = {}): NotePage {
  const { title = '', text = '', book = null } = fields;
  return {
    version: 1, id, createdAt: at, title: { op, at, value: title }, text: { op, at, value: text }, book: { op, at, value: book },
    removed: { op, at, value: null }, copies: [],
  };
}

/** When the writing last changed. */
export const noteTime = (page: NotePage) => Math.max(page.title.at, page.text.at, page.book.at);
const newest = (page: NotePage) => Math.max(noteTime(page), page.removed.at);
const sameBook = (a: NoteBookLink | null, b: NoteBookLink | null) => a === b || (!!a && !!b && a.id === b.id && a.title === b.title);

/** `after` keeps an edit later than a version it replaces, whatever the two clocks say. */
export function editNote(page: NotePage, op: string, now: number, fields: Partial<NoteFields>, after = page): NotePage {
  const at = Math.max(now, newest(page) + 1, newest(after) + 1);
  const { title = page.title.value, text = page.text.value, book = page.book.value } = fields;
  const next = { ...page };
  if (title !== page.title.value) next.title = { op, at, value: title };
  if (text !== page.text.value) next.text = { op, at, value: text };
  if (!sameBook(book, page.book.value)) next.book = { op, at, value: book };
  if (next.title === page.title && next.text === page.text && next.book === page.book) return page;
  // Writing in a deleted note brings it back.
  if (page.removed.value !== null) next.removed = { op, at, value: null };
  delete next.purged;
  return next;
}

export function removeNote(page: NotePage, op: string, now: number): NotePage {
  if (page.removed.value !== null) return page;
  // Not a clock that is behind: the 30 days start no earlier than the note's own writing.
  const at = Math.max(now, newest(page) + 1);
  return { ...page, removed: { op, at, value: at } };
}
export function restoreNote(page: NotePage, op: string, now: number): NotePage {
  if (page.removed.value === null || page.purged) return page;
  return { ...page, removed: { op, at: Math.max(now, newest(page) + 1), value: null } };
}

/** Whole days until the writing of a deleted note is really removed, never less than one while it is still there. */
export const noteDaysLeft = (removedAt: number, now: number) =>
  Math.min(30, Math.max(1, Math.ceil((removedAt + NOTE_KEEP_MS - now) / 86_400_000)));
export function purgeNote(page: NotePage, op: string, now: number): NotePage {
  if (page.purged || page.removed.value === null || now - page.removed.value < NOTE_KEEP_MS) return page;
  return emptied(page, op, now);
}
/** Drops the writing at once. Only for a note that has none. */
export function emptied(page: NotePage, op: string, now: number): NotePage {
  const at = Math.max(now, newest(page) + 1);
  return { ...newNote(page.id, op, at), createdAt: page.createdAt, removed: { op, at, value: page.removed.value ?? now }, purged: true };
}

export const sameCopy = (a: NoteCopy, b: NoteCopy) => a.op === b.op && a.at === b.at && (a.text === null) === (b.text === null);
export const dropCopy = (page: NotePage, copy: NoteCopy): NotePage =>
  ({ ...page, copies: page.copies.filter(c => !sameCopy(c, copy)) });

/** Makes a copy the current writing. What was current becomes a copy, so choosing can always be taken back. */
export function pickCopy(page: NotePage, copy: NoteCopy, op: string, now: number): NotePage {
  const next = editNote(dropCopy(page, copy), op, now, { title: copy.title || page.title.value, ...(copy.text !== null && { text: copy.text }) });
  const { title, text, copies } = next;
  const old: NoteCopy = { op: page.text.op, at: page.text.at, title: page.title.value, text: copy.text === null ? null : page.text.value };
  return { ...next, copies: tidy(title, text, [...copies, old]) };
}

export const NOTE_DIVIDER = '\n\n———\n\n';
/** Both texts under each other, or null when that is too long. Nothing is ever cut. */
export function joinCopy(page: NotePage, copy: NoteCopy, op: string, now: number): NotePage | null {
  const added = [copy.title !== page.title.value ? copy.title : '', copy.text ?? ''].filter(s => s.trim()).join('\n');
  const text = page.text.value.trim() && added ? page.text.value + NOTE_DIVIDER + added : page.text.value + added;
  return text.length > NOTE_LIMITS.text ? null : editNote(dropCopy(page, copy), op, now, { text });
}

const same = <T>(a: NoteCell<T> | undefined, b: NoteCell<T> | undefined, equal: (x: T, y: T) => boolean = Object.is) =>
  a === b || (!!a && !!b && a.op === b.op && a.at === b.at && equal(a.value, b.value));
const later = (a: NoteStamp, b: NoteStamp) => a.at - b.at || (a.op > b.op ? 1 : a.op < b.op ? -1 : 0);

// Leaves out only what can still be read elsewhere in the note: an earlier save of a writing session whose later save
// is here, or text that is part of the current text or of another copy.
function tidy(title: NoteCell<string>, text: NoteCell<string>, all: NoteCopy[]): NoteCopy[] {
  const unique = all.filter((copy, i) => all.findIndex(c => sameCopy(c, copy)) === i);
  const superseded = unique.sort((a, b) => later(b, a) || Number(a.text === null) - Number(b.text === null)).map(copy => {
    const covered = (text.op === copy.op && text.at >= copy.at)
      || unique.some(c => c.text !== null && c.op === copy.op && c.at > copy.at);
    return covered ? { ...copy, text: null } : copy;
  });
  const within = (value: string, other: string | null, first: boolean) =>
    other !== null && other.includes(value) && (other.length > value.length || first);
  const texts = superseded.map((copy, i) => {
    const value = copy.text;
    const covered = value !== null && (!value.trim() || text.value.includes(value)
      || superseded.some((c, j) => i !== j && within(value, c.text, j < i)));
    return covered ? { ...copy, text: null } : copy;
  });
  return texts.filter((copy, i) => copy.text !== null || !(!copy.title.trim() || title.value.includes(copy.title)
    || (title.op === copy.op && title.at >= copy.at)
    || texts.some((c, j) => i !== j && (c.text !== null || j < i) && c.title === copy.title)));
}

function changed(page: NotePage, base: NotePage | undefined) {
  return !base || !same(page.title, base.title) || !same(page.text, base.text) || !same(page.book, base.book, sameBook);
}

/**
 * `base` is the last version both sides had seen. `spill` holds copies beyond the limit, for the caller to keep as notes
 * of their own (`copyNote`), so a note is never too full to be written in or synced.
 */
export function mergeNotes(base: NotePage | undefined, local: NotePage, remote: NotePage): { page: NotePage; spill: NoteCopy[] } {
  if (local.id !== remote.id) throw new Error('Note mismatch');
  if (local.purged || remote.purged) {
    if (local.purged && remote.purged) return { page: remote, spill: [] };
    const [gone, kept] = local.purged ? [local, remote] : [remote, local];
    // The cleanup never saw what this device did to the note meanwhile, so the note stays, whole.
    const moved = changed(kept, base) || !same(kept.removed, base?.removed) || kept.copies.some(c => !base?.copies.some(b => sameCopy(b, c)));
    return { page: moved ? kept : gone, spill: [] };
  }
  const clash = (name: 'title' | 'text') => local[name].op !== remote[name].op
    && !same(local[name], base?.[name]) && !same(remote[name], base?.[name]);
  const clashes = (['title', 'text'] as const).filter(clash);
  const last = (page: NotePage) => clashes.map(name => page[name]).reduce((a, b) => later(a, b) > 0 ? a : b);
  const localWins = !clashes.length || later(last(local), last(remote)) > 0;
  const pick = <T>(b: NoteCell<T> | undefined, l: NoteCell<T>, r: NoteCell<T>, equal?: (x: T, y: T) => boolean) =>
    same(l, b, equal) ? r : same(r, b, equal) ? l : later(l, r) >= 0 ? l : r;
  const word = (name: 'title' | 'text') => clashes.includes(name) ? (localWins ? local : remote)[name]
    : pick(base?.[name], local[name], remote[name]);
  const title = word('title'), text = word('text');

  let removed = pick(base?.removed, local.removed, remote.removed);
  if (removed.value !== null) {
    const removes = (page: NotePage) => page.removed.value !== null && !same(page.removed, base?.removed);
    // Whoever deleted it had not seen what the other device wrote.
    const unseen = (page: NotePage, other: NotePage) => changed(page, base) && changed(page, other);
    if ((removes(remote) && !removes(local) && unseen(local, remote)) || (removes(local) && !removes(remote) && unseen(remote, local))) {
      removed = { ...removed, at: removed.at + 1, value: null };
    }
  }

  const has = (page: NotePage | undefined, copy: NoteCopy) => !!page?.copies.some(c => sameCopy(c, copy));
  // A copy both had seen and one no longer has was settled there.
  const copies = [...local.copies, ...remote.copies].filter(c => !has(base, c) || (has(local, c) && has(remote, c)));
  if (clashes.length) {
    const loser = localWins ? remote : local;
    const other = clashes.includes('title') ? loser.title.value : title.value;
    if (clashes.includes('text')) copies.push({ op: loser.text.op, at: loser.text.at, title: other, text: loser.text.value });
    // On its own as well: the text may already be here as a copy from before the title was changed.
    if (clashes.includes('title')) copies.push({ op: loser.title.op, at: loser.title.at, title: other, text: null });
  }
  const kept = tidy(title, text, copies);
  const spill = kept.length > NOTE_LIMITS.copies ? kept.filter(c => c.op !== local.id).slice(NOTE_LIMITS.copies - kept.length) : [];
  const page: NotePage = {
    version: 1, id: local.id, createdAt: Math.min(local.createdAt, remote.createdAt), title, text,
    book: pick(base?.book, local.book, remote.book, sameBook), removed, copies: kept.filter(c => !spill.includes(c)),
  };
  return { page, spill };
}

/** The same copy always becomes the same note, on whichever device it happens. */
export const copyNote = (copy: NoteCopy, book: NoteBookLink | null): NotePage =>
  newNote(copy.op, copy.op, copy.at, { title: copy.title, text: copy.text ?? '', book });

export const noteBlank = (page: Pick<NotePage, 'title' | 'text' | 'copies'>) =>
  !page.title.value.trim() && !page.text.value.trim() && !page.copies.length;

/** A book as a note remembers it. Null when it is not a real one, so a bad link never makes a note unsavable. */
export const noteBook = (id: unknown, title: string): NoteBookLink | null =>
  isNoteId(id) ? { id, title: cleanNoteText(title.slice(0, NOTE_LIMITS.bookTitle)) } : null;

/**
 * A note from a backup file beside the one that is here. The file only adds: its writing joins the copies unless it can
 * be read here already, and a note deleted here stays deleted. What finds no room stays in the file only. A note whose
 * writing was removed for good gets it back in the trash, as if deleted now, never in the list by itself.
 */
export function addFileNote(page: NotePage, file: NotePage, now = Date.now()): { page: NotePage; left: number } {
  if (page.id !== file.id) throw new Error('Note mismatch');
  if (file.purged || noteBlank(file)) return { page, left: 0 };
  if (page.purged) {
    const at = Math.max(now, newest(page) + 1);
    // With its own times, so a later save in another file is not taken for an earlier one.
    return { left: 0, page: { version: 1, id: page.id, createdAt: file.createdAt, title: file.title, text: file.text,
      book: file.book, removed: { op: file.text.op, at, value: at }, copies: file.copies } };
  }
  const had = (copy: NoteCopy) => page.copies.some(c => c.op === copy.op && c.at === copy.at);
  const own: NoteCopy[] = [
    { op: file.text.op, at: file.text.at, title: file.title.value, text: file.text.value },
    { op: file.title.op, at: file.title.at, title: file.title.value, text: null },
  ];
  const added = tidy(page.title, page.text, [...page.copies, ...own, ...file.copies]).filter(copy => !had(copy));
  const room = added.slice(0, NOTE_LIMITS.copies - page.copies.length);
  return { page: room.length ? { ...page, copies: [...page.copies, ...room] } : page, left: added.length - room.length };
}

/** The first words of the note, for a list row or an untitled note's name. */
export function noteLines(page: NotePage): { heading: string; rest: string } {
  const body = page.text.value.slice(0, 600).trim();
  const title = page.title.value.trim();
  if (title) return { heading: title.replace(/\s+/g, ' '), rest: body.replace(/\s+/g, ' ').slice(0, 160) };
  const end = body.search(/\n/);
  const heading = (end < 0 ? body : body.slice(0, end)).trim().slice(0, 120);
  return { heading, rest: body.slice(heading.length).replace(/\s+/g, ' ').trim().slice(0, 160) };
}
