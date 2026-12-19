import { calculatePace } from '../../../../../packages/shared/pacing.ts';
import { type ReadingBookPage, type ReadingPage, READING_LIMITS } from '../../../../../packages/shared/reading.ts';
import { readingMonth, READING_DAILY_CAP } from '../../../../../packages/shared/readingMonth.ts';
import { mostRecentReading } from '../../../../../packages/shared/readingPlan.ts';
import { parseRecordDate } from '../../../../../packages/shared/recordDate.ts';
import type { Book } from '../sync/pages.ts';

type Replica = Book<ReadingPage>;
export type DailyStrip = {
  title: string;
  through: number | null;
  read: number;
  target: number;
  finish: boolean;
};

function project(book: Replica, day: string) {
  const pages: ReadingPage[] = [];
  const books = new Map<string, ReadingBookPage>();
  for (const row of book.values()) {
    const page = row.pending ?? row.base;
    if (!page) continue;
    pages.push(page);
    if (page.kind === 'book') books.set(page.id, page);
  }
  const summary = readingMonth(pages, day);
  if (!summary || summary.status === 'complete') return null;
  const item = mostRecentReading(summary, books);
  const edition = item?.edition.head.value;
  let bookmark = item?.start.head.value.initialPage ?? 0;
  if (item) for (const [date, mark] of Object.entries(item.marks)) {
    if (date <= day) bookmark = Math.max(bookmark, mark.head.value ?? 0);
  }
  const total = edition?.totalPages ?? null;
  return {
    day, title: edition?.title ?? '', bookmark, total,
    read: summary.creditedPages, target: summary.target, minimum: summary.goal.minimumPages,
    initial: summary.initialPages, remaining: summary.remainingPages, window: summary.windowDays,
    anchor: summary.anchor, measured: !!summary.pace,
    known: summary.queue.length - summary.unknownBookIds.length, slots: summary.goal.targetBooks,
  };
}

type Forecast = NonNullable<ReturnType<typeof project>> & { repeats?: boolean };
const projections = new WeakMap<Replica, { day: string; row: Forecast | null }>();
function snapshot(book: Replica, day: string) {
  const cached = projections.get(book);
  if (cached?.day === day) return cached.row;
  const row = project(book, day);
  projections.set(book, { day, row });
  return row;
}

function strip(data: Forecast, day: string): DailyStrip {
  const { title, bookmark, total, minimum, initial, remaining, anchor, measured } = data;
  let { target, read } = data;
  if (day !== data.day) {
    read = 0;
    if (measured) {
      const futureMonth = data.day.slice(0, 7) !== day.slice(0, 7);
      let days = data.window;
      if (futureMonth) {
        const date = parseRecordDate(day)!;
        date.setUTCMonth(date.getUTCMonth() + 1, 0);
        days = Math.max(1, Math.floor(date.getUTCDate() * data.known / data.slots));
      }
      target = calculatePace({ initial, remainingAtStartOfDay: remaining, doneToday: 0, days,
        elapsed: Number(day.slice(-2)) - (futureMonth ? 1 : Number(anchor.slice(-2))),
        minimum, maximum: READING_DAILY_CAP }).target;
    }
  }
  const finish = total !== null && bookmark >= total;
  const through = !title || finish || (!total && measured) ? null
    : Math.min(total ?? READING_LIMITS.pages, bookmark + Math.max(0, target - read));
  return { title, through, read, target, finish };
}

// The external-store reader is O(1) on every unchanged render. Keep its
// return value referentially stable even when only a sync ACK changed.
export function todaySelector(read: () => Replica | null | undefined, day: string) {
  let last: Replica | null | undefined;
  let prior: DailyStrip | null | undefined;
  return () => {
    const book = read();
    if (book === last) return prior;
    last = book;
    if (!book) return prior = book;
    const data = snapshot(book, day);
    const next = data && strip(data, day);
    if (JSON.stringify(prior) !== JSON.stringify(next)) prior = next;
    return prior;
  };
}

// With no network at cold start there is no exchange to hydrate the book.
// Store only a few numbers and the current title alongside a durable edit.
// These hints are display-only and never accepted as an editor's input.
const latest = new WeakMap<ReadingPage, string>();
function lastEdit(page: ReadingPage) {
  const cached = latest.get(page);
  if (cached) return cached;
  let day = '';
  const take = (s?: string) => { if (s && s > day) day = s; };
  if (page.kind === 'plan') {
    take(page.target?.head.on); take(page.minimum?.head.on); take(page.order?.head.on);
  } else {
    take(page.replanOn); take(page.finishedOn.head.on);
    for (const item of Object.values(page.marks)) take(item.head.on);
  }
  latest.set(page, day);
  return day;
}

export function offlineStripCache(book: Replica) {
  let last = '';
  let lastPlan = '';
  for (const row of book.values()) {
    const page = row.pending ?? row.base;
    const day = page ? lastEdit(page) : '';
    if (day > last) last = day;
    if (page?.kind === 'plan' && page.month > lastPlan) lastPlan = page.month;
  }
  const next = parseRecordDate(last);
  if (!next || !lastPlan) return '[]';
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  next.setUTCMonth(next.getUTCMonth() + 1, 1);
  const nextMonth = next.toISOString().slice(0, 10);
  // After a full rollover without edits, all prior finishes have left the
  // pool. The same unread suffix can be paced over any later calendar month.
  const future = parseRecordDate(nextMonth) && project(book, nextMonth);
  const tomorrowRow = parseRecordDate(tomorrow) && project(book, tomorrow);
  return JSON.stringify([snapshot(book, last), tomorrowRow,
    future && { ...future, repeats: nextMonth >= lastPlan }].filter(Boolean));
}

export function offlineStrip(raw: string | null, day: string): DailyStrip | null {
  if (!raw || raw.length > 8192) return null;
  try {
    const data: Forecast[] = JSON.parse(raw);
    if (!Array.isArray(data)) return null;
    const row = data.reverse().find(s => s.day <= day && (s.repeats === true || s.day.slice(0, 7) === day.slice(0, 7)));
    if (!row || typeof row.title !== 'string' || row.title.length > READING_LIMITS.title
      || !parseRecordDate(day) || !parseRecordDate(row.day) || !parseRecordDate(row.anchor)
      || row.slots < 1 || row.slots > READING_LIMITS.books || row.known > row.slots
      || row.target > READING_DAILY_CAP || row.bookmark > (row.total ?? READING_LIMITS.pages)
      || typeof row.measured !== 'boolean' || ![row.target, row.bookmark, row.total ?? 0, row.read, row.initial,
        row.known, row.slots, row.minimum, row.remaining, row.window].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
    return strip(row, day);
  } catch { return null; }
}
