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
    // A server set to give fewer rows at once cuts at a round number. Such a page is not taken for the last one.
    if (!page.length || page.length % 100) return rows;
    if (rows.length >= max) throw new ApiFailure(413, 'TOO_LARGE', 'too-large');
  }
}

/** The server answered that this read is not allowed or not known there. Another way of asking may still work. */
export const refusedRead = (error: unknown) => error instanceof ApiFailure
  && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
