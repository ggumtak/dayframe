// 주간 돌아보기: the facts of the last seven days, gathered from what the app already loads. Pure, tested.
import { Temporal } from '@js-temporal/polyfill';

import { logicalDateForInstant } from '../../lib/dayMath.ts';
import type { FocusSession, Habit, HabitLog, Priority, Task, TaskCompletion } from '../../lib/shared';
import { weeklyFocusStats } from '../focus/model.ts';
import { repeatedOccurrence } from '../tasks/dismissedCompletionsModel.ts';
import type { WeeklyReview } from './schemas.ts';
import { formatKoreanDate } from './time.ts';

export interface ReviewRange {
  /** First day, YYYY-MM-DD (six days before `to`). */
  from: string;
  /** Last day, YYYY-MM-DD (today). */
  to: string;
}

export interface WeekFacts {
  range: ReviewRange;
  completed: { title: string; date: string; list: string | null }[];
  overdue: { title: string; dueDate: string; priority: Priority; list: string | null }[];
  habits: { name: string; cadence: 'daily' | 'weekly'; target: number; doneDays: number; days: string }[];
  focus: { date: string; minutes: number }[];
  focusSeconds: number;
}

export function reviewRange(today: Temporal.PlainDate): ReviewRange {
  return { from: today.subtract({ days: 6 }).toString(), to: today.toString() };
}

const inRange = (date: string, range: ReviewRange) => date >= range.from && date <= range.to;

function localDate(instant: string, timeZone: string, dayStartHour = 0): string | null {
  return logicalDateForInstant(instant, timeZone, dayStartHour)?.toString() ?? null;
}

function calendarDate(instant: string, timeZone: string): string | null {
  try {
    return Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone).toPlainDate().toString();
  } catch {
    return null;
  }
}

/** Seven dates from `from` to `to`. */
function days(range: ReviewRange): string[] {
  const start = Temporal.PlainDate.from(range.from);
  return Array.from({ length: 7 }, (_, i) => start.add({ days: i }).toString());
}

export function gatherWeek(input: {
  range: ReviewRange;
  timeZone: string;
  dayStartHour?: number;
  completions: TaskCompletion[];
  openTasks: Task[];
  habits: Habit[];
  habitLogs: Map<string, HabitLog[]>;
  focusSessions: FocusSession[];
  listNames: Map<string, string>;
}): WeekFacts {
  const { range, timeZone, listNames, dayStartHour = 0 } = input;
  const listOf = (task: Task) => (task.project_id ? listNames.get(task.project_id) ?? null : null);

  const met = new Set<string>();
  const completed = input.completions
    .flatMap((item) => {
      const date = localDate(item.completed_at, timeZone, dayStartHour);
      if (!date || !inRange(date, range) || (item.task.recurrence_rule && repeatedOccurrence(met, item))) return [];
      return [{ title: item.task.title, date, list: listOf(item.task) }];
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const overdue = input.openTasks
    .flatMap((task) => {
      if (task.parent_task_id || task.completed_at || !task.due_at) return [];
      const dueDate = calendarDate(task.due_at, task.timezone);
      return dueDate && dueDate < range.to ? [{ title: task.title, dueDate, priority: task.priority, list: listOf(task) }] : [];
    })
    .sort((a, b) => a.priority - b.priority || a.dueDate.localeCompare(b.dueDate));

  const week = days(range);
  const habits = input.habits.filter((habit) => !habit.archived_at).map((habit) => {
    const logs = new Map((input.habitLogs.get(habit.id) ?? []).filter((log) => inRange(log.log_date, range)).map((log) => [log.log_date, log]));
    // One mark per day: ● done, ◐ partly, – skipped, ❄ rest day, · nothing logged.
    const marks = week.map((date) => {
      const log = logs.get(date);
      if (!log) return '·';
      if (log.status === 'skipped') return '–';
      if (log.status === 'frozen') return '❄';
      return habit.cadence === 'daily' && log.count < habit.target_count ? '◐' : '●';
    });
    const doneDays = marks.filter((mark) => mark === '●').length;
    return { name: habit.name, cadence: habit.cadence, target: habit.target_count, doneDays, days: marks.join('') };
  });

  // Reuse the focus tab's completed-only aggregation and round the total just once.
  const { days: bars, totalSeconds } = weeklyFocusStats(input.focusSessions, Temporal.PlainDate.from(range.to), timeZone, dayStartHour);
  const focus = bars.map(({ date, minutes }) => ({ date, minutes }));
  return { range, completed, overdue, habits, focus, focusSeconds: totalSeconds };
}

/** Formats a weekly review into crisp plain Korean text for clipboard copy. */
export function formatReviewCopyText(range: ReviewRange, review: WeeklyReview): string {
  const from = formatKoreanDate(Temporal.PlainDate.from(range.from));
  const to = formatKoreanDate(Temporal.PlainDate.from(range.to));
  const sections: string[] = [`주간 돌아보기 · ${from} ~ ${to}`, '', review.headline];
  const addSection = (title: string, items: readonly string[]) => {
    if (!items.length) return;
    sections.push('', title, ...items.map((item) => `- ${item}`));
  };
  addSection('잘한 점', review.wins);
  addSection('아쉬운 점', review.slipped);
  addSection('눈에 띄는 흐름', review.patterns);
  addSection('다음 주 제안', review.suggestions.map((item) => item.title));
  return sections.join('\n');
}
