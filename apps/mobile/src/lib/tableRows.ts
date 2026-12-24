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

/**
 * The rows written at or after `since`, each once and as last seen, or undefined when there are more than `max`. `read`
 * gives them by `updated_at`. Each page starts at the time the last one ended with, not at a place in the list: a row
 * written meanwhile moves to the end, and those behind it would be passed over.
 */
export async function changedRows<T extends { id: string; updated_at: string }>(
  read: (since: string, limit: number) => Promise<T[]>, since: string, max = 500,
): Promise<T[] | undefined> {
  const rows = new Map<string, T>();
  for (let from = since;;) {
    const page = await read(from, max);
    if (!Array.isArray(page)) throw new ApiFailure(502, 'SERVER', 'Invalid table page');
    for (const row of page) rows.set(row.id, row);
    if (rows.size > max) return;
    // As in `tableRows`, only a small page is taken for the last one.
    if (page.length < 100) return [...rows.values()];
    const end = page[page.length - 1].updated_at;
    // A whole page written at one moment: what follows it can't be asked for this way.
    if (end === from) return;
    from = end;
  }
}

/** The server answered that this read is not allowed or not known there. Another way of asking may still work. */
export const refusedRead = (error: unknown) => error instanceof ApiFailure
  && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
