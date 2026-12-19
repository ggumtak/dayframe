import { parseRecordDate } from './recordDate.ts';
import { type ReadingBookPage, type ReadingPlanPage, type ReadingStamp, READING_LIMITS } from './reading.ts';
import { editReadingPlan, type ReadingPlanEdit } from './readingEdits.ts';
import type { ReadingSummary } from './readingMonth.ts';

export function firstReadingMonth(target: number, today: string) {
  const date = parseRecordDate(today);
  if (!date || !Number.isInteger(target) || target < 1 || target > READING_LIMITS.books) {
    throw new Error('Invalid reading goal');
  }
  const month = today.slice(0, 7) + '-01';
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  const days = date.getUTCDate();
  const suggested = Math.ceil(target * (days - day + 1) / days);
  date.setUTCDate(days + 1);
  return { month, nextMonth: date.toISOString().slice(0, 10), suggested };
}

// A partial first month needs two ordinary overrides, committed in one
// local batch. Never replace an independently scheduled future target.
export function readingGoalEdits(plans: ReadingPlanPage[], stamp: ReadingStamp, edit: ReadingPlanEdit, prorate: boolean) {
  const { month, nextMonth, suggested } = firstReadingMonth(edit.target ?? 1, stamp.on);
  const current = plans.find(p => p.month === month);
  const next = plans.find(p => p.month === nextMonth);
  if (prorate && edit.target && suggested < edit.target) {
    if (next?.target) throw new Error('Reading target already scheduled');
    return [
      editReadingPlan(current, month, stamp, { ...edit, target: suggested }),
      editReadingPlan(next, nextMonth, stamp, { target: edit.target }),
    ];
  }
  return [editReadingPlan(current, month, stamp, edit)];
}

export type ReadingMode = 'through' | 'more' | 'percent';

// Percent is just an input method. Store only the absolute page and never
// let rounding to the last page implicitly finish a book.
export function toReadingPage(mode: ReadingMode, raw: string, previous: number, total: number | null) {
  const text = raw.trim();
  if (mode === 'percent') {
    if (!total || !/^\d{1,3}([.,]\d{1,2})?$/.test(text)) return null;
    const pct = Number(text.replace(',', '.'));
    if (pct > 100) return null;
    return pct === 100 ? total : Math.min(total - 1, Math.round(total * pct / 100));
  }
  if (!/^\d{1,6}$/.test(text)) return null;
  const page = Number(text) + (mode === 'more' ? previous : 0);
  return page <= (total ?? READING_LIMITS.pages) ? page : null;
}

// New mobile stamps are sortable UUIDv7. For older same-day v4 stamps
// preserve queue order rather than guessing recency from random bytes.
function lastMark(book: ReadingBookPage, today: string) {
  let last = '';
  for (const [day, { head }] of Object.entries(book.marks)) {
    if (day > today || head.value === null) continue;
    const rank = day + (head.op[14] === '7' ? head.op : '');
    if (rank > last) last = rank;
  }
  return last;
}

export function mostRecentReading(summary: ReadingSummary, books: ReadonlyMap<string, ReadingBookPage>) {
  let selected: ReadingBookPage | undefined;
  let latest = '';
  for (const id of summary.queue) {
    const book = books.get(id);
    if (!book) continue;
    const mark = lastMark(book, summary.day);
    if (!selected || mark > latest) { selected = book; latest = mark; }
  }
  return selected;
}
