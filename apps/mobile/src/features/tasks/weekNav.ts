import type { Temporal } from '@js-temporal/polyfill';

// Pure week math for 예정's week view (no React Native), so node:test can check year ends and both week starts.

export type WeekStartDay = 'monday' | 'sunday';

/** First day of the week holding `date`: Monday, or Sunday when weeks start on Sunday. */
export function startOfWeekOf(date: Temporal.PlainDate, start: WeekStartDay): Temporal.PlainDate {
  return date.subtract({ days: start === 'sunday' ? date.dayOfWeek % 7 : date.dayOfWeek - 1 });
}

/**
 * The seven days of the week `offset` weeks from the one holding `today` (0 = this week, -1 = last week, 1 = next).
 * Days are added as calendar days, so a week across New Year or a DST change is still seven consecutive dates.
 */
export function weekDays(today: Temporal.PlainDate, start: WeekStartDay, offset: number): Temporal.PlainDate[] {
  const first = startOfWeekOf(today, start).add({ days: offset * 7 });
  return Array.from({ length: 7 }, (_, index) => first.add({ days: index }));
}

/** How many weeks from this week the week holding `date` is (negative for the past). */
export function weekOffsetOf(today: Temporal.PlainDate, start: WeekStartDay, date: Temporal.PlainDate): number {
  const days = startOfWeekOf(today, start).until(startOfWeekOf(date, start), { largestUnit: 'days' }).days;
  return Math.round(days / 7);
}

/** The header line of a week: `12월 28일 ~ 1월 3일`, with the year first when the week starts in another year. */
export function weekRangeLabel(days: readonly Temporal.PlainDate[], today: Temporal.PlainDate): string {
  const first = days[0];
  const last = days[days.length - 1];
  const year = first.year !== today.year ? `${first.year}년 ` : '';
  const lastYear = last.year !== first.year ? `${last.year}년 ` : '';
  return `${year}${first.month}월 ${first.day}일 ~ ${lastYear}${last.month}월 ${last.day}일`;
}

/**
 * The day 월 lists: the one the person chose, else today, else in another month the one it opened on. Null lists the
 * month. Only `chosen` is a place to add or paste to: a day that merely shows itself is not a date anyone asked for.
 */
export function monthDayShown({ all, chosen, opened, month, today }: {
  all: boolean; chosen: string | null; opened: string | null; month: string; today: string;
}): string | null {
  if (all) return null;
  return chosen ?? (today.startsWith(month) ? today : opened?.startsWith(month) ? opened : null);
}

/** Whether an open task is selected that the list does not show, itself or under its parent. */
export function selectedOutOfSight<T extends { id: string; parent_task_id: string | null }>(
  selected: ReadonlySet<string> | null, visible: readonly T[], byId: ReadonlyMap<string, T>,
): boolean {
  if (!selected?.size) return false;
  const shown = new Set(visible.map((task) => task.id));
  for (const id of selected) {
    let task = byId.get(id);
    if (!task) continue;
    while (task && !shown.has(task.id)) task = task.parent_task_id ? byId.get(task.parent_task_id) : undefined;
    if (!task) return true;
  }
  return false;
}
