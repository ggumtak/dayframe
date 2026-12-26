import { type CaptureOutcome, captureTask, checkpointCapture, drainCaptures, repairCheck, repairNotice, retryable } from './capture';
import { MutationAbortedError } from '@/lib/apiErrors';
import { repeatedOccurrence } from '@/features/tasks/dismissedCompletionsModel';
import { isHiddenTag } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordStorage } from '@/features/sync/storage';
import { requestWidgetUpdate, type WidgetTaskHandler } from 'react-native-android-widget';

import widgetQuickAdd from '../../../modules/widget-quick-add';
import { isOverdue, planOverdueMove, rescheduledOccurrence, rescheduledOverdueFields } from '@/data/overdue';
import {
  completedFocusEnd, defaultFocusPrefs, FOCUS_LIMITS, type FocusPrefs, MIN_RECORD_SECONDS, normalizeFocusPrefs, STOPWATCH_MAX_SECONDS,
} from '@/features/focus/model';
import { EMPTY_SESSION_MOD, type FocusSessionMod, setFocusSessionMod } from '@/features/focus/prefs';
import { type ExtendedFocus, moveFocusEnd, startClosedFocus } from '@/features/focus/extend';
import { releaseFocus } from '@/features/focus/release';
import { endLinkedRest } from '@/features/focus/rest';
import { allDayKinds, dayKindOn, EMPTY_DAY_TYPE_STATE, habitApplies, type HabitDays, parseDayTypeState } from '@/features/dayType/model';
import { nextCheckIn } from '@/features/habits/checkIn';
import { dayTarget, metThrough, periodProgress } from '@/features/habits/goal';
import { habitPriority } from '@/features/habits/priority';
import { habitDisplayOrder, type HabitPlacementInfo } from '@/features/habits/layout';
import { orderByIds } from '@/features/habits/order';
import { habitDayStatus, showsToday } from '@/features/habits/schedule';
import { cancelHabitAlert, cancelOccurrence } from '@/features/reminders/cancel';
import { completeOccurrence } from '@/features/reminders/complete';
import { type AccentId, accentPalette, DEFAULT_ACCENT, parseAccent } from '@/features/settings/palettes';
import { DEFAULT_PERSONAL_PREFS, parsePersonalPrefs, type StartOfWeek, type TimeFormat } from '@/features/settings/prefs';
import { cancelAlert, scheduleAlert } from '@/lib/alerts';
import { ApiFailure, api, accountApi } from '@/lib/api';
import { deviceTimeZone, dueDate, instantFor, logicalDayStart, logicalToday, refreshDeviceTimeZone, sameInstant, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { countByDate } from '@/lib/occurrences';
import { analyzeTask, type Habit, movedOccurrenceSlot, nextOccurrence, type Priority, type Task } from '@/lib/shared';

import {
  adjustCalendar, CALENDAR_RANGE, calendarDateLabel, calendarDateRows, calendarGrid,
  focusState, habitToday, sendSavedFirst, snapshotTasks, staleFocusFinish, stopFocusFinish, todayOverview, todayWidgetItems,
  upcomingRows, widgetCheckAllowed, type WidgetDoneToday, type WidgetFocus, type WidgetHabit, type WidgetSnapshot, type WidgetTask, widgetRows,
} from './items';
import { externalChange, widgetAlerts } from './events';
import { changePendingAdds, type PendingQuickAdd, readPendingAdds, readSnapshot, withTask, writeSnapshot } from './store';
import { ACTIONS, type WidgetName, WIDGETS } from './names';
import { unclaimedCopy } from './unclaimedCopy';
import { calendarWidget, focusWidget, habitsWidget, quickAddWidget, todayWidget, upcomingWidget } from './widgets';

const ACCENT_KEY = 'dayframe-accent';
const FOCUS_PREFS_KEY = 'dayframe-focus-prefs';
const FOCUS_MOD_KEY = 'dayframe-focus-session-mod';
const PERSONAL_PREFS_KEY = 'dayframe-personal-prefs-v1';

function syncOverlayAccent(accent: AccentId): void {
  try {
    const chosen = accentPalette(accent);
    widgetQuickAdd?.setAccentColor(chosen.light.accent, chosen.dark.accent);
  } catch {
    // Safe no-op on web or builds made before the native overlay module was added.
  }
}

export interface WidgetRenderPrefs {
  accent: AccentId;
  focusPresets: readonly number[];
  focusPrimaryMinutes: number;
  startOfWeek: StartOfWeek;
  dayStartHour: number;
  timeFormat: TimeFormat;
}

const DEFAULT_WIDGET_PREFS: WidgetRenderPrefs = {
  accent: DEFAULT_ACCENT,
  focusPresets: [15, 25, 50],
  focusPrimaryMinutes: 25,
  startOfWeek: DEFAULT_PERSONAL_PREFS.startOfWeek,
  dayStartHour: DEFAULT_PERSONAL_PREFS.dayStartHour,
  timeFormat: DEFAULT_PERSONAL_PREFS.timeFormat,
};

function deriveFocusPresets(focusPrefs: FocusPrefs): { presets: number[]; primary: number } {
  const primary = focusPrefs.mode === 'timer' ? focusPrefs.timerMinutes : focusPrefs.focusMinutes;
  if (primary === 25 && focusPrefs.timerMinutes === 25) {
    return { presets: [15, 25, 50], primary: 25 };
  }
  const picked = new Set<number>([primary]);
  const short = Math.max(5, Math.round((primary * 0.6) / 5) * 5);
  const long = Math.min(FOCUS_LIMITS.focus.max, Math.round((primary * 2) / 5) * 5);
  if (short !== primary) picked.add(short);
  if (long !== primary) picked.add(long);
  for (const fallback of [15, 25, 50, 10, 5, 30, 60]) {
    if (picked.size >= 3) break;
    picked.add(fallback);
  }
  return { presets: [...picked].slice(0, 3).sort((a, b) => a - b), primary };
}

async function readWidgetPrefs(): Promise<WidgetRenderPrefs> {
  try {
    const entries = await AsyncStorage.multiGet([ACCENT_KEY, FOCUS_PREFS_KEY, PERSONAL_PREFS_KEY]);
    const stored = Object.fromEntries(entries);
    const accent = parseAccent(stored[ACCENT_KEY]);
    const personal = parsePersonalPrefs(stored[PERSONAL_PREFS_KEY]);
    let focusPrefs = defaultFocusPrefs;
    if (stored[FOCUS_PREFS_KEY]) {
      try {
        focusPrefs = normalizeFocusPrefs(JSON.parse(stored[FOCUS_PREFS_KEY]) as Partial<FocusPrefs>);
      } catch {
        // Ignore malformed focus preferences and keep defaults.
      }
    }
    const { presets, primary } = deriveFocusPresets(focusPrefs);
    return {
      accent,
      focusPresets: presets,
      focusPrimaryMinutes: primary,
      startOfWeek: personal.startOfWeek,
      dayStartHour: personal.dayStartHour,
      timeFormat: personal.timeFormat,
    };
  } catch {
    return DEFAULT_WIDGET_PREFS;
  }
}

function formatWidgetClock(text: string, timeFormat: TimeFormat): string {
  if (timeFormat !== '24h') return text;
  const match = /^(오전|오후) (\d{1,2}):(\d{2})$/.exec(text);
  if (!match) return text;
  const [, period, rawHour, minute] = match;
  let hour = Number(rawHour) % 12;
  if (period === '오후') hour += 12;
  return `${String(hour).padStart(2, '0')}:${minute}`;
}

/** The picture of one widget, drawn from the snapshot at this moment. */
function calendarOffset(value = 0): number {
  return Number.isInteger(value) && value >= -CALENDAR_RANGE.back && value <= CALENDAR_RANGE.ahead ? value : 0;
}

export function drawWidget(name: string, snapshot: WidgetSnapshot, now = Date.now(), prefs: WidgetRenderPrefs = DEFAULT_WIDGET_PREFS) {
  const zone = deviceTimeZone();
  const { signedIn, notice, tasks } = snapshot;
  const { accent, timeFormat, startOfWeek, dayStartHour } = prefs;

  switch (name) {
    case WIDGETS.upcoming: {
      const rows = upcomingRows(tasks, now, zone, nextOccurrence, dayStartHour).map((row) =>
        row.kind === 'task' ? { ...row, when: formatWidgetClock(row.when, timeFormat) } : row);
      return upcomingWidget({ rows, signedIn, stamp: now, notice, accent });
    }
    case WIDGETS.habits:
      return habitsWidget({
        signedIn, notice, accent,
        rows: (Array.isArray(snapshot.habits) ? snapshot.habits : []).flatMap((habit) => {
          if (!habit) return [];
          let today;
          try { today = habitToday(habit, now, dayStartHour, startOfWeek); } catch { return []; }
          const weekly = habit.cadence === 'weekly';
          const label = (weekly ? '이번 주 ' : '') + today.progress + '/' + habit.target_count;
          return [{ id: habit.id, name: habit.name, priority: habitPriority(habit), label, ratio: today.todayCount / dayTarget(habit), date: today.date }];
        }),
      });
    case WIDGETS.focus: {
      const state = focusState(snapshot.focus, now, zone, dayStartHour);
      return focusWidget({
        signedIn, notice, accent,
        running: state.running,
        endsAt: state.endsAt ? formatWidgetClock(state.endsAt, timeFormat) : null,
        count: state.count,
        minutes: state.minutes,
        plannedMinutes: state.running ? Math.round(state.running.plannedSeconds / 60) : null,
        presets: prefs.focusPresets,
        primaryMinutes: prefs.focusPrimaryMinutes,
      });
    }
    case WIDGETS.quickAdd:
      return quickAddWidget({ accent, focusMinutes: prefs.focusPrimaryMinutes, notice, repairId: snapshot.repairs?.[0]?.id });
    case WIDGETS.calendar: {
      const offset = calendarOffset(snapshot.calendarOffset);
      const grid = calendarGrid(now, zone, offset, snapshot.calendar ?? {}, dayStartHour, startOfWeek);
      const selectedDate = snapshot.calendarSelectedDate ?? null;
      const selectedRows = selectedDate
        ? calendarDateRows(tasks, selectedDate, now, nextOccurrence, timeFormat, dayStartHour)
        : undefined;
      return calendarWidget({
        signedIn, ...grid, stamp: now, canBack: offset > -CALENDAR_RANGE.back, canAhead: offset < CALENDAR_RANGE.ahead,
        startOfWeek, accent, notice,
        selectedDate,
        selectedDateLabel: selectedDate ? calendarDateLabel(selectedDate) : null,
        selectedRows,
      });
    }
    default: {
      const rows = widgetRows(tasks, now, dayStartHour).map((row) => ({
        ...row,
        when: formatWidgetClock(row.when, timeFormat),
      }));
      const overview = todayOverview(rows, snapshot.doneToday, now, zone, dayStartHour);
      return todayWidget({
        items: todayWidgetItems(rows),
        subtitle: overview.subtitle,
        progress: overview.ratio,
        doneCount: overview.doneCount,
        signedIn,
        notice,
        accent,
      });
    }
  }
}

/** Redraws every placed widget from a snapshot. Widgets not on the home screen cost nothing. */
export async function redrawWidgets(snapshot?: WidgetSnapshot): Promise<void> {
  const [current, prefs] = await Promise.all([
    snapshot ? Promise.resolve(snapshot) : readSnapshot(),
    readWidgetPrefs(),
  ]);
  syncOverlayAccent(prefs.accent);
  await Promise.all(Object.values(WIDGETS).map((widgetName) =>
    requestWidgetUpdate({ widgetName, renderWidget: () => drawWidget(widgetName, current, Date.now(), prefs) }).catch(() => {})));
}

// Each change reads the newest snapshot only after the one before it is written, so the app's saves and
// the widget's own taps never overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
// Counts what the taps and the app wrote, so a list the server sent before one of them is not put over it (see `fetched`).
let edits = 0;
let signOuts = 0;

function update(change: (snapshot: WidgetSnapshot) => WidgetSnapshot | Promise<WidgetSnapshot>, edit = true): Promise<WidgetSnapshot> {
  const run = queue.then(async () => {
    const next = repairNotice(await change(await readSnapshot()));
    if (edit) edits += 1;
    await writeSnapshot(next);
    await redrawWidgets(next);
    return next;
  });
  queue = run.catch(() => {});
  return run;
}

/** Called by the app whenever its data changes. `null` tasks means signed out. */
export async function saveWidget(
  tasks: Task[] | null,
  extra: {
    habits?: WidgetHabit[];
    focus?: WidgetFocus | null;
    calendar?: Record<string, number>;
    doneToday?: WidgetDoneToday;
    projectName?: (task: { id: string; project_id?: string | null }) => string | undefined;
    subtaskLabel?: (taskId: string) => string | undefined;
  } = {},
): Promise<void> {
  if (!tasks) signOuts++;
  const taskById = tasks && extra.projectName ? new Map(tasks.map((item) => [item.id, item])) : null;
  await update((previous) => (tasks ? {
    signedIn: true,
    tasks: snapshotTasks(tasks, Date.now(), {
      projectName: extra.projectName && taskById
        ? (widgetTask) => {
          const full = taskById.get(widgetTask.id);
          return full ? extra.projectName!(full) : widgetTask.projectName;
        }
        : undefined,
      subtaskLabel: extra.subtaskLabel,
    }),
    doneToday: extra.doneToday ?? previous.doneToday,
    habits: extra.habits ?? previous.habits,
    focus: extra.focus !== undefined ? extra.focus : previous.focus,
    calendar: extra.calendar ?? previous.calendar,
    calendarOffset: previous.calendarOffset,
    calendarSelectedDate: previous.calendarSelectedDate,
    repairs: previous.repairs,
  } : { signedIn: false, tasks: [] }));
}

/** Applies a completion or reschedule made outside the app to the widgets. */
export async function widgetTaskChanged(taskId: string, task: Task | null, completedAt?: string): Promise<void> {
  const prefs = await readWidgetPrefs();
  const completedOnDate = completedAt ? logicalToday(refreshDeviceTimeZone(), prefs.dayStartHour, Temporal.Instant.from(completedAt)).toString() : undefined;
  const snapshot = await update((current) => withTask(current, taskId, task, { completedOnDate }));
  const running = snapshot.focus?.running;
  if (completedAt && running?.taskId === taskId && Date.parse(completedAt) >= Date.parse(running.startedAt)) {
    await completeFocus(running.id, prefs, Date.parse(completedAt));
  } else if (completedAt && !running) {
    await endLinkedRest(taskId, Date.parse(completedAt));
  }
  externalChange();
}

/** Applies a habit check-in made outside the app (the alert's 기록하기) to the habit widget. */
export async function widgetHabitChanged(
  habitId: string, date: string, todayCount: number, progressOf: (startOfWeek: StartOfWeek) => number,
): Promise<void> {
  const progress = progressOf((await readWidgetPrefs()).startOfWeek);
  await update((snapshot) => !Array.isArray(snapshot.habits) ? snapshot : ({
    ...snapshot,
    habits: snapshot.habits.map(habit => habit?.id !== habitId || habit.date > date ? habit
      : { ...habit, date, todayCount, progress, verified: true }),
  }));
  externalChange();
}

/** Taps whose change has not reached the server yet. */
const saving = new Set<Promise<void>>();
async function save(tap: Promise<void>): Promise<void> {
  saving.add(tap);
  try { await tap; } finally { saving.delete(tap); }
}

// Android starts a job for each placed widget, often several in the same update.
type FetchOptions = { habits: boolean; checked?: boolean };
let periodic: { edits: number; options: FetchOptions; result: Promise<WidgetSnapshot> } | undefined;
let fetchNumber = 0;
let lastApplied = 0;

/**
 * Fresh tasks (and optionally habits) from the server, used on periodic updates or when tapping the widget's refresh icon.
 * Asked for after the taps before it are saved, and once more when something changed while the answer was on its way.
 */
async function fetched(snapshot: WidgetSnapshot, options: FetchOptions = { habits: false }, again = true): Promise<WidgetSnapshot> {
  if (!snapshot.signedIn) return snapshot;
  const session = signOuts;
  const request = ++fetchNumber;
  try {
    await Promise.allSettled([...saving]);
    if (session !== signOuts) return readSnapshot();
    await retryPendingQuickAdds().catch(() => {});
    if (session !== signOuts) return readSnapshot();
    const before = edits;
    const planAlerts = await widgetAlerts.beforeFetch?.().catch(() => null);
    const zone = deviceTimeZone();
    const prefs = await readWidgetPrefs();
    const todayDate = logicalToday(zone, prefs.dayStartHour);
    const timeout = <T,>(promise: Promise<T>) => {
      let timer: ReturnType<typeof setTimeout>;
      return Promise.race([
        promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 8000); }),
      ]).finally(() => clearTimeout(timer));
    };
    const [tasks, projects, completions] = await timeout(Promise.all([
      api.openTasks(),
      api.projects().catch(() => null),
      api.completionsSince(logicalDayStart(todayDate, zone, prefs.dayStartHour).toString()).catch(() => null),
    ]));
    const projectMap = new Map(projects?.map((p) => [p.id, p.name]));
    const childCounts = new Map<string, number>();
    for (const item of tasks) {
      if (item.parent_task_id) childCounts.set(item.parent_task_id, (childCounts.get(item.parent_task_id) ?? 0) + 1);
    }
    const month = todayDate.toPlainYearMonth();
    const end = month.add({ months: CALENDAR_RANGE.ahead });
    const calendar = countByDate(tasks, month.subtract({ months: CALENDAR_RANGE.back }).toPlainDate({ day: 1 }),
      end.toPlainDate({ day: end.daysInMonth }), nextOccurrence);

    const readHabits = async (): Promise<WidgetHabit[]> => {
      // The same habits as 오늘 shows: today's kind of day (출근 / 쉬는 날), in the same order.
      const stored = async <T>(key: string, fallback: T): Promise<T> => {
        try {
          const raw = await recordStorage.getItem(key);
          return raw ? (JSON.parse(raw) as T) ?? fallback : fallback;
        } catch {
          return fallback;
        }
      };
      const [habitMeta, rawDayType, habitIds] = await Promise.all([
        stored<Record<string, (HabitPlacementInfo & { priority?: Priority; days?: HabitDays; weekdays?: number[] }) | undefined>>('dayframe-habit-meta-v1', {}),
        recordStorage.getItem('dayframe-day-type-v1').catch(() => null),
        stored<string[]>('dayframe-habit-order-v1', []),
      ]);
      const dayType = rawDayType ? parseDayTypeState(rawDayType) : EMPTY_DAY_TYPE_STATE;
      const activeDayKindIds = allDayKinds(dayType.custom, dayType.hiddenBuiltins).map((opt) => opt.id);
      const allHabits = (await timeout(api.habits())).filter(Boolean);
      const everyHabit = allHabits.filter((h) => !h.archived_at);
      const kindOn = (h: Habit) =>
        dayKindOn(logicalToday(h.timezone, prefs.dayStartHour).toString(), dayType.kinds, dayType.week, dayType.custom, dayType.hiddenBuiltins);
      // Listed as the 습관 tab lists them: by time group, each habit followed by the ones set to start after it.
      const ordered = habitDisplayOrder(
        orderByIds(everyHabit, Array.isArray(habitIds) ? habitIds : []),
        (id) => habitMeta[id],
        allHabits.map((h) => h.id),
      );
      const activeHabits = ordered.filter(h => {
        try { return habitApplies(habitMeta[h.id]?.days, kindOn(h), activeDayKindIds); } catch { return false; }
      });
      const logsList = await timeout(Promise.all(activeHabits.map((h) => api.recentHabitLogs(h.id, 35).catch(() => null))));
      // A habit skipped or rested today, or not set for today's weekday, is off 오늘's list and the widget (schedule.ts).
      return activeHabits.flatMap((habit, idx) => {
        const d = logicalToday(habit.timezone, prefs.dayStartHour).toString();
        const logs = logsList[idx];
        if (!logs) return []; // A failed read cannot supply a zero for the widget's next check-in.
        const log = logs.find((l) => l.log_date === d);
        if (!showsToday(habitDayStatus(habit, habitMeta[habit.id], log, d, kindOn(habit), activeDayKindIds))) return [];
        return [{
          id: habit.id, name: habit.name, priority: habitPriority(habitMeta[habit.id]), cadence: habit.cadence, target_count: habit.target_count,
          timezone: habit.timezone, date: d, verified: logs.length < 35 || logs[logs.length - 1].log_date <= d,
          todayCount: log?.count ?? 0,
          progress: periodProgress(habit, logs, d, prefs.startOfWeek),
        }];
      });
    };
    options.checked = true;
    const freshHabits = options.habits ? await readHabits().catch(() => undefined) : undefined;

    const openById = new Map(tasks.map((task) => [task.id, task]));
    const seen = new Set<string>();
    const met = new Set<string>();
    let doneCount = 0;
    for (const completion of completions ?? []) {
      const open = openById.get(completion.task.id);
      const repeats = !!completion.task.recurrence_rule;
      if (repeats && repeatedOccurrence(met, completion)) continue;
      if (repeats ? !open || sameInstant(open.due_at, completion.occurrence_due_at) : !!open) continue;
      if (!repeats && seen.has(completion.task.id)) continue;
      seen.add(completion.task.id);
      doneCount += 1;
    }
    const doneToday: WidgetDoneToday = { date: todayDate.toString(), count: doneCount };

    const upToDate = () => session === signOuts && edits === before && request >= lastApplied;
    const latest = await update((current) => {
      if (!upToDate()) return current;
      lastApplied = request;
      return {
        ...current,
        notice: null,
        tasks: snapshotTasks(tasks, Date.now(), {
          projectName: (wt) => {
            const full = openById.get(wt.id);
            return full?.project_id ? projectMap.get(full.project_id) : undefined;
          },
          subtaskLabel: (id) => {
            const openCount = childCounts.get(id) ?? 0;
            return openCount > 0 ? `하위 ${openCount}` : undefined;
          },
        }),
        doneToday: completions ? doneToday : current.doneToday,
        calendar,
        ...(freshHabits ? { habits: freshHabits } : {}),
      };
    }, false);
    // A task added or changed elsewhere rings although the app stays closed. Without every answer, no alert is touched.
    if (upToDate() && projects) await planAlerts?.({ tasks, projects, current: upToDate }).catch(() => {});
    if (upToDate()) return latest;
    // A tap came in between: neither the picture nor the alerts may stay as they were before it.
    const newest = await readSnapshot();
    return again && session === signOuts && request >= lastApplied ? await fetched(newest, options, false) : newest;
  } catch {
    return readSnapshot();
  }
}

// Check-ins reach the server in the order they were tapped, so a later count never lands before an earlier one.
let habitWrites: Promise<unknown> = Promise.resolve();
const habitTapSeq = new Map<string, number>();
const habitInFlight = new Map<string, number>();
const habitConfirmed = new Map<string, WidgetHabit>();

async function checkInHabit(id: string): Promise<void> {
  const session = signOuts;
  const prefs = await readWidgetPrefs();
  // The next count is worked out inside the queue from the newest snapshot, so two quick taps make two check-ins.
  const tap: {
    habit?: WidgetHabit;
    after?: WidgetHabit;
    date?: string;
    next?: ReturnType<typeof nextCheckIn>;
    seq?: number;
  } = {};
  await update(async (current) => {
    if (session !== signOuts || !id || !Array.isArray(current.habits)) return current;
    const habit = current.habits.find((item) => item?.id === id);
    if (!habit) return current;
    let today;
    try { today = habitToday(habit, Date.now(), prefs.dayStartHour, prefs.startOfWeek); } catch { return current; }
    if (!await widgetCheckAllowed(habit, today, () => api.habitLogs(id))) {
      return { ...current, notice: '기록을 새로고침한 뒤 다시 시도해 주세요.' };
    }
    const next = nextCheckIn(habit, today.todayCount, today.progress);
    const delta = next.count - today.todayCount;
    const after: WidgetHabit = {
      ...habit,
      date: today.date, verified: true,
      todayCount: next.count,
      progress: Math.max(0, today.progress + delta),
    };
    const seq = (habitTapSeq.get(id) ?? 0) + 1;
    habitTapSeq.set(id, seq);
    const inFlight = habitInFlight.get(id) ?? 0;
    if (inFlight === 0) habitConfirmed.set(id, habit);
    habitInFlight.set(id, inFlight + 1);
    Object.assign(tap, { habit, after, date: today.date, next, seq });
    return {
      ...current, notice: null,
      habits: current.habits.map((item) => (item?.id !== id ? item : after)),
    };
  });
  const { habit, after, date, next, seq } = tap;
  if (!habit || !after || !date || !next || seq === undefined) return;
  const write = habitWrites.then(async () => {
    if (session !== signOuts) return;
    if (next.status === null) await api.deleteHabitLog(id, date);
    else await api.setHabitLog(id, date, { status: next.status, count: next.count });
  });
  habitWrites = write.catch(() => {});
  try {
    await write;
    if (session !== signOuts) return;
    habitConfirmed.set(id, after);
    if (next.count >= dayTarget(habit)) {
      await cancelHabitAlert(id, date, metThrough(habit, after.progress, date, prefs.startOfWeek) ?? date);
    }
    externalChange();
  } catch {
    // Only roll back when this was the latest queued tap; otherwise wait for the newer tap to settle
    // without flickering backwards. Roll back to the last server-confirmed state rather than an unconfirmed tap.
    if (session === signOuts && habitTapSeq.get(id) === seq) {
      const rollback = habitConfirmed.get(id) ?? habit;
      await update((current) => ({
        ...current,
        notice: '연결되지 않아 기록하지 못했습니다',
        habits: current.habits?.map((item) => (item?.id === id ? rollback : item)),
      }));
    }
  } finally {
    const remaining = Math.max(0, (habitInFlight.get(id) ?? 1) - 1);
    if (remaining === 0) {
      habitInFlight.delete(id);
      habitConfirmed.delete(id);
    } else {
      habitInFlight.set(id, remaining);
    }
  }
}

/** The pause and +5분 bookkeeping the app keeps for session `id` (shared through FOCUS_MOD_KEY). */
async function readFocusMod(id: string): Promise<FocusSessionMod | null> {
  const empty: FocusSessionMod = { id, pausedAt: null, pausedMs: 0, extraSeconds: 0 };
  try {
    const raw = await AsyncStorage.getItem(FOCUS_MOD_KEY);
    if (raw === null) return empty;
    const parsed = JSON.parse(raw) as Partial<FocusSessionMod>;
    if (!parsed || parsed.id !== id
      || (parsed.pausedAt != null && !Number.isFinite(parsed.pausedAt))
      || (parsed.pausedMs !== undefined && (!Number.isFinite(parsed.pausedMs) || parsed.pausedMs < 0))) return null;
    return {
      id,
      pausedAt: typeof parsed.pausedAt === 'number' ? parsed.pausedAt : null,
      pausedMs: typeof parsed.pausedMs === 'number' ? parsed.pausedMs : 0,
      extraSeconds: typeof parsed.extraSeconds === 'number' ? parsed.extraSeconds : 0,
    };
  } catch {
    // Without the saved pause we cannot safely change the deadline or record elapsed time.
    return null;
  }
}

/**
 * Records a session whose time ran out (see staleFocusFinish). Only the Focus tab does this on its own, so a
 * session started here would otherwise stay "running" on the server and block the next one.
 * `plannedSeconds` includes any +5분 extensions.
 */
async function closeStale(running: { id: string; startedAt: string; plannedSeconds: number } | null | undefined): Promise<void> {
  if (!running) return;
  const mod = await readFocusMod(running.id);
  if (!mod) throw new Error('Could not read timer state');
  const finish = staleFocusFinish(running, mod, Date.now());
  if (!finish) return;
  await api.finishFocus(running.id, { status: finish.status, ended_at: new Date(finish.endedAt).toISOString() }).catch(() => {});
}

async function startFocus(minutes: number): Promise<void> {
  const session = signOuts;
  const startedAt = new Date().toISOString();
  const id = uuid();
  const going = () => session === signOuts && endedFocus !== id;
  const start = () => api.startFocus({ id, started_at: startedAt, planned_seconds: minutes * 60 });
  try {
    const snapshot = await readSnapshot();
    if (!snapshot.signedIn || !going()) return;
    await closeStale(snapshot.focus?.running);
    if (!going()) return;
    try {
      await start();
    } catch (error) {
      if (!going() || !(error instanceof ApiFailure && error.status === 409)) throw error;
      // Another session is still open on the server: finish it if its time is up, then try once more.
      const open = (await api.focusSessions()).find((session) => session.status === 'running');
      if (!open) throw error;
      const openMod = await readFocusMod(open.id);
      if (!going()) return;
      if (!openMod) throw error;
      const openRunning = {
        id: open.id, startedAt: open.started_at, taskId: open.task_id, habitId: open.habit_id,
        paused: openMod.pausedAt !== null, pausedMs: openMod.pausedMs,
        plannedSeconds: open.planned_seconds + (open.planned_seconds === STOPWATCH_MAX_SECONDS ? 0 : openMod.extraSeconds),
      };
      if (!staleFocusFinish(openRunning, openMod, Date.now())) {
        await update((current) => ({
          ...current, notice: null,
          focus: { ...(current.focus ?? { date: '', count: 0, seconds: 0 }), running: openRunning },
        }));
        return;
      }
      await closeStale(openRunning);
      if (!going()) return;
      await start();
    }
  } catch (error) {
    if (!going()) return;
    await update((current) => ({ ...current, notice: error instanceof ApiFailure ? '시작하지 못했습니다. 앱에서 확인해 주세요' : '연결되지 않아 시작하지 못했습니다' }));
    return;
  }
  if (!going()) return;
  await update((current) => !going() ? current : ({
    ...current, notice: null,
    focus: { ...(current.focus ?? { date: '', count: 0, seconds: 0 }), running: { id, startedAt, plannedSeconds: minutes * 60 } },
  }));
  if (!going()) return;
  setFocusSessionMod(EMPTY_SESSION_MOD);
  await recordStorage.removeItem(FOCUS_MOD_KEY).catch(() => {});
  await startClosedFocus({ id, startedAt, plannedSeconds: minutes * 60, going }).catch(() => {});
  if (!going()) return;
  // A break alert the app scheduled for an earlier round has nothing to announce now.
  await cancelAlert('rest');
  if (!going()) return;
  await scheduleAlert('focus', Date.parse(startedAt) + minutes * 60_000, `집중 ${minutes}분 완료`, `${minutes >= 50 ? 10 : 5}분 쉬어 가세요.`);
  externalChange();
}

/** The session a tap or a notification ended last: a +5분 still on its way must not set anything for it again. */
let endedFocus = '';

async function stopFocus(id: string, prefs: WidgetRenderPrefs): Promise<void> {
  const matched = (await readSnapshot()).focus?.running;
  if (!id || matched?.id !== id) return;
  const pause = await readFocusMod(id);
  if (!pause) return;
  const finish = stopFocusFinish(matched, pause, Date.now());
  try {
    await api.finishFocus(id, { status: finish.status, ended_at: new Date(finish.endedAt).toISOString() });
  } catch {
    await update((current) => ({ ...current, notice: '연결되지 않아 중단하지 못했습니다' }));
    return;
  }
  const zone = deviceTimeZone();
  const today = logicalToday(zone, prefs.dayStartHour).toString();
  const counted = finish.status === 'completed'
    && logicalToday(zone, prefs.dayStartHour, Temporal.Instant.from(matched.startedAt)).toString() === today;
  const addedSeconds = counted ? Math.max(0, (finish.endedAt - Date.parse(matched.startedAt)) / 1000) : 0;
  await update(async (current) => {
    const prev = current.focus;
    if (prev?.running?.id !== id) return current;
    endedFocus = id;
    await Promise.all([cancelAlert('focus'), cancelAlert('rest')]);
    releaseFocus();
    setFocusSessionMod(EMPTY_SESSION_MOD);
    await recordStorage.removeItem(FOCUS_MOD_KEY).catch(() => {});
    const sameDay = prev.date === today;
    return {
      ...current,
      notice: null,
      focus: counted
        ? {
          date: today,
          running: null,
          count: (sameDay ? prev.count : 0) + 1,
          seconds: (sameDay ? prev.seconds : 0) + addedSeconds,
        }
        : { ...prev, running: null },
    };
  });
  externalChange();
}

async function extendFocus(id: string, addSeconds: number, matches: (end: number) => boolean): Promise<ExtendedFocus | null> {
  const session = signOuts;
  const delta = Number.isFinite(addSeconds) && addSeconds > 0 ? Math.round(addSeconds) : 300;
  let extended = null as ExtendedFocus | null;
  // Read and written inside the queue, so a second quick tap adds to the first.
  await update(async (current) => {
    const running = current.focus?.running;
    if (!id || running?.id !== id || running.plannedSeconds === STOPWATCH_MAX_SECONDS) return current;
    const existingMod = await readFocusMod(running.id);
    if (!existingMod) return current;
    const end = Date.parse(running.startedAt) + existingMod.pausedMs + running.plannedSeconds * 1000;
    if (!Number.isFinite(new Date(end + delta * 1000).getTime())) return current;
    if (session !== signOuts || !matches(end) || (existingMod.pausedAt === null && end <= Date.now())) return current;
    const mod: FocusSessionMod = { ...existingMod, extraSeconds: existingMod.extraSeconds + delta };
    try {
      await recordStorage.setItem(FOCUS_MOD_KEY, JSON.stringify(mod));
    } catch {
      return current;
    }
    setFocusSessionMod(mod);
    const plannedSeconds = running.plannedSeconds + delta;
    extended = {
      id: running.id, startedAt: running.startedAt, plannedSeconds, mod, addedMs: delta * 1000,
      linked: running.taskId ? { kind: 'task', id: running.taskId } : running.habitId ? { kind: 'habit', id: running.habitId } : null,
      nameOf: target => (target?.kind === 'task' ? current.tasks.find(task => task.id === target.id)?.title
        : Array.isArray(current.habits) ? current.habits.find(habit => habit?.id === target?.id)?.name : undefined),
      going: () => session === signOuts && endedFocus !== running.id,
    };
    return { ...current, notice: null, focus: { ...current.focus!, running: {
      ...running, plannedSeconds, paused: mod.pausedAt !== null, pausedMs: mod.pausedMs,
    } } };
  });
  return extended;
}

async function completeFocus(id: string, prefs: WidgetRenderPrefs, taskCompletedAt?: number): Promise<void> {
  const running = (await readSnapshot()).focus?.running;
  // A delayed tap must never clear a newer session or its scheduled alerts.
  if (!id || running?.id !== id) return;
  const now = Date.now();
  const mod = await readFocusMod(running.id);
  if (!mod) return;
  const end = completedFocusEnd(running, mod, Math.min(taskCompletedAt ?? now, now));
  const seconds = (end - Date.parse(running.startedAt)) / 1000;
  const counts = seconds >= MIN_RECORD_SECONDS;
  try {
    await api.finishFocus(running.id, { status: counts ? 'completed' : 'cancelled', ended_at: new Date(end).toISOString() });
  } catch (error) {
    if (!(error instanceof ApiFailure && error.status === 409)) {
      await update((current) => ({ ...current, notice: '연결되지 않아 집중을 종료하지 못했습니다' }));
    }
    externalChange();
    return;
  }
  const today = logicalToday(deviceTimeZone(), prefs.dayStartHour).toString();
  const startedToday = logicalToday(deviceTimeZone(), prefs.dayStartHour, Temporal.Instant.from(running.startedAt)).toString() === today;
  await update(async (current) => {
    const prev = current.focus;
    if (prev?.running?.id !== running.id) return current;
    endedFocus = running.id;
    await Promise.all([cancelAlert('focus'), cancelAlert('rest')]);
    releaseFocus();
    setFocusSessionMod(EMPTY_SESSION_MOD);
    await recordStorage.removeItem(FOCUS_MOD_KEY).catch(() => {});
    const sameDay = prev.date === today;
    return { ...current, notice: null, focus: {
      date: today, running: null,
      count: (sameDay ? prev.count : 0) + (counts && startedToday ? 1 : 0),
      seconds: (sameDay ? prev.seconds : 0) + (counts && startedToday ? seconds : 0),
    } };
  });
  externalChange();
}

function resolveQuickAddDate(
  defaultDate: string, zone: string, dayStartHour: number, at: Temporal.Instant,
): { due_at: string | null; all_day: boolean } {
  const todayDate = logicalToday(zone, dayStartHour, at);
  const normalized = defaultDate.trim().toLowerCase();
  if (normalized === 'none') return { due_at: null, all_day: false };
  if (normalized === 'tomorrow') return { due_at: instantFor(todayDate.add({ days: 1 }), null, zone), all_day: true };
  if (normalized === 'evening') return { due_at: instantFor(todayDate, 19 * 60, zone), all_day: false };
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    try {
      return { due_at: instantFor(Temporal.PlainDate.from(normalized), null, zone), all_day: true };
    } catch {
      // Fall back to today on malformed date string.
    }
  }
  return { due_at: instantFor(todayDate, null, zone), all_day: true };
}

const readAccount = () => AsyncStorage.getItem('dayframe-account');
/** Null when signed out, and also when it cannot be read: nothing is sent for an account that is not certain. */
const account = () => readAccount().catch(readAccount).catch(() => null);

async function quickAddTask(data: Record<string, unknown>, prefs: WidgetRenderPrefs, typedBy: string | null): Promise<void> {
  const text = String(data.text ?? '').trim();
  if (!text) return;
  const owner = typedBy === await account() ? typedBy : null;
  const rawPriority = Number(data.priority);
  const item: PendingQuickAdd = {
    ...(owner ? { owner } : {}),
    id: uuid(),
    text,
    defaultDate: String(data.defaultDate ?? 'today').trim(),
    priority: Number.isFinite(rawPriority) ? rawPriority : null,
    at: new Date().toISOString(),
  };
  if (!owner) {
    // Not sent, since nobody is known to have typed it. The app asks on 할 일 whose it is.
    const saved = await changePendingAdds(items => [...items, item], true).then(() => true, () => false);
    await update(current => ({ ...current, notice: saved ? unclaimedCopy.saved : '추가하지 못했습니다' }));
    externalChange();
    return;
  }
  await sendSavedFirst(item, edit => changePendingAdds(edit, true), saved => addQuickTask(item, prefs, true, saved));
}

let retryingAdds: Promise<void> | null = null;

/** Sends the widget quick adds that failed earlier; called before each widget fetch and when the app starts. */
export function retryPendingQuickAdds(): Promise<void> {
  retryingAdds ??= (async () => {
    try {
      let prefs: WidgetRenderPrefs | undefined;
      await drainCaptures(account, readPendingAdds,
        async item => addQuickTask(item, prefs ??= await readWidgetPrefs(), false),
        (owner, ids) => changePendingAdds(items => items.filter(q => q.owner !== owner || !ids.has(q.id))));
    } finally {
      retryingAdds = null;
    }
  })();
  return retryingAdds;
}

/**
 * Creates one quick-add task. A first try (`fresh`) shows the task in the widget at once and takes it back if
 * the server does not accept it; 'retry' means it should be kept and sent again later. An add that could not be `saved`
 * has no later try, so its failure is shown as one.
 */
async function addQuickTask(item: PendingQuickAdd, prefs: WidgetRenderPrefs, fresh: boolean, saved = true): Promise<CaptureOutcome> {
  const { id, text: rawText, defaultDate } = item;
  const { owner } = item;
  if (!owner || owner !== await account()) return 'retry';
  const updateOwned = (change: (current: WidgetSnapshot) => WidgetSnapshot) =>
    update(async current => owner === await account() ? change(current) : current);
  const rawPriority = item.priority ?? Number.NaN;
  const zone = deviceTimeZone();
  let typedAt: Temporal.Instant;
  try { typedAt = Temporal.Instant.from(item.at); } catch { return 'invalid'; }

  let parsed: ReturnType<typeof analyzeTask>['task'] | null = null;
  let hasExplicitPriority = false;
  try {
    const analysis = analyzeTask({ text: rawText, timezone: zone, now: item.at });
    if (analysis.task.title) {
      parsed = analysis.task;
      hasExplicitPriority = analysis.tokens.some((token) => token.kind === 'priority');
    }
  } catch {
    // Fall back to plain title when input has non-schedule text.
  }

  if (parsed?.tags.some(isHiddenTag)) {
    await updateOwned(current => ({ ...current, notice: kindCopy.reserved }));
    return 'dropped';
  }

  // QuickAddOverlayActivity encodes chip urgency as 1 ("보통") .. 4 ("!!!"), inverse of Dayframe's p1..p4.
  const overlayPriority: Priority | null = Number.isInteger(rawPriority) && rawPriority >= 1 && rawPriority <= 4
    ? ((5 - rawPriority) as Priority)
    : null;
  const priority: Priority = hasExplicitPriority && parsed ? parsed.priority : (overlayPriority ?? 4);
  const title = parsed?.title?.trim() || rawText;
  const schedule = parsed?.due_at
    ? { due_at: parsed.due_at, all_day: parsed.all_day }
    : resolveQuickAddDate(defaultDate, zone, prefs.dayStartHour, typedAt);

  const nowIso = new Date().toISOString();
  const optimistic: WidgetTask | null = fresh && schedule.due_at ? {
    id,
    title,
    due_at: schedule.due_at,
    all_day: schedule.all_day,
    timezone: zone,
    priority,
    updated_at: nowIso,
    recurrence_rule: parsed?.recurrence_rule ?? null,
    ...(parsed?.recurrence_mode ? { recurrence_mode: parsed.recurrence_mode } : {}),
    ...(parsed?.recurrence_local_time ? { recurrence_local_time: parsed.recurrence_local_time } : {}),
    ...(parsed?.project ? { projectName: parsed.project } : {}),
  } : null;

  if (optimistic) {
    await updateOwned((current) => {
      const kept = snapshotTasks([{ ...optimistic, completed_at: null }], Date.now());
      return {
        ...current,
        notice: null,
        tasks: [...current.tasks.filter((task) => task.id !== id), ...kept]
          .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!)),
        calendar: adjustCalendar(current.calendar, undefined, optimistic),
      };
    });
  }

  let created: Task | null;
  let tagRefused = false;
  try {
    created = await captureTask(item, {
      title, priority, timezone: zone,
      ...(schedule.due_at ? { due_at: schedule.due_at, all_day: schedule.all_day } : {}),
      ...(parsed?.recurrence_rule ? { recurrence_rule: parsed.recurrence_rule, recurrence_mode: parsed.recurrence_mode } : {}),
      ...(parsed?.recurrence_local_time ? { recurrence_local_time: parsed.recurrence_local_time } : {}),
      ...(parsed?.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
    }, parsed?.project ?? null, parsed?.tags ?? [], accountApi(owner), () => recordStorage.getItem('dayframe-project-meta-v1'),
    async () => !!owner && owner === await account(),
    async () => { if (saved) await changePendingAdds(items => checkpointCapture(items, item), true); },
    async repair => {
      await updateOwned(current => ({ ...current, repairs: [...(current.repairs ?? []).filter(r => r.id !== id), { ...repair, owner }] }));
    }, () => { tagRefused = true; });
  } catch (error) {
    if (error instanceof MutationAbortedError) return 'retry';
    const again = retryable(error);
    if (item.created) {
      if (owner !== await account()) return 'dropped';
      // A link failure is never a reason to undo the created task or lose the remaining tags.
      await updateOwned(current => ({ ...current, notice: kindCopy.tagsPending }));
      externalChange();
      return again ? 'retry' : 'tags';
    }
    if (fresh) {
      await updateOwned((current) => ({
        ...current,
        notice: again && saved ? unclaimedCopy.later : '추가하지 못했습니다',
        tasks: current.tasks.filter((task) => task.id !== id),
        calendar: optimistic ? adjustCalendar(current.calendar, optimistic, null) : current.calendar,
      }));
    }
    return again ? 'retry' : 'dropped';
  }

  if (!created || owner !== await account()) return 'dropped';
  await widgetAlerts.forTask?.(created).catch(() => {});
  const matchedProject = item.project;
  await updateOwned((current) => {
    const nextSnapshot = { ...withTask(current, id, created), notice: tagRefused ? kindCopy.tagRefused : null };
    return matchedProject
      ? { ...nextSnapshot, tasks: nextSnapshot.tasks.map((task) => (task.id === created.id ? { ...task, projectName: matchedProject.name } : task)) }
      : nextSnapshot;
  });
  externalChange();
  return 'done';
}

async function quickAddHabit(data: Record<string, unknown>, prefs: WidgetRenderPrefs, owner: string | null): Promise<void> {
  const name = String(data.name ?? '').trim();
  if (!name) return;
  const failure = '연결되지 않아 추가하지 못했습니다';
  if (!owner || owner !== await account()) {
    await update(current => ({ ...current, notice: failure }));
    return;
  }
  const id = uuid();
  const zone = deviceTimeZone();
  const todayIso = logicalToday(zone, prefs.dayStartHour).toString();
  const optimistic: WidgetHabit = {
    id,
    name,
    cadence: 'daily',
    target_count: 1,
    timezone: zone,
    date: todayIso, verified: true,
    todayCount: 0,
    progress: 0,
  };
  await update(async current => owner !== await account() ? current : ({
    ...current,
    notice: null,
    habits: [...(current.habits ?? []), optimistic],
  }));
  try {
    await accountApi(owner).createHabit({ id, name, cadence: 'daily', target_count: 1, timezone: zone, start_date: todayIso });
    externalChange();
  } catch {
    await update(async current => owner !== await account() ? current : ({
      ...current,
      notice: failure,
      habits: current.habits?.filter((habit) => habit.id !== id),
    }));
  }
}

async function postponeTask(id: string, occurrence: string, prefs: WidgetRenderPrefs): Promise<void> {
  if (!id || !Number.isFinite(Date.parse(occurrence))) return;
  const session = signOuts;
  const before = await readSnapshot();
  const cached = before.tasks.find((task) => task.id === id);
  if (cached && !sameInstant(cached.due_at, occurrence)) return;
  const existing = cached && dueDate(cached) ? cached : undefined;
  const optimisticZone = existing?.timezone ?? deviceTimeZone();
  const optimisticTomorrow = logicalToday(optimisticZone, prefs.dayStartHour).add({ days: 1 });
  const optimisticDueAt = existing?.due_at && !existing.all_day
    ? (() => {
      const dueZdt = Temporal.Instant.from(existing.due_at).toZonedDateTimeISO(optimisticZone);
      return instantFor(optimisticTomorrow, dueZdt.hour * 60 + dueZdt.minute, optimisticZone);
    })()
    : instantFor(optimisticTomorrow, null, optimisticZone);

  const optimisticNext: WidgetTask | null = existing ? { ...existing, due_at: optimisticDueAt } : null;
  if (optimisticNext) {
    await update((current) => session !== signOuts || !current.tasks.some(task => task.id === id && sameInstant(task.due_at, occurrence)) ? current : ({
      ...current,
      notice: null,
      tasks: [...current.tasks.filter((task) => task.id !== id), optimisticNext]
        .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!)),
      calendar: adjustCalendar(current.calendar, existing, optimisticNext),
    }));
  }

  try {
    const task = await api.task(id);
    if (session !== signOuts) return;
    if (task.completed_at || !sameInstant(task.due_at, occurrence)) {
      await cancelOccurrence(id, occurrence);
      if (session !== signOuts) return;
      await update((current) => withTask(current, id, task));
      externalChange();
      return;
    }
    const taskTomorrow = logicalToday(task.timezone, prefs.dayStartHour).add({ days: 1 });
    const nextDueAt = !task.all_day && task.due_at
      ? (() => {
        const dueZdt = Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone);
        return instantFor(taskTomorrow, dueZdt.hour * 60 + dueZdt.minute, task.timezone);
      })()
      : instantFor(taskTomorrow, null, task.timezone);
    const updated = await api.updateTask(
      id,
      task.recurrence_rule && task.due_at
        ? { due_at: nextDueAt, expected_due_at: task.due_at, preserve_recurrence: true }
        : { due_at: nextDueAt, all_day: task.all_day },
    );
    if (session !== signOuts) return;
    await cancelOccurrence(id, occurrence);
    if (session !== signOuts) return;
    await widgetAlerts.forTask?.(updated).catch(() => {});
    if (session !== signOuts) return;
    await update((current) => withTask(current, id, updated));
    externalChange();
  } catch (error) {
    if (session !== signOuts) return;
    if (error instanceof ApiFailure && error.status === 404) {
      await cancelOccurrence(id, occurrence);
      await update((current) => withTask(current, id, null));
      externalChange();
      return;
    }
    await update((current) => session !== signOuts || (existing && !current.tasks.some(task => task.id === id && task.due_at === optimisticDueAt)) ? current : ({
      ...current,
      notice: '연결되지 않아 미루지 못했습니다',
      tasks: existing
        ? [...current.tasks.filter((task) => task.id !== id), existing].sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!))
        : current.tasks,
      calendar: existing && optimisticNext ? adjustCalendar(current.calendar, optimisticNext, existing) : current.calendar,
    }));
  }
}

async function rescheduleOverdueTasks(prefs: WidgetRenderPrefs): Promise<void> {
  const session = signOuts;
  const owner = await account();
  if (!owner || session !== signOuts) return;
  const currentAccount = async () => owner === await account() && session === signOuts;
  const writer = accountApi(owner);
  const moves = new Map<string, { previous: WidgetTask; due: string | null }>();
  const nowMs = Date.now();
  const zone = deviceTimeZone();
  const shift = prefs.dayStartHour;
  const optimistic = await update((current) => {
    if (!current.signedIn || session !== signOuts) return current;
    const plan = planOverdueMove(
      current.tasks.map((task) => ({ ...task, recurrence_local_time: task.recurrence_local_time ?? null })),
      nowMs,
      shift,
      zone,
    );
    const patches = new Map(plan.patches.map((item) => [item.id, item.patch]));
    let calendar = current.calendar;
    const nextTasks = current.tasks.map((task) => {
      const patch = patches.get(task.id);
      let nextTask: WidgetTask | null = null;
      if (patch?.preserve_recurrence) {
        nextTask = {
          ...task,
          due_at: patch.due_at,
          occurrence_at: movedOccurrenceSlot(
            {
              ...task,
              occurrence_at: task.occurrence_at ?? null,
              recurrence_anchor_at: task.recurrence_anchor_at ?? null,
              recurrence_local_time: task.recurrence_local_time ?? null,
            },
            patch.due_at,
          ),
        };
      } else if (patch) {
        nextTask = { ...task, ...patch, ...(patch.all_day && !task.all_day ? { occurrence_at: null } : {}) };
      } else if (plan.useRpc && isOverdue(task, nowMs, shift)) {
        nextTask = task.recurrence_rule
          ? { ...task, due_at: rescheduledOccurrence({ ...task, recurrence_local_time: task.recurrence_local_time ?? null }, nowMs, shift) }
          : { ...task, ...rescheduledOverdueFields(task, nowMs, shift) };
      }
      if (!nextTask) return task;
      moves.set(task.id, { previous: task, due: nextTask.due_at });
      calendar = adjustCalendar(calendar, task, nextTask);
      return nextTask;
    }).sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
    return { ...current, notice: null, tasks: nextTasks, calendar };
  });

  try {
    if (!optimistic.signedIn || !await currentAccount()) return;
    const plan = planOverdueMove(await api.openTasks(), nowMs, shift, zone);
    if (!await currentAccount()) return;
    for (const { id, patch } of plan.patches) {
      if (session !== signOuts) return;
      try {
        await writer.updateTask(id, patch);
      } catch (error) {
        if (!(error instanceof ApiFailure && (error.status === 404 || error.status === 409))) throw error;
      }
    }
    if (session !== signOuts) return;
    if (plan.useRpc) await writer.rescheduleOverdue();
    if (!await currentAccount()) return;
    await fetched(await readSnapshot());
    externalChange();
  } catch {
    await update(async current => {
      if (!await currentAccount()) return current;
      // Undo only the dates still showing this tap. Other tasks may have changed or disappeared.
      let calendar = current.calendar;
      const tasks = current.tasks.map(task => {
        const move = moves.get(task.id);
        if (!move || task.due_at !== move.due || task.updated_at !== move.previous.updated_at) return task;
        const previous = move.previous;
        if (previous.recurrence_rule && previous.recurrence_mode !== 'completion') {
          calendar = adjustCalendar(calendar, undefined, { ...previous, recurrence_rule: null });
        } else calendar = adjustCalendar(calendar, task, previous);
        return previous;
      }).sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
      return { ...current, notice: '연결되지 않아 일정을 옮기지 못했습니다', tasks, calendar };
    });
  }
}

async function completeWidgetTask(id: string, occurrence: string, prefs: WidgetRenderPrefs): Promise<void> {
  if (!id) return;
  const session = signOuts;
  const zone = deviceTimeZone();
  const todayDate = logicalToday(zone, prefs.dayStartHour).toString();
  let previous: WidgetTask | undefined;
  // Persist the optimistic removal inside the serialized update queue so rapid taps on other tasks
  // never read a stale snapshot and flicker this task back onto the widget.
  await update((current) => {
    previous = current.tasks.find((task) => task.id === id);
    if (!previous) return current;
    return {
      ...current,
      notice: null,
      tasks: current.tasks.filter((task) => task.id !== id),
      calendar: adjustCalendar(current.calendar, previous, null),
      doneToday: {
        date: todayDate,
        count: (current.doneToday?.date === todayDate ? current.doneToday.count : 0) + 1,
      },
    };
  });
  if (!previous) return;
  const removed = previous;

  const outcome = await completeOccurrence(id, occurrence, () => session === signOuts);
  if (session !== signOuts) return;
  if (outcome.status === 'failed') {
    // Roll back only this task so concurrent completions of other tasks remain intact.
    await update((current) => {
      const exists = current.tasks.some((task) => task.id === id);
      const restoredTasks = exists
        ? current.tasks
        : [...current.tasks, removed].sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
      const doneToday = current.doneToday?.date === todayDate && current.doneToday.count > 0
        ? { date: todayDate, count: current.doneToday.count - 1 }
        : current.doneToday;
      return {
        ...current,
        notice: '연결되지 않아 완료하지 못했습니다',
        tasks: restoredTasks,
        calendar: exists ? current.calendar : adjustCalendar(current.calendar, undefined, removed),
        ...(doneToday ? { doneToday } : {}),
      };
    });
    return;
  }

  const completedAt = outcome.status === 'done' ? outcome.completedAt : undefined;
  const completedDate = completedAt
    ? logicalToday(zone, prefs.dayStartHour, Temporal.Instant.from(completedAt)).toString()
    : undefined;
  const snapshot = await update((current) => {
    const active = outcome.task && !outcome.task.completed_at ? {
      ...outcome.task,
      ...(removed.projectName ? { projectName: removed.projectName } : {}),
      ...(removed.subtaskLabel ? { subtaskLabel: removed.subtaskLabel } : {}),
    } : null;
    const nextItems = active ? snapshotTasks([active], Date.now()) : [];
    const tasks = nextItems.length
      ? [...current.tasks.filter((task) => task.id !== id), ...nextItems].sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!))
      : current.tasks;
    let doneToday = current.doneToday;
    if (outcome.status === 'gone' && doneToday?.date === todayDate && doneToday.count > 0) {
      doneToday = { date: todayDate, count: doneToday.count - 1 };
    } else if (completedDate && completedDate !== todayDate) {
      doneToday = { date: completedDate, count: (doneToday?.date === completedDate ? doneToday.count : 0) + 1 };
    }
    return {
      ...current,
      notice: null,
      tasks,
      calendar: active ? adjustCalendar(current.calendar, undefined, active) : current.calendar,
      ...(doneToday ? { doneToday } : {}),
    };
  });

  const running = snapshot.focus?.running;
  if (completedAt && running?.taskId === id && Date.parse(completedAt) >= Date.parse(running.startedAt)) {
    await completeFocus(running.id, prefs, Date.parse(completedAt));
  } else if (completedAt && !running) {
    await endLinkedRest(id, Date.parse(completedAt));
  }
  await cancelOccurrence(id, occurrence);
  if (session !== signOuts) return;
  // A repeat counted from its completion has only now a next date.
  if (outcome.status === 'done' && outcome.task?.recurrence_mode === 'completion') await widgetAlerts.forTask?.(outcome.task).catch(() => {});
  externalChange();
}

export const widgetTaskHandler: WidgetTaskHandler = async ({ widgetInfo, widgetAction, clickAction, clickActionData, renderWidget }) => {
  if (widgetAction === 'WIDGET_DELETED' || !widgetInfo?.widgetName) return;
  // A headless job can reuse a runtime that has not resumed since the time zone changed.
  refreshDeviceTimeZone();
  const name = widgetInfo.widgetName as WidgetName;
  const data = clickActionData ?? {};
  const captureOwner = clickAction === ACTIONS.quickAdd || clickAction === ACTIONS.quickAddHabit || clickAction === ACTIONS.repairKind
    ? await account() : null;
  const prefs = await readWidgetPrefs();
  if (widgetAction === 'WIDGET_CLICK') {
    if (clickAction === ACTIONS.complete) {
      await save(completeWidgetTask(String(data.id ?? ''), String(data.occurrence ?? ''), prefs));
    } else if (clickAction === ACTIONS.habit) await save(checkInHabit(String(data.id ?? '')));
    else if (clickAction === ACTIONS.startFocus) {
      const rawMinutes = Number(data.minutes);
      const validMinutes = Number.isFinite(rawMinutes)
        && rawMinutes >= FOCUS_LIMITS.focus.min
        && rawMinutes <= FOCUS_LIMITS.focus.max
        ? Math.round(rawMinutes)
        : prefs.focusPrimaryMinutes;
      const { widgetStart } = await import('../meditation/transport');
      const problem = await widgetStart(async () => {
        const { auth } = await import('../../lib/auth');
        return (await auth.getSession()).data.session?.user.id;
      }, () => startFocus(validMinutes));
      if (problem) await update((current) => ({ ...current,
        notice: problem === 'offline' ? '연결되지 않아 시작하지 못했습니다' : '시작하지 못했습니다. 앱에서 확인해 주세요' }));
    } else if (clickAction === ACTIONS.stopFocus) await stopFocus(String(data.id ?? ''), prefs);
    else if (clickAction === ACTIONS.extendFocus) {
      const id = String(data.id ?? '');
      if (id) await moveFocusEnd(matches => extendFocus(id, Number(data.addSeconds) || 300, matches));
    } else if (clickAction === ACTIONS.completeFocus) {
      await completeFocus(String(data.id ?? ''), prefs);
    } else if (clickAction === ACTIONS.repairKind) {
      const id = String(data.id ?? '');
      const owner = captureOwner;
      const guard = async () => {
        if (!owner || owner !== await account()) throw new MutationAbortedError();
      };
      if (owner && (await readSnapshot()).repairs?.some(r => r.id === id && r.owner === owner)) {
        try {
          await repairCheck(accountApi(owner), id, guard);
          await update(current => ({ ...current, notice: null, repairs: current.repairs?.filter(r => r.id !== id) }));
          externalChange();
        } catch { /* Preserve the explicit repair action until the link is confirmed. */ }
      }
    } else if (clickAction === ACTIONS.quickAdd) {
      await save(quickAddTask(data, prefs, captureOwner));
    } else if (clickAction === ACTIONS.quickAddHabit) {
      await save(quickAddHabit(data, prefs, captureOwner));
    } else if (clickAction === ACTIONS.postpone) {
      await save(postponeTask(String(data.id ?? ''), String(data.occurrence ?? ''), prefs));
    } else if (clickAction === ACTIONS.rescheduleOverdue) {
      await rescheduleOverdueTasks(prefs);
    } else if (clickAction === ACTIONS.calendarSelect) {
      const date = String(data.date ?? '').trim();
      if (date) {
        await update((current) => ({
          ...current,
          calendarSelectedDate: current.calendarSelectedDate === date ? null : date,
        }), false);
      }
    } else if (clickAction === ACTIONS.calendarMove) {
      const by = Number(data.by);
      if (by === -1 || by === 0 || by === 1) await update((current) => ({
        ...current,
        calendarOffset: by === 0 ? 0 : Math.max(-CALENDAR_RANGE.back, Math.min(CALENDAR_RANGE.ahead, calendarOffset(current.calendarOffset) + by)),
        calendarSelectedDate: by === 0 ? current.calendarSelectedDate : null,
      }), false);
    } else if (clickAction === ACTIONS.refresh) {
      const refreshed = await fetched(await readSnapshot(), { habits: true });
      externalChange();
      renderWidget(drawWidget(name, refreshed, Date.now(), prefs));
      return;
    }
    renderWidget(drawWidget(name, await readSnapshot(), Date.now(), prefs));
    return;
  }
  let snapshot = await readSnapshot();
  renderWidget(drawWidget(name, snapshot, Date.now(), prefs));
  if ((widgetAction === 'WIDGET_UPDATE' || widgetAction === 'WIDGET_ADDED')
    && (name === WIDGETS.today || name === WIDGETS.upcoming || name === WIDGETS.calendar || name === WIDGETS.habits)) {
    const habits = name === WIDGETS.habits;
    if (!periodic || periodic.edits !== edits || (habits && periodic.options.checked && !periodic.options.habits)) {
      const options = { habits };
      const result = fetched(snapshot, options).finally(() => {
        if (periodic?.result === result) periodic = undefined;
      });
      periodic = { edits, options, result };
    } else if (habits) {
      periodic.options.habits = true;
    }
    snapshot = await periodic.result;
    renderWidget(drawWidget(name, snapshot, Date.now(), prefs));
  }
};
