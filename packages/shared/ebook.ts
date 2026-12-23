import { object } from './bucket.ts';
import { READING_LIMITS } from './reading.ts';
import { parseRecordDate } from './recordDate.ts';

// What the owner typed on an e-reader, beside the strict v1 reading record (which refuses unknown
// fields, so an older device would block its whole reading log). This only annotates: the bookmark
// in the reading record is always the original page, and stays right when this row is missing.
export type EbookFormat = 'paper' | 'ebook';
/** The typed page, the e-book total at that moment and the original page it became. */
export type EbookMark = { op: string; page: number; total: number; through: number };
export type EbookPage = {
  version: 1;
  /** The reading book's id. */
  id: string;
  total: { op: string; value: number | null };
  /** Last used way to log. Absent until she logs once. */
  format?: { op: string; value: EbookFormat };
  marks: Record<string, EbookMark>;
};
export type EbookEdit = { total?: number | null; format?: EbookFormat; mark?: Omit<EbookMark, 'op'> & { day: string } };
export type EbookNote = { id: string; edit: EbookEdit };

/** Only the newest typed pages are kept. Older days keep their bookmark, just not the e-book page. */
export const EBOOK_MARKS = 400;
// The exchange accepts `dayframe-[a-z0-9-]+` only, so the id is part of the name, not a path.
const prefix = 'dayframe-ebook-v1-';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id = (v: unknown): v is string => typeof v === 'string' && uuid.test(v);
export const ebookKey = (bookId: string) => prefix + bookId;
export const isEbookKey = (key: string) => key.startsWith(prefix) && id(key.slice(prefix.length));

const within = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
export const validEbookTotal = (n: unknown): n is number => within(n, 1, READING_LIMITS.pages);

/** Always from the absolute typed page. The last e-book page is exactly the last original page. */
export function toOriginalPage(page: number, ebookTotal: number, originalTotal: number): number | null {
  if (!validEbookTotal(ebookTotal) || !validEbookTotal(originalTotal) || !within(page, 0, ebookTotal)) return null;
  const product = page * originalTotal;
  return (product - product % ebookTotal) / ebookTotal;
}

/** The e-book pages that convert into `from`..`to` original pages, or null if none does. */
export function ebookBounds(from: number, to: number, ebookTotal: number, originalTotal: number) {
  const min = Math.ceil(from * ebookTotal / originalTotal);
  const max = Math.min(ebookTotal, Math.ceil((to + 1) * ebookTotal / originalTotal) - 1);
  return min <= max ? { min, max } : null;
}

export function readEbook(key: string, raw: unknown): EbookPage {
  const ok = object(raw) && raw.version === 1 && only(raw, ['version', 'id', 'total', 'format', 'marks'])
    && id(raw.id) && key === ebookKey(raw.id)
    && object(raw.total) && only(raw.total, ['op', 'value']) && id(raw.total.op)
    && (raw.total.value === null || validEbookTotal(raw.total.value))
    && (raw.format === undefined || (object(raw.format) && only(raw.format, ['op', 'value']) && id(raw.format.op)
      && (raw.format.value === 'paper' || raw.format.value === 'ebook')))
    && object(raw.marks) && Object.keys(raw.marks).length <= EBOOK_MARKS
    && Object.entries(raw.marks).every(([day, mark]) => !!parseRecordDate(day) && object(mark)
      && only(mark, ['op', 'page', 'total', 'through']) && id(mark.op) && validEbookTotal(mark.total)
      && within(mark.page, 0, mark.total) && within(mark.through, 0, READING_LIMITS.pages));
  if (!ok) throw new Error('Invalid or newer e-book record');
  return raw as EbookPage;
}

function newest(marks: Record<string, EbookMark>) {
  const days = Object.keys(marks);
  return days.length <= EBOOK_MARKS ? marks
    : Object.fromEntries(days.sort().slice(-EBOOK_MARKS).map(day => [day, marks[day]]));
}

export function editEbook(prior: EbookPage | undefined, bookId: string, op: string, edit: EbookEdit): EbookPage {
  const next: EbookPage = prior ? { ...prior } : { version: 1, id: bookId, total: { op, value: null }, marks: {} };
  if (edit.total !== undefined) next.total = { op, value: edit.total };
  if (edit.format) next.format = { op, value: edit.format };
  if (edit.mark) {
    const { day, page, total, through } = edit.mark;
    next.marks = newest({ ...next.marks, [day]: { op, page, total, through } });
  }
  return readEbook(ebookKey(bookId), next);
}

type Stamped = { op: string };
/** A side unchanged since the acknowledged copy yields. Otherwise the later time-ordered op wins. */
function pick<T extends Stamped>(base: T | undefined, a: T | undefined, b: T | undefined): T | undefined {
  if (!a || !b) return a ?? b;
  if (a.op === b.op || a.op === base?.op) return b;
  return b.op === base?.op || a.op > b.op ? a : b;
}

export function mergeEbooks(base: EbookPage | undefined, local: EbookPage, remote: EbookPage): EbookPage {
  const marks = { ...remote.marks };
  for (const [day, mark] of Object.entries(local.marks)) marks[day] = pick(base?.marks[day], mark, marks[day])!;
  const format = pick(base?.format, local.format, remote.format);
  return { version: 1, id: remote.id, total: pick(base?.total, local.total, remote.total)!, ...(format && { format }), marks: newest(marks) };
}

export const ebookTotal = (page: EbookPage | undefined) => page?.total.value ?? null;
/** Giving an e-book total means she reads it that way, until she logs on paper. */
export const ebookFormat = (page: EbookPage | undefined): EbookFormat =>
  ebookTotal(page) === null ? 'paper' : page?.format?.value ?? 'ebook';

/** The page last typed up to `day`, only while the bookmark there is still the one it became. */
export function ebookMark(page: EbookPage | undefined, day: string, bookmark: number): EbookMark | undefined {
  const last = Object.keys(page?.marks ?? {}).filter(d => d <= day).sort().at(-1);
  const mark = last === undefined ? undefined : page!.marks[last];
  return mark?.through === bookmark ? mark : undefined;
}
