import { focusManager, onlineManager, useQueries } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';

import { invalidateAppQueries, queryClient } from '@/data/client';
import { useFocusSessions } from '@/data/focus';
import { keys } from '@/data/keys';
import { periodProgress, useHabits } from '@/data/habits';
import type { DayKind } from '@/features/dayType/model';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder } from '@/features/habits/layout';
import { type HabitDayStatus, habitDayStatus, type HabitSchedule, scheduledOn, showsToday } from '@/features/habits/schedule';
import { useDoneToday, useProjects, useSubtaskProgress, useTaskIndex, useTasks } from '@/data/tasks';
import { type FocusSessionMod, STOPWATCH_MAX_SECONDS, useFocusSessionMod } from '@/features/focus/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { onExternalChange } from '@/features/widget/events';
import { CALENDAR_RANGE, type WidgetDoneToday, type WidgetFocus, type WidgetHabit } from '@/features/widget/items';
import { retryPendingQuickAdds, saveWidget } from '@/features/widget/render';
import { api } from '@/lib/api';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, logicalToday, Temporal, weekStart } from '@/lib/dates';
import { countByDate } from '@/lib/occurrences';
import { type Habit, type HabitLog, nextOccurrence, type Task } from '@/lib/shared';

import { type HabitReminderInfo, listenForReminders, requestReminderPermission, syncReminders } from './notify';
import { useFinishPendingDeletes } from '@/features/tasks/pendingDeletes';

import { useReminderOverrides, useReminderOverridesReady } from './overrides';
import { useReminderSettings } from './settings';

type AlertHabit = WidgetHabit & { status: HabitDayStatus; offDates: string[] };

/** The coming logical days (today and the week after, as far as alerts are planned) a habit is not for. */
function offDates(habit: Habit, schedule: HabitSchedule | undefined, today: string, kindOf: (date: string) => DayKind): string[] {
  const first = Temporal.PlainDate.from(today);
  return Array.from({ length: 8 }, (_, offset) => first.add({ days: offset }).toString())
    .filter((date) => !scheduledOn(habit, schedule, date, kindOf(date)));
}

// The widget counts by the same logical day as the app (a day that starts at `dayStartHour`).
function habitFigures(habit: Habit, logs: HabitLog[], dayStartHour: number, nowInstant: Temporal.Instant): WidgetHabit {
  const date = logicalToday(habit.timezone, dayStartHour, nowInstant).toString();
  return {
    id: habit.id, name: habit.name, cadence: habit.cadence, target_count: habit.target_count, timezone: habit.timezone, date,
    todayCount: logs.find((log) => log.log_date === date)?.count ?? 0, progress: periodProgress(habit, logs, date),
  };
}

function focusFigures(
  sessions: { id: string; status: string; started_at: string; ended_at: string | null; planned_seconds: number; task_id: string | null }[],
  dayStartHour: number,
  mod: FocusSessionMod,
  nowInstant: Temporal.Instant,
): WidgetFocus {
  const zone = deviceTimeZone();
  const date = logicalToday(zone, dayStartHour, nowInstant).toString();
  const running = sessions.find((session) => session.status === 'running');
  const done = sessions.filter((session) => session.status === 'completed' && session.ended_at
    && logicalToday(zone, dayStartHour, Temporal.Instant.from(session.started_at)).toString() === date);
  return {
    date, count: done.length,
    seconds: done.reduce((sum, session) => sum + (Date.parse(session.ended_at!) - Date.parse(session.started_at)) / 1000, 0),
    // The widget's planned length includes +5분 extensions, as the Focus tab's does.
    running: running ? {
      id: running.id, startedAt: running.started_at, taskId: running.task_id,
      plannedSeconds: running.planned_seconds
        + (mod.id === running.id && running.planned_seconds !== STOPWATCH_MAX_SECONDS ? mod.extraSeconds : 0),
    } : null,
  };
}

/**
 * Keeps what lives outside the app in step with its data while someone is signed in: the alerts the system
 * holds and the home-screen widgets. Renders nothing.
 */
export function BackgroundSync() {
  // Deletes an earlier run left waiting behind an undo toast are finished now (tasks/pendingDeletes).
  useFinishPendingDeletes();
  const minute = useMinute();
  const nowInstant = useMemo(() => Temporal.Instant.fromEpochMilliseconds(minute * 60_000), [minute]);
  const { tasks, children } = useTaskIndex();
  // Nothing is synced until the task list has really loaded; an empty list would withdraw every alert.
  const loaded = useTasks().data !== undefined;
  const { data: projects } = useProjects();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const doneTodayItems = useDoneToday();
  const settings = useReminderSettings();
  const overrides = useReminderOverrides();
  // Alerts are planned only from the saved timing: from the empty default before it is read, a cold start would
  // schedule every task's alert at the default lead.
  const overridesReady = useReminderOverridesReady();
  const { data: allHabits } = useHabits();
  const habitMeta = useHabitMetaMap();
  // The widget lists them as the 습관 tab does: by time group, each habit followed by the ones set to start after it.
  const habits = useMemo(() => habitDisplayOrder(
    (allHabits ?? []).filter((habit) => !habit.archived_at), (id) => habitMeta[id], (allHabits ?? []).map((habit) => habit.id),
  ), [allHabits, habitMeta]);
  const habitLogs = useQueries({
    queries: habits.map((habit) => ({ queryKey: keys.habitLogs(habit.id), queryFn: () => api.habitLogs(habit.id) })),
  });
  const { data: sessions } = useFocusSessions();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const focusMod = useFocusSessionMod();

  const dayState = dayTypes.useValue();
  const kindOf = kindOfDate(dayState);
  const habitsReady = allHabits !== undefined && habitLogs.every((query) => query.data !== undefined);
  // Every habit feeds the alerts (they plan the coming days too); the widget lists the ones 오늘 lists (schedule.ts).
  const alertHabits: AlertHabit[] | undefined = habitsReady ? habits.map((habit, index) => {
    const logs = habitLogs[index].data!;
    const figures = habitFigures(habit, logs, dayStartHour, nowInstant);
    const log = logs.find((item) => item.log_date === figures.date);
    return {
      ...figures, status: habitDayStatus(habit, habitMeta[habit.id], log, figures.date, kindOf(figures.date)),
      offDates: offDates(habit, habitMeta[habit.id], figures.date, kindOf),
    };
  }) : undefined;
  const widgetHabits = alertHabits?.filter((habit) => showsToday(habit.status)).map(({ status: _status, offDates: _off, ...figures }) => figures);
  const widgetFocus = sessions ? focusFigures(sessions, dayStartHour, focusMod, nowInstant) : undefined;
  const todayKey = logicalToday(deviceTimeZone(), dayStartHour, nowInstant).toString();
  const doneToday: WidgetDoneToday = { date: todayKey, count: doneTodayItems.length };

  const signature = JSON.stringify([
    tasks.map((task) => [
      task.id, task.updated_at, task.title, task.priority, task.project_id, task.parent_task_id,
      task.due_at, task.all_day, task.timezone, task.recurrence_rule, task.recurrence_mode,
      task.recurrence_anchor_at, task.recurrence_local_time, task.occurrence_at,
    ]),
    [...subtaskProgress].map(([id, p]) => [id, p.completed, p.total]),
    projects?.map((project) => [project.id, project.name]),
    doneToday.date, doneToday.count,
    settings, overrides, alertHabits, widgetFocus, todayKey, dayStartHour, timeFormat,
  ]);
  const latest = useRef({
    tasks, children, subtaskProgress, projects, doneToday, settings, overrides, widgetHabits, alertHabits, widgetFocus, dayStartHour, timeFormat,
  });
  useEffect(() => {
    latest.current = {
      tasks, children, subtaskProgress, projects, doneToday, settings, overrides, widgetHabits, alertHabits, widgetFocus, dayStartHour, timeFormat,
    };
  });

  useEffect(() => {
    if (!loaded || !overridesReady) return;
    const timer = setTimeout(() => {
      const {
        tasks: list, children: kids, subtaskProgress: progressMap, projects: groups, doneToday: doneInfo,
        settings: options, overrides: own, widgetHabits: habitRows, alertHabits: alertRows, widgetFocus: focus,
        dayStartHour: dayStart, timeFormat: fmt,
      } = latest.current;
      const names = new Map((groups ?? []).map((project) => [project.id, project.name]));
      const month = Temporal.PlainDate.from(doneInfo.date).toPlainYearMonth();
      const end = month.add({ months: CALENDAR_RANGE.ahead });
      const calendar = countByDate(list, month.subtract({ months: CALENDAR_RANGE.back }).toPlainDate({ day: 1 }),
        end.toPlainDate({ day: end.daysInMonth }), nextOccurrence);
      void saveWidget(list, {
        habits: habitRows,
        focus,
        calendar,
        doneToday: doneInfo,
        projectName: (task) => (task.project_id ? names.get(task.project_id) : undefined),
        subtaskLabel: (taskId) => {
          const p = progressMap.get(taskId);
          if (!p || p.total === 0) return undefined;
          return p.completed > 0 ? `${p.completed}/${p.total}` : `하위 ${p.open}`;
        },
      });

      const habitAlerts: HabitReminderInfo[] | undefined = alertRows?.flatMap((habit) => {
        const time = own.habits[habit.id];
        if (!time) return [];
        const weekly = habit.cadence === 'weekly';
        const day = Temporal.PlainDate.from(habit.date);
        const met = habit.progress >= habit.target_count;
        return [{
          id: habit.id, name: habit.name, time, timezone: habit.timezone,
          // A habit skipped or rested today has no alert left today; a met goal covers its day or its week.
          doneThrough: met ? (weekly ? weekStart(day).add({ days: 6 }).toString() : habit.date)
            : habit.status === 'excused' ? habit.date : null,
          dayStartHour: dayStart, offDates: habit.offDates,
          progress: (weekly ? '이번 주 ' : '오늘 ') + habit.progress + '/' + habit.target_count + '회 · 눌러서 기록',
        }];
      });
      void syncReminders(list, options, {
        projectName: (task: Task) => (task.project_id ? names.get(task.project_id) : undefined),
        openSubtasks: (task: Task) => kids.get(task.id)?.length ?? 0,
      }, { overrides: own, habits: habitAlerts, timeFormat: fmt });
    }, 800);
    return () => clearTimeout(timer);
  }, [loaded, overridesReady, signature]);

  // Widget quick adds that could not reach the server are sent once the app has a signed-in task list.
  useEffect(() => {
    if (loaded) void retryPendingQuickAdds();
  }, [loaded]);

  useEffect(() => {
    if (settings.enabled) void requestReminderPermission();
  }, [settings.enabled]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!focusManager.isFocused() || !onlineManager.isOnline() || queryClient.isMutating()) return;
      void queryClient.refetchQueries({
        type: 'active', stale: true, predicate: query => query.queryKey[0] !== keys.update[0],
      }, { cancelRefetch: false });
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => onExternalChange(() => void invalidateAppQueries()), []);

  useEffect(() => listenForReminders(
    (target) => {
      if ('today' in target) router.navigate('/');
      else if ('taskId' in target) router.push({ pathname: '/task/[id]', params: { id: target.taskId } });
      else router.push({ pathname: '/habit/[id]', params: { id: target.habitId } });
    },
    () => void invalidateAppQueries(),
  ), []);

  return null;
}
