import {
  addFileNote, cleanNoteText, editNote, emptied, newNote, type NoteBookLink, type NoteCell, type NoteCopy, type NoteFields, type NotePage, removeNote,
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

type Words = 'title' | 'text';
const said = (fields: Pick<NoteFields, Words>) => !!(fields.title.trim() || fields.text.trim());
const longer = (a: string, b: string) => b.trim().length > a.trim().length ? b : a;
/** The same writing, whatever order the database returned its keys in. */
const sameCell = (a: NoteCell<unknown>, b: NoteCell<unknown>) => a.op === b.op && a.at === b.at && equal(a.value, b.value);
/** A shorter text cleared from a titled note is not worth a copy. */
const WORTH_KEEPING = 20;
const without = <T extends object>(all: T, name: keyof T): T => { const rest = { ...all }; delete rest[name]; return rest; };
/** How much of `text` one change could have left from `from`: what is the same at both ends. */
function common(text: string, from: string) {
  const most = Math.min(text.length, from.length);
  let head = 0, tail = 0;
  while (head < most && text[head] === from[head]) head++;
  while (tail < most - head && text[text.length - 1 - tail] === from[from.length - 1 - tail]) tail++;
  return head + tail;
}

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
  /** The longest title and text there were while it was open, for a note that is emptied. */
  private best: Pick<NoteFields, Words>;
  /** What other devices wrote meanwhile, the longest of each piece of writing. */
  private readonly heard = new Map<string, NotePage>();
  private focused?: Words;
  /** What a field may still be showing: texts replaced there since the last letter typed in it. */
  private replaced: Partial<Record<Words, NoteCell<string>[]>> = {};
  /** The next save has not seen the text that is stored, so that text is kept as a copy. */
  private doubt: Partial<Record<Words, NoteCell<string>>> = {};
  private missed = false;
  /** Left with everything cleared, and that is not settled on disk yet. */
  leaving = false;
  /** Copies made here of a text that was cleared under a title. Pasted back, the copy goes again. */
  private readonly cleared = new Set<string>();
  /** Whether this writer changed anything on disk. */
  wrote = false;
  private readonly store: NoteStore;
  private op: string;
  private timer?: ReturnType<typeof setTimeout>;
  private since = 0;
  private running?: Promise<boolean>;
  private retry = RETRY_MS;
  /** Screens showing this note. With none, the writer goes away as soon as everything is saved. */
  users = 0;
  enter() { this.users++; this.leaving = false; }
  leave() { this.users--; }
  onSaved?: () => void;
  private readonly listeners = new Set<() => void>();

  constructor(store: NoteStore, id: string, seen?: NotePage, book: NoteBookLink | null = null) {
    this.store = store;
    this.id = id;
    this.op = store.uuid();
    this.seen = seen;
    this.draft = seen ? values(seen) : { title: '', text: '', book };
    this.best = this.draft;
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
    // An emptied note is settled when it is left. Until then its writing stays on disk.
    if (!said(this.draft) && (!this.seen || said(seen))) return false;
    return !this.seen || fields.some(name => !equal(this.draft[name], seen[name]));
  }

  change(next: Partial<NoteFields>) {
    const before = this.draft;
    this.draft = { ...this.draft, ...next };
    if (next.title !== undefined) this.draft.title = cleanNoteText(next.title);
    if (next.text !== undefined) this.draft.text = cleanNoteText(next.text);
    this.best = { title: longer(this.best.title, this.draft.title), text: longer(this.best.text, this.draft.text) };
    for (const name of ['title', 'text'] as const) if (next[name] !== undefined) this.checkBase(name, before[name]);
    this.show({ book: this.draft.book });
    if (!this.unsaved) return;
    // Every pause, and every two seconds of typing without one.
    const now = this.now();
    this.since ||= now;
    this.wait(Math.max(0, Math.min(PAUSE_MS, this.since + LONGEST_MS - now)));
  }
  /**
   * A key can be pressed before the field shows a text that just arrived, and then brings the old text back. When the
   * first change fits a replaced text as well as the one there now, or is one key away from it, both are kept.
   */
  private checkBase(name: Words, shown: string) {
    const typed = this.draft[name], replaced = this.replaced[name];
    if (!replaced || typed === shown) return;
    delete this.replaced[name];
    const old = replaced.find(({ value }) => {
      const kept = common(typed, value);
      return (typed.startsWith(value) && !typed.startsWith(shown)) || kept >= common(typed, shown) || Math.max(typed.length, value.length) - kept <= 2;
    });
    if (!old) return;
    this.doubt = { ...this.doubt, [name]: { op: old.op, at: old.at, value: shown } };
    this.op = this.store.uuid();
  }
  /** The field with the cursor keeps its text. What arrives for it waits until the cursor leaves. */
  focus(name: Words) { this.focused = name; }
  async blur(name: Words): Promise<void> {
    if (this.focused === name) this.focused = undefined;
    if (await this.flush()) await this.refresh();
  }
  private async refresh() {
    try { this.receive(notePage(await this.store.access(), this.id)); } catch { /* The next change of the note. */ }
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
    this.running ??= this.save().finally(() => {
      this.running = undefined;
      if (this.missed) { this.missed = false; void this.refresh(); }
    });
    return this.running;
  };
  private async save(): Promise<boolean> {
    while (this.unsaved || this.leaving) {
      const { draft, op, doubt } = this;
      const seen = this.seen && { ...this.seen, ...doubt };
      let written: NotePage | undefined;
      try {
        if (!this.unsaved) {
          await this.settle();
          this.leaving = false;
          continue;
        }
        const book = await this.store.access(book => {
          const now = this.now();
          written = seen ? this.keepCleared(seen, editNote(seen, op, now, draft, notePage(book, this.id)), now) : newNote(this.id, op, now, draft);
          return saveNote(book, seen, written);
        });
        this.seen = written;
        this.wrote = true;
        if (this.doubt === doubt) this.doubt = {};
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
    this.show({ failed: false });
    this.onSaved?.();
    return true;
  }

  /** Clearing the text of a note that keeps its title looks like any edit, so what was there stays as a copy. */
  private keepCleared(seen: NotePage, next: NotePage, now: number): NotePage {
    let page = next;
    if (!next.text.value.trim()) {
      for (const text of [this.best.text, seen.text.value]) {
        if (text.trim().length < WORTH_KEEPING || page.copies.some(copy => copy.text?.includes(text))) continue;
        const op = this.store.uuid();
        page = addFileNote(page, newNote(page.id, op, now, { text })).page;
        this.cleared.add(op);
      }
    } else if (this.cleared.size) {
      const back = (copy: NoteCopy) => this.cleared.has(copy.op) && copy.text !== null && next.text.value.includes(copy.text);
      if (page.copies.some(back)) page = { ...page, copies: page.copies.filter(copy => !back(copy)) };
    }
    return page;
  }

  /** Another device, the assistant or a restore wrote this note. What is being typed here stays as it is. */
  receive(page: NotePage | undefined) {
    if (this.running) this.missed = true;
    else this.adopt(page);
  }
  /** `asked`: the person chose this change, so it is shown even where the cursor is. */
  private adopt(page: NotePage | undefined, asked = false) {
    if (!page || !this.seen) return;
    const cleared = asked && !said(this.draft);
    if ([page.title, page.text].some((cell, i) => cell.op !== this.op && !sameCell(cell, i ? this.seen!.text : this.seen!.title))) {
      const key = page.title.op + page.text.op, heard = this.heard.get(key);
      if (!heard || page.text.value.length >= heard.text.value.length) this.heard.set(key, page);
    }
    const next = { ...page }, draft = { ...this.draft };
    let replaced = false, foreign = false;
    for (const name of fields) {
      if (!cleared && sameCell(page[name], this.seen[name])) continue;
      const same = equal(draft[name], page[name].value);
      if (same || cleared || (equal(draft[name], this.seen[name].value) && (asked || name !== this.focused))) {
        foreign = true;
        if (!same) {
          replaced = true;
          if (name !== 'book') {
            (this.replaced[name] ??= []).push(this.seen[name]);
            this.best = { ...this.best, [name]: longer(this.best[name], page[name].value) };
          }
        }
        if (name !== 'book' && this.doubt[name]) this.doubt = without(this.doubt, name);
        Object.assign(draft, { [name]: page[name].value });
      } else {
        // Being changed here too, or about to be. Remember what it was changed from, so the other writing is kept as a copy.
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
      const next = page ? saveNote(book, page, change(page, this.store.uuid(), this.now())) : book;
      this.wrote ||= next !== book;
      return next;
    });
    const page = notePage(book, this.id);
    if (!page) throw new Error('No such note');
    this.adopt(page, true);
    return page;
  }

  /**
   * Leaving the screen. A note emptied here goes to the trash with the most that was written in it, with what it said
   * last, and with what other devices wrote meanwhile. Resolves to whether nothing is left to save.
   */
  async close(): Promise<boolean> {
    if (!await this.flush()) return false;
    if (!this.seen || this.view.removed || said(this.draft)) return true;
    this.leaving = true;
    return this.flush();
  }
  private async settle() {
    const { best, seen, heard } = this;
    if (!seen || said(this.draft)) return;
    const change = (page: NotePage, op: string, now: number) => {
      if (page.removed.value !== null) return page;
      const unseen = !sameCell(page.title, seen.title) || !sameCell(page.text, seen.text);
      if (unseen || page.copies.length) {
        // There is writing here that was not emptied. The note stays with it, and with what was emptied as a copy.
        const next = unseen ? page : editNote(page, op, now, { title: '', text: '' });
        let kept = addFileNote(next, newNote(page.id, this.store.uuid(), now, best));
        if (!kept.left && !unseen) kept = addFileNote(kept.page, page);
        if (kept.left) return page;
        for (const other of heard.values()) kept = addFileNote(kept.page, other);
        return kept.page;
      }
      if (!said(best)) return emptied(page, op, now);
      let next = editNote(page, op, now, best);
      for (const other of [page, ...heard.values()]) next = addFileNote(next, other).page;
      return removeNote(next, op, now);
    };
    const book = await this.store.access(book => {
      const page = notePage(book, this.id);
      const next = page ? saveNote(book, page, change(page, this.store.uuid(), this.now())) : book;
      this.wrote ||= next !== book;
      return next;
    });
    this.adopt(notePage(book, this.id), true);
  }

  /** Only after the person chose to throw the unsaved text away. */
  discard() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.draft = values(this.seen);
    this.doubt = {};
    this.leaving = false;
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
/**
 * Before the account is backed up or changes, or without `owner` before the app restarts. Resolves to whether everything
 * typed is on disk.
 */
export async function flushWriters(owner?: string): Promise<boolean> {
  const mine = [...open].filter(([key]) => owner === undefined || key.startsWith(owner + '/'));
  return (await Promise.all(mine.map(([, writer]) => writer.flush()))).every(Boolean);
}
export const unsavedNotes = (owner: string) =>
  [...open].filter(([key, writer]) => key.startsWith(owner + '/') && !writer.users && (writer.unsaved || writer.leaving)).map(([, writer]) => writer);
