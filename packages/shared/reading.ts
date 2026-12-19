import { object } from './bucket.ts';
import { parseRecordDate } from './recordDate.ts';

// One ID per reading, even when rereading the same edition. A book and all
// its bookmarks share a single compare-and-set. Dates are logical local days.
export type ReadingDay = string;
export type ReadingStamp = { op: string; on: ReadingDay };
export type ReadingChange<T> = ReadingStamp & { value: T };
export type ReadingCell<T> = { head: ReadingChange<T>; copies: ReadingChange<T>[] };
export type ReadingEdition = {
  title: string;
  author: string | null;
  publisher: string | null;
  isbn13: string | null;
  totalPages: number | null;
  pageSource: 'manual' | 'openlibrary' | null;
  sourceId: string | null;
};
export type ReadingStart = { startedOn: ReadingDay | null; initialPage: number };
export type ReadingShelf = 'active' | 'paused' | 'removed';
export type ReadingBookPage = {
  version: 1;
  kind: 'book';
  id: string;
  addedOn: ReadingDay;
  createdAt: number;
  replanOn: ReadingDay;
  edition: ReadingCell<ReadingEdition>;
  start: ReadingCell<ReadingStart>;
  shelf: ReadingCell<ReadingShelf>;
  finishedOn: ReadingCell<ReadingDay | null>;
  // Absolute, inclusive last page read. Null is a durable deletion, never a delta.
  marks: Record<ReadingDay, ReadingCell<number | null>>;
};
export type ReadingPlanPage = {
  version: 1;
  kind: 'plan';
  month: ReadingDay;
  // Each omitted setting inherits independently. An explicit null stops repetition.
  target?: ReadingCell<number | null>;
  minimum?: ReadingCell<number>;
  order?: ReadingCell<string[]>;
};
export type ReadingPage = ReadingBookPage | ReadingPlanPage;

export const READING_LIMITS = {
  title: 200, author: 120, publisher: 100, pages: 100_000, books: 50,
  minimum: 50, order: 128, marks: 1024, copies: 8, pageChars: 160_000,
} as const;
const bookPrefix = 'dayframe-reading-v1-book-';
const planPrefix = 'dayframe-reading-v1-plan/';
const id = (v: unknown): v is string => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const day = (v: unknown): v is string => !!parseRecordDate(v);
const monthStart = (v: unknown): v is string => day(v) && v.endsWith('-01');
export const readingKey = (page: Pick<ReadingBookPage, 'kind' | 'id'> | Pick<ReadingPlanPage, 'kind' | 'month'>) =>
  page.kind === 'book' ? bookPrefix + page.id : planPrefix + page.month;
export const isReadingKey = (key: string) => key.startsWith(bookPrefix) ? id(key.slice(bookPrefix.length))
  : key.startsWith(planPrefix) && monthStart(key.slice(planPrefix.length));

function checkDigit(first12: string) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 ? 3 : 1);
  return String((10 - sum % 10) % 10);
}

// The catalogue may describe the same edition by ISBN-10 or ISBN-13.
export function readingIsbn(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^97[89]\d{10}$/.test(code)) return code[12] === checkDigit(code) ? code : null;
  if (!/^\d{9}[\dX]$/.test(code)) return null;
  const sum = [...code].reduce((n, digit, i) => n + (10 - i) * (digit === 'X' ? 10 : Number(digit)), 0);
  const first12 = '978' + code.slice(0, 9);
  return sum % 11 ? null : first12 + checkDigit(first12);
}

const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
const within = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
const text = (v: unknown, limit: number) => typeof v === 'string' && v.length <= limit && !!v.trim()
  && !v.includes('\0') && !/[\uD800-\uDFFF]/u.test(v);
const optionalDay = (v: unknown, on: string) => v === null || (day(v) && v <= on);
const pageNumber = (v: unknown) => within(v, 0, READING_LIMITS.pages);
const start = (v: unknown, on: string) => object(v) && only(v, ['startedOn', 'initialPage'])
  && optionalDay(v.startedOn, on) && pageNumber(v.initialPage) && (v.initialPage === 0 || !!v.startedOn);
const order = (v: unknown) => Array.isArray(v) && v.length <= READING_LIMITS.order
  && v.every(id) && new Set(v).size === v.length;

export function validReadingEdition(v: unknown): v is ReadingEdition {
  if (!object(v) || !only(v, ['title', 'author', 'publisher', 'isbn13', 'totalPages', 'pageSource', 'sourceId'])
    || !text(v.title, READING_LIMITS.title) || !(v.author === null || text(v.author, READING_LIMITS.author))
    || !(v.publisher === null || text(v.publisher, READING_LIMITS.publisher))
    || !(v.isbn13 === null || (typeof v.isbn13 === 'string' && readingIsbn(v.isbn13) === v.isbn13))) return false;
  if (v.totalPages === null) return v.pageSource === null && v.sourceId === null;
  if (!within(v.totalPages, 1, READING_LIMITS.pages)) return false;
  return (v.pageSource === 'manual' && v.sourceId === null) ||
    (v.pageSource === 'openlibrary' && typeof v.sourceId === 'string' && /^OL\d{1,16}M$/.test(v.sourceId));
}

function cell(v: unknown, valid: (value: unknown, on: string) => boolean): boolean {
  if (!object(v) || !only(v, ['head', 'copies']) || !Array.isArray(v.copies)
    || v.copies.length > READING_LIMITS.copies) return false;
  const ops = new Set<string>();
  for (const edit of [v.head, ...v.copies]) {
    if (!object(edit) || !only(edit, ['op', 'on', 'value']) || !id(edit.op) || ops.has(edit.op)
      || !day(edit.on) || !valid(edit.value, edit.on)) return false;
    ops.add(edit.op);
  }
  return true;
}

function validPlan(v: Record<string, unknown>) {
  return only(v, ['version', 'kind', 'month', 'target', 'minimum', 'order']) && monthStart(v.month)
    && !!(v.target || v.minimum || v.order)
    && (!('target' in v) || cell(v.target, n => n === null || within(n, 1, READING_LIMITS.books)))
    && (!('minimum' in v) || cell(v.minimum, n => within(n, 1, READING_LIMITS.minimum)))
    && (!('order' in v) || cell(v.order, order));
}

function validBook(v: Record<string, unknown>) {
  if (object(v.marks) && Object.keys(v.marks).length > READING_LIMITS.marks) throw new RangeError('Too many reading entries');
  return only(v, ['version', 'kind', 'id', 'addedOn', 'createdAt', 'replanOn', 'edition', 'start', 'shelf', 'finishedOn', 'marks'])
    && id(v.id) && day(v.addedOn) && day(v.replanOn) && within(v.createdAt, 0, 8_640_000_000_000_000)
    && cell(v.edition, validReadingEdition) && cell(v.start, start) && cell(v.finishedOn, optionalDay)
    && cell(v.shelf, s => s === 'active' || s === 'paused' || s === 'removed')
    && object(v.marks)
    && Object.entries(v.marks).every(([date, mark]) => day(date)
      && cell(mark, (n, on) => n === null || (date <= on && pageNumber(n))));
}

// Check only selected values. A competing bookmark from another device can
// legitimately exceed a corrected total and still needs to be recoverable.
export function validReadingTimeline(book: ReadingBookPage) {
  const { initialPage, startedOn } = book.start.head.value;
  const finish = book.finishedOn.head.value;
  const total = book.edition.head.value.totalPages;
  if (startedOn && finish && startedOn > finish) return false;
  let previous = initialPage;
  for (const date of Object.keys(book.marks).sort()) {
    const through = book.marks[date].head.value;
    if (through === null) continue;
    if ((startedOn && date < startedOn) || (finish && date > finish) || through < previous) return false;
    previous = through;
  }
  return total === null || previous <= total;
}

// Reject unknown fields as well as newer versions. A downgraded writer must
// never strip information it cannot understand when acknowledging a revision.
export function readReading(key: string, raw: unknown): ReadingPage {
  if (!object(raw) || raw.version !== 1 || (raw.kind === 'book' ? !validBook(raw) : raw.kind !== 'plan' || !validPlan(raw))) {
    throw new Error('Invalid reading record');
  }
  const page = raw as ReadingPage;
  if (key !== readingKey(page) || (page.kind === 'book' && !validReadingTimeline(page))) throw new Error('Invalid reading page');
  if (JSON.stringify(page).length > READING_LIMITS.pageChars) throw new RangeError('Reading page too large');
  return page;
}
