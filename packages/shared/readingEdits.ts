import { type ReadingBookPage, type ReadingCell, type ReadingDay, type ReadingEdition, type ReadingPage,
  type ReadingPlanPage, type ReadingShelf, type ReadingStamp, type ReadingStart, readingKey, readReading } from './reading.ts';

function selected<T>({ op, on }: ReadingStamp, value: T): ReadingCell<T> {
  return { head: { op, on, value }, copies: [] };
}

function checked<T extends ReadingPage>(page: T): T {
  readReading(readingKey(page), page);
  return page;
}

export function newReadingBook(id: string, stamp: ReadingStamp, createdAt: number, edition: ReadingEdition,
  start: ReadingStart = { startedOn: null, initialPage: 0 }): ReadingBookPage {
  if (start.startedOn && start.startedOn > stamp.on) throw new Error('Future reading start');
  return checked({
    version: 1, kind: 'book', id, addedOn: stamp.on, createdAt, replanOn: stamp.on, marks: {},
    edition: selected(stamp, edition), start: selected(stamp, start),
    shelf: selected(stamp, 'active' as const), finishedOn: selected(stamp, null),
  });
}

export type ReadingBookEdit = {
  edition?: ReadingEdition;
  start?: ReadingStart;
  shelf?: ReadingShelf;
  finishedOn?: ReadingDay | null;
  mark?: { day: ReadingDay; through: number | null };
};

// Supply only fields the owner explicitly edited or resolved. Unrelated
// conflicts survive. Finishing and setting a final bookmark can be one edit.
export function editReadingBook(book: ReadingBookPage, stamp: ReadingStamp, edit: ReadingBookEdit): ReadingBookPage {
  const { edition, start, shelf, finishedOn, mark } = edit;
  if ((start?.startedOn && start.startedOn > stamp.on) || (finishedOn && finishedOn > stamp.on)
    || (mark && mark.day > stamp.on)) throw new Error('Future reading entry');
  const next = { ...book };
  if (edition) next.edition = selected(stamp, edition);
  if (start) next.start = selected(stamp, start);
  if (shelf) next.shelf = selected(stamp, shelf);
  if (finishedOn !== undefined) next.finishedOn = selected(stamp, finishedOn);
  if (mark) next.marks = { ...book.marks, [mark.day]: selected(stamp, mark.through) };
  if ((edition && edition.totalPages !== book.edition.head.value.totalPages)
    || (start && start.initialPage !== book.start.head.value.initialPage)
    || (shelf && shelf !== book.shelf.head.value) || (finishedOn === null && book.finishedOn.head.value)) {
    next.replanOn = stamp.on;
  }
  return checked(next);
}

export type ReadingPlanEdit = { target?: number | null; minimum?: number; order?: string[] };
export function editReadingPlan(previous: ReadingPlanPage | undefined, month: ReadingDay,
  stamp: ReadingStamp, edit: ReadingPlanEdit): ReadingPlanPage {
  if (previous && previous.month !== month) throw new Error('Reading month changed');
  const next: ReadingPlanPage = previous ? { ...previous } : { version: 1, kind: 'plan', month };
  if (edit.target !== undefined) next.target = selected(stamp, edit.target);
  if (edit.minimum !== undefined) next.minimum = selected(stamp, edit.minimum);
  if (edit.order !== undefined) next.order = selected(stamp, [...edit.order]);
  return checked(next);
}

export type ReadingLogEntry = {
  bookId: string; date: ReadingDay; fromPage: number; throughPage: number; pages: number;
};

// A backdated checkpoint splits the next delta. Replacing or removing it never
// changes the last position of later days. The initial bookmark earns no credit.
export function readingLog(book: ReadingBookPage): ReadingLogEntry[] {
  const log: ReadingLogEntry[] = [];
  let fromPage = book.start.head.value.initialPage;
  for (const date of Object.keys(book.marks).sort()) {
    const throughPage = book.marks[date].head.value;
    if (throughPage === null) continue;
    log.push({ bookId: book.id, date, fromPage, throughPage, pages: throughPage - fromPage });
    fromPage = throughPage;
  }
  return log;
}

export type ReadingBook = ReadingEdition & {
  id: string;
  startedOn: ReadingDay | null;
  currentPage: number;
  finishedOn: ReadingDay | null;
  status: 'queued' | 'reading' | 'paused' | 'finished' | 'removed';
};
export type FinishedBook = ReadingBook & { status: 'finished'; finishedOn: ReadingDay };

export function readingBook(book: ReadingBookPage): ReadingBook {
  const log = readingLog(book);
  const finishedOn = book.finishedOn.head.value;
  const startedOn = book.start.head.value.startedOn ?? log[0]?.date ?? finishedOn;
  const shelf = book.shelf.head.value;
  const currentPage = log.at(-1)?.throughPage ?? book.start.head.value.initialPage;
  return {
    ...book.edition.head.value, id: book.id, startedOn, finishedOn, currentPage,
    status: shelf === 'removed' ? 'removed' : finishedOn ? 'finished' : shelf === 'paused' ? 'paused'
      : startedOn ? 'reading' : 'queued',
  };
}
