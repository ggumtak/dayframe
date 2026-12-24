import { ApiFailure } from './apiErrors.ts';

/** The most rows the table API gives at once. The app's own endpoint gives 100. */
export const TABLE_PAGE = 1000;

/** Every row of an ordered table read, page after page. `max` stops a list nobody could use. */
export async function tableRows<T>(read: (offset: number, limit: number) => Promise<T[]>, max = 250_000): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const page = await read(rows.length, TABLE_PAGE);
    if (!Array.isArray(page) || page.length > TABLE_PAGE) throw new ApiFailure(502, 'SERVER', 'Invalid table page');
    for (const row of page) rows.push(row);
    // A server may give fewer rows at once than asked for, so only a small page is taken for the last one.
    // Habit history relies on this: a list cut short must never pass for all of it.
    if (page.length < 100) return rows;
    if (rows.length >= max) throw new ApiFailure(413, 'TOO_LARGE', 'too-large');
  }
}

/** The server answered that this read is not allowed or not known there. Another way of asking may still work. */
export const refusedRead = (error: unknown) => error instanceof ApiFailure
  && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
