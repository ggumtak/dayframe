import {
  cleanNoteText, editNote, emptied, newNote, noteBlank, type NoteBookLink, type NoteCopy, type NoteFields, type NotePage, removeNote,
} from '../../../../../packages/shared/notes.ts';

import { type NoteBook, notePage, saveNote } from './state.ts';

export type NoteStore = {
  access: (change?: (book: NoteBook) => NoteBook) => Promise<NoteBook>;
  uuid: () => string;
  now?: () => number;
};
/** What the screen draws besides the text, which it owns while someone types. `epoch` rises when the text was replaced. */
export type WriterView = {
  epoch: number; failed: boolean; stored: boolean; book: NoteBookLink | null; removed: boolean; copies: readonly NoteCopy[];
};

const PAUSE_MS = 300, LONGEST_MS = 2000, RETRY_MS = 10_000, SLOWEST_RETRY_MS = 60_000;
const equal = (a: unknown, b: unknown) => a === b || (typeof a !== 'string' && JSON.stringify(a) === JSON.stringify(b));
const fields = ['title', 'text', 'book'] as const;
const values = (page?: NotePage): NoteFields => ({
  title: page?.title.value ?? '', text: page?.text.value ?? '', book: page?.book.value ?? null,
});

/**
 * One open note. It owns the text from the first letter until that text is on disk, and lives outside React, so leaving
 * the screen, a full disk or an account change cannot take unsaved writing with it.
 */
export class NoteWriter {
  readonly id: string;
  draft: NoteFields;
  view: WriterView;
  /** The version the draft was made from, field by field. */
  private seen?: NotePage;
  private readonly opened: NoteFields;
  private readonly store: NoteStore;
  private op: string;
  private timer?: ReturnType<typeof setTimeout>;
  private since = 0;
  private running?: Promise<boolean>;
  private retry = RETRY_MS;
  /** Screens showing this note. With none, the writer goes away as soon as everything is saved. */
  users = 0;
  enter() { this.users++; }
  leave() { this.users--; }
  onSaved?: () => void;
  private readonly listeners = new Set<() => void>();

  constructor(store: NoteStore, id: string, seen?: NotePage, book: NoteBookLink | null = null) {
    this.store = store;
    this.id = id;
    this.op = store.uuid();
    this.seen = seen;
    this.draft = seen ? values(seen) : { title: '', text: '', book };
    this.opened = this.draft;
    this.view = {
      epoch: 0, failed: false, stored: !!seen, book: this.draft.book, removed: !!seen && seen.removed.value !== null, copies: seen?.copies ?? [],
    };
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  snapshot = () => this.view;
  private show(next: Partial<WriterView>) {
    if ((Object.keys(next) as (keyof WriterView)[]).every(key => key === 'book' ? equal(next.book, this.view.book) : next[key] === this.view[key])) return;
    this.view = { ...this.view, ...next };
    this.listeners.forEach(fn => fn());
  }
  private now = () => (this.store.now ?? Date.now)();

  get unsaved() {
    const seen = values(this.seen);
    if (!this.seen && !this.draft.title.trim() && !this.draft.text.trim()) return false;
    return !this.seen || fields.some(name => !equal(this.draft[name], seen[name]));
  }

  change(next: Partial<NoteFields>) {
    this.draft = { ...this.draft, ...next };
    if (next.title !== undefined) this.draft.title = cleanNoteText(next.title);
    if (next.text !== undefined) this.draft.text = cleanNoteText(next.text);
    this.show({ book: this.draft.book });
    if (!this.unsaved) return;
    // Every pause, and every two seconds of typing without one.
    const now = this.now();
    this.since ||= now;
    this.wait(Math.max(0, Math.min(PAUSE_MS, this.since + LONGEST_MS - now)));
  }
  private wait(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, ms);
  }

  /** Resolves to whether everything typed so far is on disk. */
  flush = (): Promise<boolean> => {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.since = 0;
    this.running ??= this.save().finally(() => { this.running = undefined; });
    return this.running;
  };
  private async save(): Promise<boolean> {
    while (this.unsaved) {
      const { draft, op, seen } = this;
      let written: NotePage | undefined;
      try {
        const book = await this.store.access(book => {
          const now = this.now();
          written = seen ? editNote(seen, op, now, draft, notePage(book, this.id)) : newNote(this.id, op, now, draft);
          return saveNote(book, seen, written);
        });
        this.seen = written;
        this.show({ failed: false, stored: true });
        this.adopt(notePage(book, this.id));
      } catch {
        this.show({ failed: true });
        this.wait(this.retry);
        this.retry = Math.min(this.retry * 2, SLOWEST_RETRY_MS);
        return false;
      }
    }
    this.retry = RETRY_MS;
    this.onSaved?.();
    return true;
  }

  /** Another device, the assistant or a restore wrote this note. What is being typed here stays as it is. */
  receive(page: NotePage | undefined) {
    if (!this.running) this.adopt(page);
  }
  private adopt(page: NotePage | undefined) {
    if (!page || !this.seen) return;
    const next = { ...page }, draft = { ...this.draft };
    let replaced = false, foreign = false;
    for (const name of fields) {
      if (equal(page[name], this.seen[name])) continue;
      if (equal(draft[name], this.seen[name].value)) {
        foreign = true;
        if (!equal(draft[name], page[name].value)) replaced = true;
        Object.assign(draft, { [name]: page[name].value });
      } else {
        // Being changed here too. Remember what it was changed from, so the other writing is kept as a copy.
        Object.assign(next, { [name]: this.seen[name] });
      }
    }
    this.seen = next;
    this.draft = draft;
    // Writing that continues someone else's text is a new piece of writing.
    if (foreign) this.op = this.store.uuid();
    this.show({
      epoch: this.view.epoch + Number(replaced), book: draft.book, removed: page.removed.value !== null, copies: page.copies,
    });
  }

  /** Saves the draft, then changes the note as it is now (delete, restore, settle a copy). */
  async act(change: (page: NotePage, op: string, now: number) => NotePage): Promise<NotePage> {
    if (!await this.flush()) throw new Error('Note not saved');
    const book = await this.store.access(book => {
      const page = notePage(book, this.id);
      return page ? saveNote(book, page, change(page, this.store.uuid(), this.now())) : book;
    });
    const page = notePage(book, this.id);
    if (!page) throw new Error('No such note');
    this.adopt(page);
    return page;
  }

  /**
   * Leaving the screen. A note emptied here counts as deleted, and what it said when it was opened can still be
   * recovered. Resolves to whether nothing is left to save.
   */
  async close(): Promise<boolean> {
    if (!await this.flush()) return false;
    if (!this.seen || this.view.removed || !noteBlank(this.seen)) return true;
    const { title, text } = this.opened;
    await this.act((page, op, now) => !noteBlank(page) ? page
      : title.trim() || text.trim() ? removeNote(editNote(page, op, now, { title, text }), op, now) : emptied(page, op, now)).catch(() => {});
    return true;
  }

  /** Only after the person chose to throw the unsaved text away. */
  discard() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.draft = values(this.seen);
    this.show({ failed: false });
  }
}

const open = new Map<string, NoteWriter>();
const openKey = (owner: string, id: string) => owner + '/' + id;
/** The writer of this note, with its unsaved text if there is any. Pair with `releaseWriter`. */
export function noteWriter(owner: string, store: NoteStore, id: string, page?: NotePage, book?: NoteBookLink | null): NoteWriter {
  const writer = open.get(openKey(owner, id)) ?? new NoteWriter(store, id, page, book);
  open.set(openKey(owner, id), writer);
  return writer;
}
/** Resolves to whether everything is saved. Text that is not stays here and is tried again until it is. */
export async function releaseWriter(owner: string, writer: NoteWriter): Promise<boolean> {
  const key = openKey(owner, writer.id);
  const forget = () => {
    if (writer.users || open.get(key) !== writer) return;
    writer.onSaved = undefined;
    open.delete(key);
  };
  const saved = await writer.close();
  if (saved) forget();
  else writer.onSaved = forget;
  return saved;
}
/** Before the account is backed up or changes. Resolves to whether everything typed is on disk. */
export async function flushWriters(owner: string): Promise<boolean> {
  const mine = [...open].filter(([key]) => key.startsWith(owner + '/'));
  return (await Promise.all(mine.map(([, writer]) => writer.flush()))).every(Boolean);
}
export const unsavedNotes = (owner: string) =>
  [...open].filter(([key, writer]) => key.startsWith(owner + '/') && !writer.users && writer.unsaved).map(([, writer]) => writer);
