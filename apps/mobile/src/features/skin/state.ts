import {
  checksKey, type Checks, emptyChecks, type File, isSkinKey, parseRoutine, readChecks, readFile, replace,
  type Routine, skinKey,
} from '../../../../../packages/shared/skincare.ts';
import { type Book, type Change, type Incoming, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';

export * from '../../../../../packages/shared/skincare.ts';

type Page = File | Checks;
export type SkinBook = Book<Page>;
export const skinPrefix = (owner: string) => 'local/skin-v1/' + encodeURIComponent(owner) + '/';
export function readSkin(key: string, value: unknown): Page {
  if (!isSkinKey(key)) throw new Error('Invalid record key');
  return key === skinKey ? readFile(value) : readChecks(value);
}
function current(book: SkinBook, key: string) {
  const row = book.get(key);
  return row?.pending ?? row?.base;
}
export const fileOf = (book: SkinBook) => current(book, skinKey) as File | undefined;
export const checksOf = (book: SkinBook, date: string) => (current(book, checksKey(date)) as Checks | undefined) ?? emptyChecks;

function put(book: SkinBook, key: string, value: Page): SkinBook {
  if (same(current(book, key), value)) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: value });
}

function preserve(winner: File, versions: (Routine | undefined)[]): File {
  const copies = [...winner.copies];
  for (const v of versions) {
    if (v && !same(v, winner.document) && !copies.some(c => same(c, v))) copies.push(v);
  }
  return { ...winner, copies };
}

// The editor may have been open across a sync. Save its entire draft as a recoverable
// alternative in that case, without replacing the incoming document.
export function save(book: SkinBook, expected: Routine | undefined, draft: Routine) {
  const file = fileOf(book);
  const doc = parseRoutine(draft);
  if (same(file?.document, doc)) return book;
  const next = file && !same(file.document, expected) ? preserve(file, [doc]) : replace(file, doc);
  return put(book, skinKey, next);
}

/** Puts a whole stored file back, its older copies too. The caller has checked that nothing newer is there. */
export const restoreSkin = (book: SkinBook, file: File) => put(book, skinKey, file);

export function toggle(book: SkinBook, date: string, step?: string) {
  const day = checksOf(book, date);
  if (!step) return put(book, checksKey(date), { ...day, exercise: !day.exercise });
  const checked = day.checked.includes(step) ? day.checked.filter(k => k !== step) : day.checked.concat(step);
  return put(book, checksKey(date), readChecks({ ...day, checked }));
}

/**
 * The one check box over a whole 아침 or 저녁 list. With a step open it ticks the open ones and remembers which it
 * ticked; with all of them ticked it takes those back, so a step ticked by hand before stays ticked. With nothing
 * remembered (another day, another phone) it clears the list shown.
 */
export function toggleAll(book: SkinBook, date: string, steps: string[], ticked: readonly string[] = []): { book: SkinBook; ticked: string[] } {
  const day = checksOf(book, date);
  const open = [...new Set(steps)].filter(id => !day.checked.includes(id));
  const own = ticked.filter(id => steps.includes(id) && !open.includes(id));
  const back = own.length ? own : steps;
  const checked = open.length ? day.checked.concat(open) : day.checked.filter(id => !back.includes(id));
  return { book: put(book, checksKey(date), readChecks({ ...day, checked })), ticked: open.length ? own.concat(open) : [] };
}

/** The steps of one day that box ticked. Only the latest day is kept. */
export interface Ticked { owner: string; date: string; steps: string[] }

export function parseTicked(value: unknown): Ticked | null {
  const { owner, date, steps } = (value ?? {}) as Partial<Ticked>;
  return typeof owner === 'string' && typeof date === 'string' && Array.isArray(steps) && steps.every(s => typeof s === 'string')
    ? { owner, date, steps } : null;
}

const tickedOn = (saved: Ticked | null, owner: string, date: string) =>
  (saved?.owner === owner && saved.date === date ? saved.steps : []);

/**
 * Saves a change of the day's checks together with what the box ticked. When the save fails the box keeps every step it
 * may still have ticked, so that trying again never takes back one ticked by hand; a step still open is ignored there.
 */
export async function saveTicked(
  store: { get: () => Ticked | null; set: (next: Ticked) => void }, owner: string, date: string,
  save: (edit: (book: SkinBook) => SkinBook) => Promise<unknown>,
  edit: (book: SkinBook, ticked: string[]) => { book: SkinBook; ticked: string[] },
): Promise<void> {
  let before: string[] = [];
  try {
    await save(book => {
      before = tickedOn(store.get(), owner, date);
      const next = edit(book, before);
      if (!same(next.ticked, before)) store.set({ owner, date, steps: next.ticked });
      return next.book;
    });
  } catch (error) {
    const now = tickedOn(store.get(), owner, date);
    const steps = [...new Set([...before, ...now])];
    if (steps.length > now.length) store.set({ owner, date, steps });
    throw error;
  }
}

function merge(local: Page, remote: Page, base?: Page): Page {
  if ('document' in local && 'document' in remote) {
    // A copy-only change should not defeat a real edit. Keep concurrent edits
    // independently of the one previous version retained for ordinary saves.
    const advance = base && 'document' in base && same(base.document, remote.document) && !same(base.document, local.document);
    return advance ? preserve(local, remote.copies) : preserve(remote, [local.document, ...local.copies]);
  }
  if ('checked' in local && 'checked' in remote) {
    const before = base && 'checked' in base ? base : emptyChecks;
    const checked = new Set(remote.checked);
    for (const id of before.checked) if (!local.checked.includes(id)) checked.delete(id);
    for (const id of local.checked) if (!before.checked.includes(id)) checked.add(id);
    return { version: 1, checked: [...checked], exercise: local.exercise === before.exercise ? remote.exercise : local.exercise };
  }
  throw new Error('Record mismatch');
}

function receive(book: SkinBook, rows: Incoming[], sent: Map<string, Change<Page>>): SkinBook {
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    const prior = next.get(key);
    if (!Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new Error('Invalid revision');
    const base = readSkin(key, payload);
    const local = prior?.pending;
    const accepted = same(sent.get(key)?.value, base) || same(prior?.unconfirmed, base);
    const value = local && !accepted ? merge(local, base, prior?.base) : local;
    next.set(key, { revision, base, pending: same(value, base) ? undefined : value });
  }
  return next;
}
export const skinPages = pageStore(skinPrefix, isSkinKey, readSkin, receive);

export function exportSkin(book: SkinBook): Record<string, string> {
  return Object.fromEntries([...book.keys()].map(key => [key, JSON.stringify(current(book, key))]));
}

export function importSkin(book: SkinBook, key: string, raw: string): SkinBook {
  const value = readSkin(key, JSON.parse(raw));
  const here = current(book, key);
  if (!here) return put(book, key, value);
  if ('document' in here && 'document' in value) {
    const versions = [value.document, value.previous, ...value.copies].filter(v => !same(v, here.previous));
    return put(book, key, preserve(here, versions));
  }
  // A day already present can include deliberate unchecks.
  return book;
}
