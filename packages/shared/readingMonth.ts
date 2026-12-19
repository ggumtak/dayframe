import { calculatePace, type Pace, type PaceStatus } from './pacing.ts';
import { parseRecordDate } from './recordDate.ts';
import type { ReadingBookPage, ReadingDay, ReadingPage, ReadingPlanPage } from './reading.ts';

// Accept the owner's zoned Temporal clock without depending on a polyfill.
// Mobile can pass its existing logicalToday key straight to readingMonth.
type Clock = { hour: number; toPlainDate(): { subtract(d: { days: number }): { toString(): string } } };
export function readingDay(now: Clock, dayStartHour: number): ReadingDay {
  const start = Math.max(0, Math.min(5, Math.round(dayStartHour || 0)));
  return now.toPlainDate().subtract({ days: now.hour < start ? 1 : 0 }).toString();
}

export const DEFAULT_READING_MINIMUM = 5;
export const READING_DAILY_CAP = 60;
export type MonthlyReadingGoal = {
  month: ReadingDay;
  targetBooks: number;
  minimumPages: number;
  orderedBookIds: string[];
};
export type ReadingAllocation = { bookId: string; fromPage: number; throughPage: number };
export type ReadingSummary = {
  kind: 'reading';
  day: ReadingDay;
  goal: MonthlyReadingGoal;
  daysLeft: number;
  finishedBookIds: string[];
  queue: string[];
  missingBooks: number;
  unknownBookIds: string[];
  anchor: ReadingDay;
  windowDays: number;
  initialPages: number;
  remainingPages: number;
  // Actual log deltas, and the portion belonging to the measured quota.
  // An unknown-length book is outside the pool until its count is entered.
  pagesToday: number;
  creditedPages: number;
  target: number;
  left: number;
  status: PaceStatus | 'complete' | 'chooseBook' | 'unknownTotal' | 'confirmFinish';
  pace: Pace | null;
  allocations: ReadingAllocation[];
};

const later = (a: string, b: string) => a < b ? b : a;
const dayNumber = (key: string) => Number(key.slice(-2));

function positions(book: ReadingBookPage, anchor: string, today: string) {
  let start = book.start.head.value.initialPage;
  let dawn = start;
  let current = start;
  // Bookmarks are monotone. No need to sort or materialize the whole history.
  for (const [day, mark] of Object.entries(book.marks)) {
    const through = mark.head.value;
    if (through === null || day > today) continue;
    if (day < anchor) start = Math.max(start, through);
    if (day < today) dawn = Math.max(dawn, through);
    current = Math.max(current, through);
  }
  return { start, dawn, current };
}

function settings(plans: ReadingPlanPage[], month: string) {
  const result: ReadingPlanPage = { version: 1, kind: 'plan', month };
  for (const plan of plans.sort((a, b) => a.month.localeCompare(b.month))) {
    if (plan.target) result.target = plan.target;
    if (plan.minimum) result.minimum = plan.minimum;
    if (plan.order) result.order = plan.order;
  }
  return result;
}

// Nothing is written at midnight. A finish counts in its logical month, and
// only the unread suffix of an unfinished book carries into the next one.
export function readingMonth(pages: Iterable<ReadingPage>, today: ReadingDay): ReadingSummary | null {
  const date = parseRecordDate(today);
  if (!date) throw new Error('Invalid reading day');
  const month = today.slice(0, 7) + '-01';
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  const lastDay = date.getUTCDate();
  const plans: ReadingPlanPage[] = [];
  const active: ReadingBookPage[] = [];
  const finished: ReadingBookPage[] = [];
  const inactive: ReadingBookPage[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    if (page.kind === 'plan') {
      if (page.month <= month) plans.push(page);
      continue;
    }
    if (seen.has(page.id)) continue;
    seen.add(page.id);
    const end = page.finishedOn.head.value;
    if (end && end < month) continue;
    if (page.shelf.head.value === 'removed') inactive.push(page);
    else if (end && end <= today) finished.push(page);
    else if (page.shelf.head.value === 'active') active.push(page);
    else inactive.push(page);
  }
  const { target, minimum, order } = settings(plans, month);
  if (!target?.head.value) return null;
  const goal = {
    month, targetBooks: target.head.value, minimumPages: minimum?.head.value ?? DEFAULT_READING_MINIMUM,
    orderedBookIds: [...(order?.head.value ?? [])],
  };
  const startOfPlan = later(month, target.head.on);
  // An explicit order wins. Otherwise resume books already in progress
  // before the plan, without today's first log moving a book up the queue.
  const priority = new Map(goal.orderedBookIds.map((key, i) => [key, i]));
  const resume = priority.size;
  for (const book of active) {
    const { startedOn, initialPage } = book.start.head.value;
    if (!priority.has(book.id) && (initialPage || (startedOn && startedOn < startOfPlan)
      || Object.keys(book.marks).some(day => day < startOfPlan && book.marks[day].head.value !== null))) {
      priority.set(book.id, resume);
    }
  }
  const rank = (book: ReadingBookPage) => priority.get(book.id) ?? resume + 1;
  const byOrder = (a: ReadingBookPage, b: ReadingBookPage) =>
    rank(a) - rank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const endOf = (book: ReadingBookPage) => book.finishedOn.head.value ?? '';
  finished.sort((a, b) => endOf(a).localeCompare(endOf(b)) || byOrder(a, b));
  const slots = Math.max(0, goal.targetBooks - finished.length);
  const queue = active.sort(byOrder).slice(0, slots);
  const missingBooks = slots - queue.length;
  const unknownBookIds = queue.filter(b => b.edition.head.value.totalPages === null).map(b => b.id);
  const selected = [...finished, ...queue];
  // Re-anchor on a material change, never on an ordinary log or a skipped day.
  let anchor = later(startOfPlan, order?.head.on ?? month);
  for (const b of selected) anchor = later(anchor, b.replanOn);
  const last = queue.at(-1);
  for (const b of inactive) {
    if (missingBooks || !last || byOrder(b, last) < 0) anchor = later(anchor, b.shelf.head.on);
  }
  if (anchor > today) anchor = today;
  const elapsed = dayNumber(today) - dayNumber(anchor);
  const length = lastDay - dayNumber(anchor) + 1;
  const daysLeft = length - elapsed;
  const numbers = selected.map(book => ({ book, total: book.edition.head.value.totalPages, ...positions(book, anchor, today) }));
  const pagesToday = numbers.reduce((n, p) => n + p.current - p.dawn, 0);
  const result = {
    kind: 'reading' as const, day: today, goal, daysLeft, finishedBookIds: finished.map(b => b.id),
    queue: queue.map(b => b.id), missingBooks, unknownBookIds, anchor, pagesToday, creditedPages: 0,
    windowDays: 0, initialPages: 0, remainingPages: 0, target: 0, left: 0, pace: null, allocations: [],
  };
  if (!slots) return { ...result, status: 'complete' };
  if (!queue.length) return { ...result, status: 'chooseBook' };

  // Reserve time for unidentified books without guessing their size. Keep the
  // original known cohort (including its finishes) until the next replan.
  let known = 0, initialPages = 0, atDawn = 0, credit = 0;
  for (const { book, total, start, dawn, current } of numbers) {
    const end = endOf(book);
    if (total === null || (end && end < anchor)) continue;
    known++;
    initialPages += total - start;
    if (end && end < today) continue;
    // Release skipped appendices from the pool, never credit them as pages read.
    atDawn += (end === today ? current : total) - dawn;
    credit += current - dawn;
  }
  const unavailable = missingBooks + unknownBookIds.length;
  const windowDays = Math.max(1, Math.floor(length * known / (known + unavailable)));
  if (!atDawn) {
    if (!unknownBookIds.length) return { ...result, status: 'confirmFinish' };
    return { ...result, status: 'unknownTotal', creditedPages: pagesToday,
      target: goal.minimumPages, left: Math.max(0, goal.minimumPages - pagesToday) };
  }
  const pace = calculatePace({ initial: initialPages, remainingAtStartOfDay: atDawn, doneToday: credit,
    days: windowDays, elapsed, minimum: goal.minimumPages, maximum: READING_DAILY_CAP });
  const allocations: ReadingAllocation[] = [];
  let left = pace.left;
  for (const { book, total, current } of numbers) {
    if (!left) break;
    if (total === null || (endOf(book) && endOf(book) <= today) || total === current) continue;
    const pages = Math.min(left, total - current);
    allocations.push({ bookId: book.id, fromPage: current, throughPage: current + pages });
    left -= pages;
  }
  return {
    ...result, initialPages, windowDays, creditedPages: credit, remainingPages: atDawn - credit, pace, allocations,
    target: pace.target, left: pace.left, status: atDawn === credit && !unknownBookIds.length ? 'confirmFinish' : pace.status,
  };
}
