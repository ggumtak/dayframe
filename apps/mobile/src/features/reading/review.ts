import {
  editReadingBook, editReadingPlan, type ReadingCell, type ReadingPage, type ReadingStamp, type ReadingWrite,
} from './model.ts';

type Choice = { value: unknown; on: string; select: (stamp: ReadingStamp) => ReadingWrite };

function choices<T>(page: ReadingPage, field: string, cell: ReadingCell<T> | undefined,
  apply: (value: T, stamp: ReadingStamp) => ReadingPage): Choice[] {
  if (!cell?.copies.length) return [];
  return [cell.head, ...cell.copies].map(({ value, on }) => ({
    on, value, select: stamp => ({ before: page, after: apply(value, stamp), resolving: [field] }),
  }));
}

export function readingChoices(page: ReadingPage, field: string): Choice[] {
  if (page.kind === 'plan') {
    switch (field) {
      case 'minimum': return choices(page, field, page.minimum, (minimum, s) => editReadingPlan(page, page.month, s, { minimum }));
      case 'target': return choices(page, field, page.target, (target, s) => editReadingPlan(page, page.month, s, { target }));
      case 'order': return choices(page, field, page.order, (order, s) => editReadingPlan(page, page.month, s, { order }));
      default: return [];
    }
  }
  switch (field) {
    case 'edition': return choices(page, field, page.edition, (edition, s) => editReadingBook(page, s, { edition }));
    case 'start': return choices(page, field, page.start, (start, s) => editReadingBook(page, s, { start }));
    case 'finishedOn': return choices(page, field, page.finishedOn, (finishedOn, s) => editReadingBook(page, s, { finishedOn }));
    case 'shelf': return choices(page, field, page.shelf, (shelf, s) => editReadingBook(page, s, { shelf }));
    default: return choices(page, field, page.marks[field], (through, s) => editReadingBook(page, s, { mark: { day: field, through } }));
  }
}
