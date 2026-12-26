import { focusManager, onlineManager, useQueries, type UseQueryResult } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { invalidateAppQueries, queryClient } from '@/data/client';
import { useFocusSessions } from '@/data/focus';
import { keys } from '@/data/keys';
import { habitHistory, periodProgress, useHabits } from '@/data/habits';
import { type DayKind, dayKindOn, shiftDate } from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import { useRewriteStatus } from '@/features/diary/rewriteStore';
import { metThrough } from '@/features/habits/goal';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { usePlanningBoundIds } from '@/features/planning/usePlanningRoles';
import { habitPriority } from '@/features/habits/priority';
import { habitDisplayOrder } from '@/features/habits/layout';
import { habitDayStatus, type HabitSchedule, scheduledOn, showsToday } from '@/features/habits/schedule';
import { useDoneToday, useProjects, useTaskIndex, useTasks } from '@/data/tasks';
import { type FocusSessionMod, STOPWATCH_MAX_SECONDS, useFocusSessionMod } from '@/features/focus/prefs';
import type { StartOfWeek } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { onExternalChange } from '@/features/widget/events';
import { CALENDAR_RANGE, type WidgetDoneToday, type WidgetFocus, type WidgetHabit } from '@/features/widget/items';
import { retryPendingQuickAdds, saveWidget } from '@/features/widget/render';
import { api } from '@/lib/api';
import { useHabitDates, useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, logicalDayStart, refreshDeviceTimeZone, Temporal } from '@/lib/dates';
import { countByDate } from '@/lib/occurrences';
import { type Habit, type HabitLog, nextOccurrence, type Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { alertsAllowedSincePlan, alertsHeldForFetch, type HabitReminderInfo, listenForReminders, requestReminderPermission, syncReminders } from './notify';
import { useFinishPendingDeletes } from '@/features/tasks/pendingDeletes';

import { loadReminderOverrides, useReminderOverrides, useReminderOverridesReady } from './overrides';
import { useReminderSettings } from './settings';

const combineHabitLogData = (results: UseQueryResult<HabitLog[], Error>[]) =>
  results.map(result => result.isSuccess && !result.failureCount ? result.data : undefined);

/** The coming logical days (today and the week after, as far as alerts are planned) a habit is not for. */
function offDates(habit: Habit, schedule: HabitSchedule | undefined, today: string, kindOf: (date: string) => DayKind): string[] {
  const result: string[] = [];
  for (let offset = 0; offset < 8; offset += 1) {
    const date = shiftDate(today, offset);
    if (!scheduledOn(habit, schedule, date, kindOf(date))) result.push(date);
  }
  return result;
}

// The widget counts by the same logical day as the app (a day that starts at `dayStartHour`).
function habitFigures(
  habit: Habit, logs: HabitLog[], date: string, todayLog: HabitLog | undefined, startOfWeek: StartOfWeek,
): WidgetHabit {
  return {
    id: habit.id, name: habit.name, cadence: habit.cadence, target_count: habit.target_count, timezone: habit.timezone, date,
    verified: !!habitHistory(habit.id, date), todayCount: todayLog?.count ?? 0,
    progress: periodProgress(habit, logs, date, startOfWeek),
  };
}

function focusFigures(
  sessions: { id: string; status: string; started_at: string; ended_at: string | null; planned_seconds: number; task_id: string | null; habit_id: string | null }[],
  dayStartHour: number,
  mod: FocusSessionMod,
  todayKey: string,
  zone: string,
): WidgetFocus {
  const todayDate = Temporal.PlainDate.from(todayKey);
  const windowStartMs = logicalDayStart(todayDate, zone, dayStartHour).epochMilliseconds;
  const windowEndMs = logicalDayStart(todayDate.add({ days: 1 }), zone, dayStartHour).epochMilliseconds;
  let running: (typeof sessions)[number] | undefined;
  let count = 0;
  let seconds = 0;
  // Pre-filter by today's exact epoch-ms logical day window instead of calling Temporal toZonedDateTimeISO per session.
  for (const session of sessions) {
    if (!running && session.status === 'running') running = session;
    if (session.status !== 'completed' || !session.ended_at) continue;
    const startMs = Date.parse(session.started_at);
    if (!Number.isFinite(startMs) || startMs < windowStartMs || startMs >= windowEndMs) continue;
    const endMs = Date.parse(session.ended_at);
    if (!Number.isFinite(endMs)) continue;
    count += 1;
    seconds += (endMs - startMs) / 1000;
  }
  return {
    date: todayKey,
    count,
    seconds,
    // The widget's planned length includes +5분 extensions, as the Focus tab's does.
    running: running ? {
      id: running.id, startedAt: running.started_at, taskId: running.task_id, habitId: running.habit_id,
      paused: mod.id === running.id && mod.pausedAt !== null,
      pausedMs: mod.id === running.id ? mod.pausedMs : 0,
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
  const { dayStartHour, startOfWeek, timeFormat } = usePersonalPrefs();
  const deviceZone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(dayStartHour, deviceZone);
  const { tasks, children } = useTaskIndex();
  // An empty list would withdraw every task alert. Keep that part of the plan untouched until loaded.
  const loaded = useTasks().data !== undefined;
  const { data: projects } = useProjects();
  const doneTodayItems = useDoneToday();

  // Passively read completedTasks if already cached (avoids forcing a 5,000-row completed-tasks fetch at app root).
  const cachedCompleted = queryClient.getQueryData<Task[]>(keys.completedTasks);
  const subtaskProgress = useMemo(() => {
    const completedCounts = new Map<string, number>();
    if (cachedCompleted) {
      for (const task of cachedCompleted) {
        if (!task.parent_task_id) continue;
        completedCounts.set(task.parent_task_id, (completedCounts.get(task.parent_task_id) ?? 0) + 1);
      }
    }
    const progress = new Map<string, { open: number; completed: number; total: number }>();
    for (const [parentId, list] of children) {
      const openCount = list.length;
      const doneCount = completedCounts.get(parentId) ?? 0;
      const total = openCount + doneCount;
      if (total > 0) progress.set(parentId, { open: openCount, completed: doneCount, total });
    }
    for (const [parentId, doneCount] of completedCounts) {
      if (progress.has(parentId) || doneCount <= 0) continue;
      progress.set(parentId, { open: 0, completed: doneCount, total: doneCount });
    }
    return progress;
  }, [children, cachedCompleted]);

  const settings = useReminderSettings();
  const overrides = useReminderOverrides();
  // Alerts are planned only from the saved timing: from the empty default before it is read, a cold start would
  // schedule every task's alert at the default lead.
  const overridesReady = useReminderOverridesReady();
  const rewrite = useRewriteStatus(todayKey);
  const rewriteDoneOn = rewrite === 'loading' ? undefined : rewrite === 'done' ? todayKey : null;
  const hasRewriteSetting = overrides.rewriteTime !== undefined && rewriteDoneOn !== undefined;
  const [refreshAlerts, setRefreshAlerts] = useState(0);
  const retryAlerts = useRef(false);
  useEffect(() => {
    // Recheck when returning from Android's permission question or settings.
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      if (!overridesReady) void loadReminderOverrides();
      if (refreshDeviceTimeZone() !== deviceZone || overrides.rewriteTime || retryAlerts.current) setRefreshAlerts(n => n + 1);
      else void alertsAllowedSincePlan().then(allowed => { if (allowed) setRefreshAlerts(n => n + 1); });
    });
    return () => sub.remove();
  }, [deviceZone, overrides.rewriteTime, overridesReady]);
  const { data: allHabits } = useHabits();
  const habitMeta = useHabitMetaMap();
  // The widget lists them as the 습관 tab does: by time group, each habit followed by the ones set to start after it.
  const habits = useMemo(() => habitDisplayOrder(
    (allHabits ?? []).filter((habit) => {
      if (habit.archived_at) return false;
      try { Temporal.Now.instant().toZonedDateTimeISO(habit.timezone); return true; } catch { return false; }
    }), (id) => habitMeta[id], (allHabits ?? []).map((habit) => habit.id),
  ), [allHabits, habitMeta]);
  const habitLogQueries = useMemo(
    () => habits.map((habit) => ({ queryKey: keys.habitLogs(habit.id), queryFn: () => api.habitLogs(habit.id) })),
    [habits],
  );
  const habitLogs = useQueries({ queries: habitLogQueries, combine: combineHabitLogData });
  const { data: sessions } = useFocusSessions();
  const focusMod = useFocusSessionMod();

  const dayState = dayTypes.useValue();
  const kindOf = useMemo(
    () => (isoDate: string) =>
      dayKindOn(isoDate, dayState.kinds, dayState.week, dayState.custom, dayState.hiddenBuiltins),
    [dayState],
  );
  const habitsReady = allHabits !== undefined && habitLogs.every((logs) => logs !== undefined);
  const habitDates = useHabitDates(habits, dayStartHour);
  // Like 오늘, the widget leaves the planning habits out of its habit rows. Their alerts are unchanged.
  const planningIds = usePlanningBoundIds();

  // Every habit with a configured alert feeds reminders; the widget lists the ones 오늘 lists (schedule.ts).
  const { widgetHabits, habitAlerts } = useMemo(() => {
    if (!habitsReady) return { widgetHabits: undefined, habitAlerts: undefined };
    const nextWidgetHabits: WidgetHabit[] = [];
    const nextHabitAlerts: HabitReminderInfo[] = [];
    for (let index = 0; index < habits.length; index += 1) {
      const habit = habits[index];
      const logs = habitLogs[index]!;
      const date = habitDates.get(habit.timezone)!;
      const log = logs.find((item) => item.log_date === date);
      const figures = habitFigures(habit, logs, date, log, startOfWeek);
      const status = habitDayStatus(habit, habitMeta[habit.id], log, date, kindOf(date));
      if (showsToday(status) && !planningIds.has(habit.id)) {
        nextWidgetHabits.push({ ...figures, priority: habitPriority(habitMeta[habit.id]) });
      }

      const time = overrides.habits[habit.id];
      if (time) {
        const weekly = habit.cadence === 'weekly';
        nextHabitAlerts.push({
          id: habit.id, name: habit.name, time, timezone: habit.timezone,
          // A habit skipped or rested today has no alert left today; a met goal covers its day or its week.
          doneThrough: metThrough(habit, figures.progress, date, startOfWeek) ?? (status === 'excused' || status === 'done' ? date : null),
          dayStartHour, offDates: offDates(habit, habitMeta[habit.id], date, kindOf),
          progress: (weekly ? '이번 주 ' : '오늘 ') + figures.progress + '/' + figures.target_count + '회 · 눌러서 기록',
        });
      }
    }
    return { widgetHabits: nextWidgetHabits, habitAlerts: nextHabitAlerts };
  }, [habitsReady, habits, habitLogs, habitDates, dayStartHour, startOfWeek, habitMeta, kindOf, overrides.habits, planningIds]);

  const widgetFocus = useMemo(
    () => (sessions ? focusFigures(sessions, dayStartHour, focusMod, todayKey, deviceZone) : undefined),
    [sessions, dayStartHour, focusMod, todayKey, deviceZone],
  );
  const doneToday = useMemo<WidgetDoneToday>(
    () => ({ date: todayKey, count: doneTodayItems.length }),
    [todayKey, doneTodayItems.length],
  );

  // Separate lightweight signatures so focus/widget updates never reschedule native alarms and reminder changes never redraw widgets.
  const tasksSig = useMemo(() => JSON.stringify(tasks.map((task) => [
    task.id, task.updated_at, task.title, task.priority, task.project_id, task.parent_task_id,
    task.due_at, task.all_day, task.timezone, task.recurrence_rule, task.recurrence_mode,
    task.recurrence_anchor_at, task.recurrence_local_time, task.occurrence_at,
  ])), [tasks]);
  const projectsSig = useMemo(() => JSON.stringify(projects?.map((project) => [project.id, project.name])), [projects]);
  const subtaskSig = useMemo(
    () => JSON.stringify([...subtaskProgress].map(([id, p]) => [id, p.completed, p.total])),
    [subtaskProgress],
  );

  const widgetSignature = useMemo(() => JSON.stringify([
    tasksSig, subtaskSig, projectsSig, doneToday.date, doneToday.count,
    widgetHabits, widgetFocus, todayKey, deviceZone, startOfWeek, dayStartHour, timeFormat,
  ]), [tasksSig, subtaskSig, projectsSig, doneToday, widgetHabits, widgetFocus, todayKey, deviceZone, startOfWeek, dayStartHour, timeFormat]);

  const reminderSignature = useMemo(() => JSON.stringify([
    tasksSig, projectsSig, settings, overrides, habitAlerts, todayKey, deviceZone, dayStartHour, timeFormat,
  ]), [tasksSig, projectsSig, settings, overrides, habitAlerts, todayKey, deviceZone, dayStartHour, timeFormat]);

  const latestWidget = useRef({ tasks, subtaskProgress, projects, doneToday, widgetHabits, widgetFocus });
  useEffect(() => {
    latestWidget.current = { tasks, subtaskProgress, projects, doneToday, widgetHabits, widgetFocus };
  });

  // Widgets plan alerts from newer lists while the app is closed. Until the server has answered here, such a task is
  // missing from this list only because the saved copy is older; one this list has held and lost is really gone.
  const listAt = useRef(0);
  const knownTasks = useRef(new Set<string>());
  useEffect(() => { for (const task of tasks) knownTasks.current.add(task.id); }, [tasks]);
  useEffect(() => queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
    const [scope, state] = event.query.queryKey;
    if (scope !== keys.tasks[0] || state !== keys.tasks[1]) return;
    listAt.current = Date.now();
    if (alertsHeldForFetch()) setRefreshAlerts(n => n + 1);
  }), []);

  const latestReminders = useRef({ tasks, children, projects, settings, overrides, habitAlerts, timeFormat });
  useEffect(() => {
    latestReminders.current = { tasks, children, projects, settings, overrides, habitAlerts, timeFormat };
  });

  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => {
      const {
        tasks: list, subtaskProgress: progressMap, projects: groups, doneToday: doneInfo,
        widgetHabits: habitRows, widgetFocus: focus,
      } = latestWidget.current;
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
    }, 800);
    return () => clearTimeout(timer);
  }, [loaded, widgetSignature]);

  useEffect(() => {
    if (!overridesReady || (!loaded && !hasRewriteSetting)) return;
    const timer = setTimeout(() => {
      const {
        tasks: list, children: kids, projects: groups, settings: options,
        overrides: own, habitAlerts: alerts, timeFormat: fmt,
      } = latestReminders.current;
      const names = new Map((groups ?? []).map((project) => [project.id, project.name]));
      retryAlerts.current = false;
      void syncReminders(loaded ? list : undefined, options, {
        projectName: (task: Task) => (task.project_id ? names.get(task.project_id) : undefined),
        openSubtasks: (task: Task) => kids.get(task.id)?.length ?? 0,
      }, { overrides: own, habits: loaded ? alerts : undefined, timeFormat: fmt, rewriteDoneOn, list: { at: listAt.current, known: knownTasks.current } }).catch(() => {
        retryAlerts.current = true;
        showToast('알림 일정을 변경하지 못했어요. 알림 설정을 확인해 주세요.', { tone: 'error' });
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [loaded, overridesReady, reminderSignature, hasRewriteSetting, rewriteDoneOn, refreshAlerts]);

  // Widget quick adds that could not reach the server are sent once the app has a signed-in task list.
  useEffect(() => {
    if (loaded) void retryPendingQuickAdds();
  }, [loaded]);

  useEffect(() => {
    if (settings.enabled) void requestReminderPermission();
  }, [settings.enabled]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      if (!focusManager.isFocused() || !onlineManager.isOnline() || queryClient.isMutating()) return;
      void queryClient.refetchQueries({
        type: 'active', stale: true, predicate: query => query.queryKey[0] !== keys.update[0],
      }, { cancelRefetch: false });
    };
    const update = (state: string) => {
      if (state === 'active') timer ??= setInterval(refresh, 180_000);
      else {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const sub = AppState.addEventListener('change', update);
    update(AppState.currentState ?? 'active');
    return () => { clearInterval(timer); sub.remove(); };
  }, []);

  useEffect(() => onExternalChange(() => void invalidateAppQueries()), []);

  useEffect(() => listenForReminders(
    (target) => {
      if ('today' in target) router.navigate('/');
      else if ('rewriteDate' in target) router.navigate({
        pathname: '/diary', params: { section: 'rewrite', date: target.rewriteDate, at: String(Date.now()) },
      });
      else if ('taskId' in target) router.push({ pathname: '/task/[id]', params: { id: target.taskId } });
      else router.push({ pathname: '/habit/[id]', params: { id: target.habitId } });
    },
    () => void invalidateAppQueries(),
  ), []);

  return null;
}
