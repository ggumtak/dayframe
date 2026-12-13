import { Temporal } from '@js-temporal/polyfill';

import { logicalTodayInfo, parsedDue } from './dayMath.ts';
import { type NextOccurrence, type OccurrenceTask, occurrenceDates } from './occurrences.ts';
import type { Task } from './shared.ts';

export type YearCountTask = OccurrenceTask & Partial<Pick<Task, 'parent_task_id'>>;

/** How busy a day reads in the year view: 0 = nothing, 1 = 1–2 tasks, 2 = 3–4, 3 = 5 or more. */
export type BusyLevel = 0 | 1 | 2 | 3;

export function busyLevel(count: number): BusyLevel {
  return count >= 5 ? 3 : count >= 3 ? 2 : count >= 1 ? 1 : 0;
}

/**
 * Open tasks per date of `year`, keyed "YYYY-MM-DD": each task's real due date plus current/future repeat
 * previews inside `year`, skipping past repeat previews (`date < today`) and subtasks nested under a parent
 * due on the same day — matching Month view's counting rules.
 * Passes a full-year step budget (370) so daily repeating tasks stay visible across every day of the year.
 */
export function yearCounts(
  tasks: readonly YearCountTask[],
  year: number,
  next: NextOccurrence,
  today?: Temporal.PlainDate,
): Map<string, number> {
  const from = Temporal.PlainDate.from({ year, month: 1, day: 1 });
  const to = Temporal.PlainDate.from({ year, month: 12, day: 31 });
  const days = new Map<string, { real: YearCountTask[]; previews: number }>();
  const entryFor = (key: string) => {
    let entry = days.get(key);
    if (!entry) {
      entry = { real: [], previews: 0 };
      days.set(key, entry);
    }
    return entry;
  };

  for (const task of tasks) {
    const due = parsedDue(task);
    if (!due || due.date.year > year) continue;
    // A past due date is still real. Count it separately so an overdue series can jump straight
    // to today's previews instead of walking hundreds of past dates on the navigation frame.
    if (due.date.year === year) entryFor(due.isoDate).real.push(task);
    if (!task.recurrence_rule) continue;
    const current = today ?? logicalTodayInfo(task.timezone).date;
    if (current.year > year) continue;
    const previewFrom = current.year === year ? current : from;
    for (const date of occurrenceDates(task, previewFrom, to, next, 370)) {
      const key = date.toString();
      if (key !== due.isoDate) entryFor(key).previews += 1;
    }
  }

  const counts = new Map<string, number>();
  days.forEach((entry, key) => {
    let realCount = entry.real.length;
    if (realCount > 1) {
      const realIds = new Set(entry.real.map((task) => task.id));
      realCount = entry.real.filter((task) => !task.parent_task_id || !realIds.has(task.parent_task_id)).length;
    }
    const total = realCount + entry.previews;
    if (total > 0) counts.set(key, total);
  });
  return counts;
}

export interface YearMonthSummary {
  month: number;
  /** Task count across the month's days. */
  total: number;
  /** One digit (0–3) per day of the month, the day's busy level; a string so a memoized month block can compare it cheaply. */
  levels: string;
}

/** Per-month totals and busy levels for `year`, from the counts `yearCounts` built. */
export function summarizeYear(counts: Map<string, number>, year: number): YearMonthSummary[] {
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const prefix = year + '-' + String(month).padStart(2, '0') + '-';
    let total = 0;
    let levels = '';
    for (let day = 1; day <= days; day++) {
      const count = counts.get(prefix + String(day).padStart(2, '0')) ?? 0;
      total += count;
      levels += busyLevel(count);
    }
    return { month, total, levels };
  });
}

/** The month with the most tasks (the earliest on a tie), or null when the year is empty. */
export function busiestMonth(months: YearMonthSummary[]): number | null {
  let best: YearMonthSummary | null = null;
  for (const month of months) if (month.total > 0 && (!best || month.total > best.total)) best = month;
  return best?.month ?? null;
}

/** "예정된 일 12개 · 가장 바쁜 달 3월", or a short empty line when the year has nothing. */
export function yearSummaryText(months: YearMonthSummary[]): string {
  const total = months.reduce((sum, month) => sum + month.total, 0);
  if (total === 0) return '이 해에는 예정된 일이 없습니다';
  const busiest = busiestMonth(months);
  return '예정된 일 ' + total + '개' + (busiest ? ' · 가장 바쁜 달 ' + busiest + '월' : '');
}

/** Blank cells before day 1 in a Monday-first (default) or Sunday-first month grid. */
export function leadingBlanks(year: number, month: number, startOfWeek: 'monday' | 'sunday' = 'monday'): number {
  const dow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay() || 7;
  return startOfWeek === 'sunday' ? dow % 7 : dow - 1;
}
