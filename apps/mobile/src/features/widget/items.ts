import { Temporal } from '@js-temporal/polyfill';

import { MIN_RECORD_SECONDS, STOPWATCH_MAX_SECONDS } from '../focus/model.ts';
import { periodStart } from '../habits/goal.ts';
import type { StartOfWeek } from '../settings/prefs.ts';
import { logicalToday } from '../../lib/dayMath.ts';
import type { NextOccurrence } from '../../lib/occurrences.ts';
import { occurrenceDates } from '../../lib/occurrences.ts';
import type { HabitLog, Priority, Task } from '../../lib/shared.ts';
import type { CaptureOutcome } from './capture.ts';

export type WidgetTask = Pick<Task, 'id' | 'title' | 'due_at' | 'all_day' | 'timezone' | 'priority' | 'updated_at' | 'recurrence_rule'>
  & Partial<Pick<Task, 'recurrence_mode' | 'recurrence_anchor_at' | 'recurrence_local_time' | 'occurrence_at'>>
  & {
    projectName?: string;
    subtaskLabel?: string;
  };

export interface WidgetHabit {
  priority?: Priority;
  id: string;
  name: string;
  cadence: 'daily' | 'weekly';
  target_count: number;
  timezone: string;
  /** Older snapshots could be based on a failed request. */
  verified?: boolean;
  /** The local day the two counts below belong to. */
  date: string;
  todayCount: number;
  /** Progress toward the goal in the current day or week. */
  progress: number;
}

export interface WidgetFocus {
  running: { id: string; startedAt: string; plannedSeconds: number; taskId?: string | null; habitId?: string | null } | null;
  /** The local day the totals belong to. */
  date: string;
  count: number;
  seconds: number;
}

export interface WidgetDoneToday {
  date: string;
  count: number;
}

/** What the app leaves for the widgets: enough to draw them and to act on them without the app. */
export interface WidgetSnapshot {
  signedIn: boolean;
  /** Signed in, but the lists have not been here yet: an empty one does not mean that there is nothing. */
  unread?: boolean;
  tasks: WidgetTask[];
  doneToday?: WidgetDoneToday;
  habits?: WidgetHabit[];
  focus?: WidgetFocus | null;
  /** Tasks per date, repeats included, from the start of last month to the end of the month after next. */
  calendar?: Record<string, number>;
  /** Months away from the current one that the calendar widget shows. */
  calendarOffset?: number;
  /** Currently tapped day ("YYYY-MM-DD") shown in the Calendar widget's inline agenda strip. */
  calendarSelectedDate?: string | null;
  /** The 다짐 widget's; null while none is chosen. */
  resolution?: import('./resolution').WidgetResolution | null;
  /** A short note for the header, such as a failed completion. */
  notice?: string | null;
  repairs?: import('./capture').Repair[];
}

export interface WidgetRow {
  id: string;
  title: string;
  /** "오후 7:00", "어제", "11월 19일", or empty for an all-day task due today. */
  when: string;
  /** Secondary context such as "#업무 · 1/3" or "반복". */
  meta?: string;
  overdue: boolean;
  /** True when the task's due calendar date is strictly before today. */
  overdueDay?: boolean;
  priority: Priority;
  occurrence: string;
  /** False for future repeat previews in the Upcoming widget. */
  completable?: boolean;
}

const MAX_SNAPSHOT = 250;

/** How far the calendar widget may move from this month: the range the app counts tasks for. */
export const CALENDAR_RANGE = { back: 1, ahead: 2 } as const;

function snapshotHorizonMs(now: number): number {
  const todayUtc = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO('UTC').toPlainDate();
  const endMonth = todayUtc.toPlainYearMonth().add({ months: CALENDAR_RANGE.ahead });
  // +2 days buffer covers timezones ahead of UTC on the final day of the displayed calendar range.
  return endMonth.toPlainDate({ day: endMonth.daysInMonth }).add({ days: 2 })
    .toZonedDateTime('UTC').toInstant().epochMilliseconds;
}

export function buildWidgetMeta(task: Pick<WidgetTask, 'projectName' | 'subtaskLabel' | 'recurrence_rule'>, preview = false): string | undefined {
  const parts = [
    task.projectName ? '#' + task.projectName : '',
    task.subtaskLabel ?? '',
    preview ? '반복 예정' : task.recurrence_rule ? '반복' : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** Keeps overdue tasks and every task due within the calendar widget's displayed horizon (`CALENDAR_RANGE.ahead` months). */
export function snapshotTasks(
  tasks: (WidgetTask & Pick<Task, 'completed_at'>)[], now: number,
  extra?: { projectName?: (task: WidgetTask) => string | undefined; subtaskLabel?: (taskId: string) => string | undefined },
): WidgetTask[] {
  const limit = snapshotHorizonMs(now);
  return tasks
    .filter((task) => !task.completed_at && task.due_at && Date.parse(task.due_at) <= limit)
    .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!))
    .slice(0, MAX_SNAPSHOT)
    .map((task) => {
      const projectName = extra?.projectName ? extra.projectName(task) : task.projectName;
      const subtaskLabel = extra?.subtaskLabel ? extra.subtaskLabel(task.id) : task.subtaskLabel;
      return {
        id: task.id, title: task.title, due_at: task.due_at, all_day: task.all_day, timezone: task.timezone,
        priority: task.priority, updated_at: task.updated_at, recurrence_rule: task.recurrence_rule,
        ...(task.recurrence_mode ? { recurrence_mode: task.recurrence_mode } : {}),
        ...(task.recurrence_anchor_at ? { recurrence_anchor_at: task.recurrence_anchor_at } : {}),
        ...(task.recurrence_local_time ? { recurrence_local_time: task.recurrence_local_time } : {}),
        ...(task.occurrence_at ? { occurrence_at: task.occurrence_at } : {}),
        ...(projectName ? { projectName } : {}),
        ...(subtaskLabel ? { subtaskLabel } : {}),
      };
    });
}

// A cached task may refer to a zone that this device cannot resolve.
function widgetDue(at: string, zone: string) {
  try { return Temporal.Instant.from(at).toZonedDateTimeISO(zone); } catch { return null; }
}

/** Today's list as the widget shows it: earliest due first (so overdue days lead), then by priority. */
export function widgetRows(tasks: WidgetTask[], now: number, dayStartHour = 0): WidgetRow[] {
  const nowInstant = Temporal.Instant.fromEpochMilliseconds(now);
  const rows: (WidgetRow & { sort: number })[] = [];
  for (const task of tasks) {
    if (!task.due_at) continue;
    const due = widgetDue(task.due_at, task.timezone);
    if (!due) continue;
    const today = logicalToday(task.timezone, dayStartHour, nowInstant);
    const order = Temporal.PlainDate.compare(due.toPlainDate(), today);
    if (order > 0) continue;
    const timed = !task.all_day;
    const overdueDay = order < 0;
    // Compare timed tasks against real wall-clock `now`, not shifted `now`, so late tasks mark overdue immediately.
    const overdue = overdueDay || (timed && Date.parse(task.due_at) < now);
    const days = due.toPlainDate().until(today).days;
    const when = overdueDay
      ? (days === 1 ? '어제' : due.month + '월 ' + due.day + '일')
      : timed ? clock(due.hour, due.minute) : '';
    const meta = buildWidgetMeta(task);
    rows.push({
      id: task.id, title: task.title, when, overdue, overdueDay, priority: task.priority,
      occurrence: task.due_at, completable: true, ...(meta ? { meta } : {}), sort: Date.parse(task.due_at),
    });
  }
  // An all-day task is stored at the start of its day, so due order already puts earlier days first.
  return rows.sort((a, b) => a.sort - b.sort || a.priority - b.priority).map(({ sort: _sort, ...row }) => row);
}

export type TodayWidgetItem =
  | { kind: 'section'; key: string; label: string; danger?: boolean }
  | ({ kind: 'task' } & WidgetRow);

/** Splits Today's widget rows into 지난 할 일 and 오늘 headings when overdue days are present. */
export function todayWidgetItems(rows: WidgetRow[]): TodayWidgetItem[] {
  const overdue = rows.filter((row) => row.overdueDay);
  const due = rows.filter((row) => !row.overdueDay);
  if (overdue.length === 0) return due.map((row) => ({ kind: 'task' as const, ...row }));
  const items: TodayWidgetItem[] = [
    { kind: 'section', key: 'overdue', label: `지난 할 일 · ${overdue.length}`, danger: true },
    ...overdue.map((row) => ({ kind: 'task' as const, ...row })),
  ];
  if (due.length > 0) {
    items.push(
      { kind: 'section', key: 'today', label: `오늘 · ${due.length}` },
      ...due.map((row) => ({ kind: 'task' as const, ...row })),
    );
  }
  return items;
}

/** Header summary and completion ratio for the Today widget. */
export function todayOverview(
  rows: WidgetRow[], doneToday: WidgetDoneToday | undefined, now: number, timeZone: string, dayStartHour = 0,
): { subtitle: string; ratio: number | null; overdueCount: number; dueCount: number; doneCount: number } {
  const local = logicalToday(timeZone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(now)).toString();
  const dateLabel = widgetDate(now, timeZone, dayStartHour);
  const doneCount = doneToday?.date === local ? doneToday.count : 0;
  const overdueCount = rows.filter((row) => row.overdueDay).length;
  const dueCount = rows.length - overdueCount;
  const totalToday = dueCount + doneCount;
  const ratio = totalToday > 0 ? Math.min(1, doneCount / totalToday) : rows.length > 0 ? 0 : null;

  let detail = '';
  if (overdueCount > 0 && dueCount > 0) detail = `지난 일 ${overdueCount} · 오늘 ${dueCount}`;
  else if (overdueCount > 0) detail = `지난 할 일 ${overdueCount}개`;
  else if (doneCount > 0 && dueCount > 0) detail = `오늘 ${doneCount}/${totalToday} 완료`;
  else if (dueCount > 0) detail = `${dueCount}개`;
  else if (doneCount > 0) detail = `${doneCount}개 완료`;

  return {
    subtitle: detail ? `${dateLabel} · ${detail}` : dateLabel,
    ratio,
    overdueCount,
    dueCount,
    doneCount,
  };
}

function clock(hour: number, minute: number): string {
  return (hour < 12 ? '오전 ' : '오후 ') + (hour % 12 === 0 ? 12 : hour % 12) + ':' + String(minute).padStart(2, '0');
}

/** "11월 21일 (토)" in the device's own logical day. */
export function widgetDate(now: number, timeZone: string, dayStartHour = 0): string {
  const date = logicalToday(timeZone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(now));
  return date.month + '월 ' + date.day + '일 (' + '월화수목금토일'[date.dayOfWeek - 1] + ')';
}

export type UpcomingRow = { kind: 'day'; key: string; label: string; count: number } | ({ kind: 'task' } & WidgetRow);

/** The next seven days after today, one heading per day that has something on it (real tasks + optional repeat previews). */
export function upcomingRows(
  tasks: WidgetTask[], now: number, timeZone: string, next?: NextOccurrence, dayStartHour = 0,
): UpcomingRow[] {
  const nowInstant = Temporal.Instant.fromEpochMilliseconds(now);
  const today = logicalToday(timeZone, dayStartHour, nowInstant);
  const days = new Map<string, { date: Temporal.PlainDate; rows: WidgetRow[] }>();
  // "Ahead" is judged in each task's own zone, as the Today widget does, so no task shows in both.
  const todayIn = (zone: string) => logicalToday(zone, dayStartHour, nowInstant);
  const sorted = [...tasks].sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!) || a.priority - b.priority);
  for (const task of sorted) {
    if (!task.due_at) continue;
    const due = widgetDue(task.due_at, task.timezone);
    if (!due) continue;
    const zoneToday = todayIn(task.timezone);
    const ahead = zoneToday.until(due.toPlainDate()).days;
    if (ahead >= 1 && ahead <= 7) {
      const key = due.toPlainDate().toString();
      const entry = days.get(key) ?? { date: due.toPlainDate(), rows: [] };
      const meta = buildWidgetMeta(task);
      entry.rows.push({
        id: task.id, title: task.title, when: task.all_day ? '' : clock(due.hour, due.minute), overdue: false,
        priority: task.priority, occurrence: task.due_at, completable: true, ...(meta ? { meta } : {}),
      });
      days.set(key, entry);
    }
    if (next && task.recurrence_rule && task.recurrence_mode !== 'completion') {
      const from = zoneToday.add({ days: 1 });
      const to = zoneToday.add({ days: 7 });
      const dueKey = due.toPlainDate().toString();
      const occTask = {
        ...task,
        recurrence_anchor_at: task.recurrence_anchor_at ?? null,
        recurrence_local_time: task.recurrence_local_time ?? null,
      };
      for (const repeatDate of occurrenceDates(occTask, from, to, next, 16)) {
        const key = repeatDate.toString();
        if (key === dueKey) continue;
        const entry = days.get(key) ?? { date: repeatDate, rows: [] };
        const meta = buildWidgetMeta(task, true);
        entry.rows.push({
          id: task.id + '@' + key, title: task.title, when: task.all_day ? '' : clock(due.hour, due.minute), overdue: false,
          priority: task.priority, occurrence: task.due_at, completable: false, ...(meta ? { meta } : {}),
        });
        days.set(key, entry);
      }
    }
  }
  const rows: UpcomingRow[] = [];
  for (const [key, { date, rows: items }] of [...days].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const ahead = today.until(date).days;
    const name = ahead === 1 ? '내일' : ahead === 2 ? '모레' : '월화수목금토일'[date.dayOfWeek - 1] + '요일';
    rows.push({ kind: 'day', key, label: name + ' · ' + date.month + '월 ' + date.day + '일', count: items.length });
    rows.push(...items.map((item) => ({ kind: 'task' as const, ...item })));
  }
  return rows;
}

/** A displayed zero after midnight (or from an old app) is not evidence of an empty date. */
export async function widgetCheckAllowed(
  habit: WidgetHabit, today: { date: string; todayCount: number }, read: () => Promise<HabitLog[]>,
) {
  if (habit.verified && habit.date === today.date) return true;
  const logs = await read().catch(() => undefined);
  if (!logs) return false;
  const log = logs.find(item => item.log_date === today.date);
  return log ? log.status === 'completed' && log.count === today.todayCount : today.todayCount === 0;
}

/** Today's figures for a habit, carried over correctly when the snapshot is from an earlier logical day. */
export function habitToday(
  habit: WidgetHabit, now: number, dayStartHour = 0, startOfWeek: StartOfWeek = 'monday',
): { date: string; todayCount: number; progress: number } {
  const today = logicalToday(habit.timezone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(now));
  if (today.toString() === habit.date) return { date: habit.date, todayCount: habit.todayCount, progress: habit.progress };
  const sameWeek = habit.cadence === 'weekly'
    && periodStart(habit, today.toString(), startOfWeek) === periodStart(habit, habit.date, startOfWeek);
  return { date: today.toString(), todayCount: 0, progress: sameWeek ? habit.progress : 0 };
}

/** The focus timer as the widget shows it: a session past its end counts as finished. */
export function focusState(focus: WidgetFocus | null | undefined, now: number, timeZone: string, dayStartHour = 0) {
  const today = logicalToday(timeZone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(now)).toString();
  const end = focus?.running ? Date.parse(focus.running.startedAt) + focus.running.plannedSeconds * 1000 : 0;
  const running = focus?.running && Number.isSafeInteger(end) && Number.isFinite(new Date(end).getTime()) && end > now ? focus.running : null;
  const endsAt = running ? Temporal.Instant.fromEpochMilliseconds(end)
    .toZonedDateTimeISO(timeZone) : null;
  const sameDay = focus?.date === today;
  return {
    running,
    endsAt: endsAt ? clock(endsAt.hour, endsAt.minute) : null,
    count: sameDay ? focus!.count : 0,
    minutes: sameDay ? Math.round(focus!.seconds / 60) : 0,
  };
}

/** The pause bookkeeping the app keeps for a running session (`FocusSessionMod` without its id). */
export interface FocusPause {
  pausedAt: number | null;
  pausedMs: number;
}

type RunningFocus = NonNullable<WidgetFocus['running']>;

/** A session's own clock at `now`: wall time with every pause taken out, a pause still going included. */
function focusNetNow(pause: FocusPause, now: number): number {
  return (pause.pausedAt ?? now) - pause.pausedMs;
}

/**
 * What to record for a session the widget shows as over (its planned end has passed on the wall clock), or null
 * while it is in fact still running after a pause. A stopwatch that reached its cap is cancelled; a paused session
 * ends where it was paused.
 */
export function staleFocusFinish(
  running: RunningFocus, pause: FocusPause, now: number,
): { status: 'completed' | 'cancelled'; endedAt: number } | null {
  const startedMs = Date.parse(running.startedAt);
  const plannedEnd = startedMs + running.plannedSeconds * 1000;
  if (plannedEnd > now) return null;
  if (running.plannedSeconds === STOPWATCH_MAX_SECONDS) {
    return { status: 'cancelled', endedAt: Math.max(startedMs, Math.min(focusNetNow(pause, now), plannedEnd)) };
  }
  if (pause.pausedAt !== null) {
    const endedAt = Math.max(startedMs, Math.min(focusNetNow(pause, now), plannedEnd));
    return { status: endedAt - startedMs >= MIN_RECORD_SECONDS * 1000 ? 'completed' : 'cancelled', endedAt };
  }
  // Resumed after a pause: its real end is later by the time it stood still.
  if (plannedEnd + pause.pausedMs > now) return null;
  return { status: 'completed', endedAt: plannedEnd };
}

/**
 * What to record when the owner taps 중단 on the focus widget, taking pause state (`FocusSessionMod`) into account.
 * A timed session whose net focused time already reached its planned length counts as completed; otherwise it is
 * cancelled at its net focused end (excluding paused time).
 */
export function stopFocusFinish(
  running: RunningFocus | null | undefined,
  pause: FocusPause,
  now: number,
): { status: 'completed' | 'cancelled'; endedAt: number } {
  if (!running) return { status: 'cancelled', endedAt: now };
  const startedMs = Date.parse(running.startedAt);
  const plannedEnd = startedMs + running.plannedSeconds * 1000;
  const netEnd = Math.max(startedMs + 1000, Math.min(focusNetNow(pause, now), plannedEnd));
  if (running.plannedSeconds !== STOPWATCH_MAX_SECONDS && pause.pausedAt === null && plannedEnd + pause.pausedMs <= now) {
    return { status: 'completed', endedAt: plannedEnd };
  }
  return { status: 'cancelled', endedAt: netEnd };
}

/** Updates cached calendar day counts after a task is completed or rescheduled outside the app. */
export function adjustCalendar(
  calendar: Record<string, number> | undefined,
  previous: Pick<WidgetTask, 'due_at' | 'timezone'> | undefined,
  next: Pick<WidgetTask, 'due_at' | 'timezone' | 'recurrence_rule'> | null,
): Record<string, number> | undefined {
  if (!calendar) return calendar;
  const oldDay = previous?.due_at ? widgetDue(previous.due_at, previous.timezone)?.toPlainDate().toString() : null;
  const newDay = next?.due_at ? widgetDue(next.due_at, next.timezone)?.toPlainDate().toString() : null;
  // A repeating task's future occurrences were already counted in `calendar`; only its finished day leaves.
  const addNew = newDay && newDay !== oldDay && !next?.recurrence_rule;
  if (!oldDay && !addNew) return calendar;
  const updated = { ...calendar };
  if (oldDay && oldDay !== newDay && (updated[oldDay] ?? 0) > 0) {
    if (updated[oldDay] <= 1) delete updated[oldDay];
    else updated[oldDay] -= 1;
  }
  if (addNew) updated[newDay] = (updated[newDay] ?? 0) + 1;
  return updated;
}

export interface CalendarCell { date: string; day: number; today: boolean; count: number; weekend: boolean }

/** A Monday- or Sunday-first month grid for the calendar widget, respecting `dayStartHour`, with empty cells as null. */
export function calendarGrid(
  now: number,
  timeZone: string,
  offset: number,
  counts: Record<string, number>,
  dayStartHour = 0,
  startOfWeek: 'monday' | 'sunday' = 'monday',
): { title: string; weeks: (CalendarCell | null)[][] } {
  const today = logicalToday(timeZone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(now));
  const month = today.toPlainYearMonth().add({ months: offset });
  const first = month.toPlainDate({ day: 1 });
  const leading = startOfWeek === 'sunday' ? first.dayOfWeek % 7 : first.dayOfWeek - 1;
  const cells: (CalendarCell | null)[] = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= month.daysInMonth; day++) {
    const date = month.toPlainDate({ day });
    cells.push({ date: date.toString(), day, today: date.equals(today), count: counts[date.toString()] ?? 0, weekend: date.dayOfWeek >= 6 });
  }
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7));
  return { title: (month.year === today.year ? '' : month.year + '년 ') + month.month + '월', weeks };
}

/** Formats "YYYY-MM-DD" as "11월 26일 (목)" for the Calendar widget's selected-day header. */
export function calendarDateLabel(dateIso: string): string {
  try {
    const date = Temporal.PlainDate.from(dateIso);
    return `${date.month}월 ${date.day}일 (${'월화수목금토일'[date.dayOfWeek - 1]})`;
  } catch {
    return dateIso;
  }
}

function clockForFormat(hour: number, minute: number, timeFormat: '12h' | '24h' = '12h'): string {
  if (timeFormat === '24h') {
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }
  return clock(hour, minute);
}

/** Tasks falling on `dateIso` (including future repeat previews when `nextOccurrenceFn` is supplied). */
export function calendarDateRows(
  tasks: WidgetTask[],
  dateIso: string,
  now: number,
  nextOccurrenceFn?: NextOccurrence,
  timeFormat: '12h' | '24h' = '12h',
  dayStartHour = 0,
): WidgetRow[] {
  let targetDate: Temporal.PlainDate;
  try {
    targetDate = Temporal.PlainDate.from(dateIso);
  } catch {
    return [];
  }
  const nowInstant = Temporal.Instant.fromEpochMilliseconds(now);
  const normalizedIso = targetDate.toString();
  const rows: (WidgetRow & { sort: number; preview: number })[] = [];
  for (const task of tasks) {
    if (!task.due_at) continue;
    const due = widgetDue(task.due_at, task.timezone);
    if (!due) continue;
    const dueKey = due.toPlainDate().toString();
    const timed = !task.all_day;
    const sort = timed ? due.hour * 60 + due.minute : -1;
    if (dueKey === normalizedIso) {
      const today = logicalToday(task.timezone, dayStartHour, nowInstant);
      const overdueDay = Temporal.PlainDate.compare(due.toPlainDate(), today) < 0;
      const overdue = overdueDay || (timed && Date.parse(task.due_at) < now);
      const meta = buildWidgetMeta(task);
      rows.push({
        id: task.id,
        title: task.title,
        when: timed ? clockForFormat(due.hour, due.minute, timeFormat) : '',
        overdue,
        overdueDay,
        priority: task.priority,
        occurrence: task.due_at,
        completable: true,
        ...(meta ? { meta } : {}),
        sort,
        preview: 0,
      });
      continue;
    }
    if (nextOccurrenceFn && task.recurrence_rule && task.recurrence_mode !== 'completion') {
      const occTask = {
        ...task,
        recurrence_anchor_at: task.recurrence_anchor_at ?? null,
        recurrence_local_time: task.recurrence_local_time ?? null,
      };
      const matches = occurrenceDates(occTask, targetDate, targetDate, nextOccurrenceFn)
        .some((d) => d.toString() === normalizedIso);
      if (matches) {
        const meta = buildWidgetMeta(task, true);
        rows.push({
          id: task.id + '@' + normalizedIso,
          title: task.title,
          when: timed ? clockForFormat(due.hour, due.minute, timeFormat) : '',
          overdue: false,
          priority: task.priority,
          occurrence: task.due_at,
          completable: false,
          ...(meta ? { meta } : {}),
          sort,
          preview: 1,
        });
      }
    }
  }
  return rows
    .sort((a, b) => a.sort - b.sort || a.priority - b.priority || a.preview - b.preview)
    .map(({ sort: _sort, preview: _preview, ...row }) => row);
}


/**
 * Sends a widget quick add typed just now. The text is saved first, because Android can end the headless task
 * before a stalled request times out, and it stays saved until the server has it (tags included) or refuses it outright.
 * Every try uses the same task id, so a retry after a lost reply meets a 409 instead of adding a second task.
 * When the text cannot be saved it is still sent, and `send` learns that this is the only try. An acknowledged add whose
 * removal fails is settled by the next retry.
 */
export async function sendSavedFirst<T extends { id: string }>(
  item: T,
  change: (edit: (items: T[]) => T[]) => Promise<void>,
  send: (saved: boolean) => Promise<CaptureOutcome>,
): Promise<CaptureOutcome> {
  const saved = await change((items) => [...items.filter((other) => other.id !== item.id), item]).then(() => true, () => false);
  const outcome = await send(saved);
  if (outcome === 'done' || outcome === 'dropped') {
    await change((items) => items.filter((other) => other.id !== item.id)).catch(() => {});
  }
  return outcome;
}
