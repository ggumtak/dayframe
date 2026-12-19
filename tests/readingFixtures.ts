// Synthetic inputs shared by the pure calculation and mobile replica tests.
import type { ReadingEdition } from '../packages/shared/reading.ts';
import { editReadingBook, editReadingPlan, newReadingBook } from '../packages/shared/readingEdits.ts';

export const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const stamp = (on: string, n: number) => ({ op: id(n), on });
export const edition = (totalPages: number | null = 300): ReadingEdition => ({
  title: '예시 책', author: null, publisher: null, isbn13: null, totalPages,
  pageSource: totalPages === null ? null : 'manual', sourceId: null,
});
export const book = (n = 1, pages: number | null = 300, on = '2028-04-01') =>
  newReadingBook(id(n), stamp(on, n), n, edition(pages));
export const plan = (target: number | null = 1, on = '2028-04-01') =>
  editReadingPlan(undefined, on.slice(0, 7) + '-01', stamp(on, 500), { target });
export const mark = (b: ReturnType<typeof book>, day: string, through: number | null, op = 100, on = day) =>
  editReadingBook(b, stamp(on, op), { mark: { day, through } });
