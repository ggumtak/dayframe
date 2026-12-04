import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Pressable, type ScrollViewInstance, Share, StyleSheet, View,
} from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';
import Animated, { FadeIn, SlideInLeft, SlideInRight } from 'react-native-reanimated';

import { type DayDotMeta, MonthCalendar } from '@/components/MonthCalendar';
import { SortScrollContext, useSortScroll } from '@/components/SortableList';
import { Button, EmptyState, Loading, Screen, SectionCard, Sheet, Txt } from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { useHabitDetails, useHabits } from '@/data/habits';
import { byPosition, byPriority, bySchedule, useDoneOn, useProjects, useSubtaskProgress, useTaskIndex } from '@/data/tasks';
import { AI_ROUTES } from '@/features/ai';
import { useDayKindToggle } from '@/features/dayType/DayKindChip';
import { DayKindCalendarSheet } from '@/features/dayType/DayKindSettings';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useDayTypeFreezes } from '@/features/dayType/useDayTypeFreezes';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder } from '@/features/habits/layout';
import { habitDayStatus, habitsCheckableOn, showsToday } from '@/features/habits/schedule';
import { TodayHabits } from '@/features/habits/TodayHabits';
import {
  type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor,
  useScreenContext, useScreenFocused, useTaskShortcuts,
} from '@/features/keyboard';
import { FAB_CLEARANCE, FAB_MARGIN, FAB_SIZE, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { RoutineBar } from '@/features/routineRun/RoutineBar';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { groupDoneToday } from '@/features/tasks/doneGrouping';
import { DoneToday } from '@/features/tasks/DoneToday';
import { EisenhowerView } from '@/features/tasks/EisenhowerView';
import { useDailyFocus } from '@/features/tasks/mitStore';
import { OverdueBar } from '@/features/tasks/OverdueBar';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { RepeatPreview } from '@/features/tasks/RepeatPreview';
import { TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { chainStatuses, type TaskLink } from '@/features/tasks/taskChain';
import { taskLinks, TaskWaitContext } from '@/features/tasks/taskLinks';
import { Timeline } from '@/features/tasks/Timeline';
import { toggleTodayGroupFold, useTodayFoldedGroups } from '@/features/tasks/todayFold';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { arrangeToday, arrangeTodayEntries, manualRank, orderAfterDrop } from '@/features/tasks/todayOrder';
import { TodayGroups } from '@/features/tasks/TodayGroups';
import {
  buildShareText, buildTodayGroups, dayWord, createTodayReuser, dayProgress, deriveToday, partitionDailyFocus, pickNowTask,
  splitToday, type TodayGrouping,
} from '@/features/tasks/todayList';
import { weekDays } from '@/features/tasks/weekNav';
import { useScreenDefaults } from '@/features/tasks/useScreenDefaults';
import { timeChangeScope, useTaskFlow } from '@/features/tasks/useTaskFlow';
import { TaskSelectionContext, useTaskSelection } from '@/features/tasks/useTaskSelection';
import { DateStrip, DaySwipe } from '@/features/today/DateStrip';
import { TodayHeader } from '@/features/today/TodayHeader';
import { TodayList, type TodayListEntry } from '@/features/today/TodayList';
import {
  isTodayGrouping, isTodaySort, isTodayView, TodayMenu, type TodaySort, type TodayView,
} from '@/features/today/TodayMenu';
import { UpdateBanner } from '@/features/update/UpdateBanner';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueBucket, dueDate, formatTime, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { PANE_FRAME_MAX } from '@/lib/layout';
import { useLayout } from '@/lib/layoutContext';
import { usePersistentState } from '@/lib/persist';
import { occurrenceDates, repeatsOn } from '@/lib/occurrences';
import { type Habit, nextOccurrence, type Task } from '@/lib/shared';
import { bySmartRank } from '@/lib/smart';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { CARD_GAP, space, useMotion, useTheme } from '@/theme';

const taskId = (task: Task) => task.id;

const NO_HABITS: Habit[] = [];
const EMPTY_IDS: readonly string[] = [];

/**
 * 오늘 (타임페이지): the date, a routine line when one is due, 지난 일 when something is overdue, then one list of today's
 * tasks that can be dragged into any order (the task to do now, pinned MITs and 저녁 tasks are badges on their rows),
 * the habit circles and a folded 완료 line. Everything secondary lives in the 더 보기 menu; 설정 is the header's last icon.
 */
export default function Today() {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const isFocused = useScreenFocused();
  useScreenContext('today', isFocused);
  const prefs = usePersonalPrefs();
  const { tasks, roots, byId, isLoading, isError, refetch } = useTaskIndex();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const { data: sessions } = useFocusSessions();
  const { data: habitData } = useHabits();
  const flow = useTaskFlow();
  const quickAdd = useQuickAdd();
  const { model: listModel, sheets: listSheets } = useTaskListModel();

  const [view, setView] = usePersistentState<TodayView>('dayframe-today-view', 'list', isTodayView);
  const { twoPane } = useLayout();
  const mainView: TodayView = twoPane && view === 'timeline' ? 'list' : view;
  const [sort, setSort] = usePersistentState<TodaySort>('dayframe-today-sort', 'schedule', isTodaySort);
  const [grouping, setGrouping] = usePersistentState<TodayGrouping>('dayframe-today-group', 'none', isTodayGrouping);
  const [menuOpen, setMenuOpen] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [planInitialTab, setPlanInitialTab] = useState<'overdue' | 'suggest' | undefined>(undefined);
  const selection = useTaskSelection();
  const { selectedIds, selecting } = selection;
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  // Sortable rows lock this ScrollView while one is held (Android would otherwise take the finger for scrolling).
  const {
    context: sortScroll, scrollEnabled, onScroll, onScrollBeginDrag, onLayout: onScrollLayout, onContentSizeChange, resetScroll,
  } = useSortScroll(scrollRef, {
    edgeInsets: { bottom: selecting ? 0 : FAB_SIZE + FAB_MARGIN },
  });
  const { data: projects } = useProjects();

  const minute = useMinute();
  const timeZone = deviceTimeZone();
  const nowInstant = useMemo(() => Temporal.Instant.fromEpochMilliseconds(minute * 60_000), [minute]);
  const date = useMemo(() => logicalToday(timeZone, prefs.dayStartHour, nowInstant), [timeZone, prefs.dayStartHour, nowInstant]);
  const todayIso = date.toString();
  // The day shown (할 일 is one day at a time): today unless another was picked. A picked day is kept only for the day
  // it was picked on, so the screen is back on today after midnight (or the day-start hour) and on every cold start.
  const [picked, setPicked] = useState<{ day: string; on: string } | null>(null);
  const dayIso = picked && picked.on === todayIso ? picked.day : todayIso;
  useEffect(() => {
    resetScroll();
  }, [dayIso, mainView, resetScroll]);
  const day = useMemo(() => Temporal.PlainDate.from(dayIso), [dayIso]);
  const isToday = dayIso === todayIso;
  // 오늘의 핵심 and 저녁 marks are today's: another day's rows do not wear them.
  const dayModel = useMemo(() => (isToday ? listModel : { ...listModel, isMit: undefined, isEvening: undefined }), [isToday, listModel]);
  const dayOffset = date.until(day, { largestUnit: 'days' }).days;
  const dayLabel = dayWord(day, dayOffset);
  const [direction, setDirection] = useState<1 | -1>(1);
  const clearForDay = selection.clear;
  const showDay = useCallback((next: Temporal.PlainDate) => {
    const iso = next.toString();
    // A selection belongs to the day it was made on.
    clearForDay();
    setDirection(Temporal.PlainDate.compare(next, Temporal.PlainDate.from(dayIso)) < 0 ? -1 : 1);
    setPicked(iso === todayIso ? null : { day: iso, on: todayIso });
  }, [dayIso, todayIso, clearForDay]);
  const stepDay = useCallback((days: 1 | -1) => showDay(day.add({ days })), [showDay, day]);
  const stepWeek = useCallback((weeks: 1 | -1) => showDay(day.add({ days: weeks * 7 })), [showDay, day]);

  // Re-tapping the 할 일 tab jumps back to Today when viewing another day, and scrolls cleanly to top.
  const latestTodayJump = useRef({ isToday, showDay, date });
  useEffect(() => {
    latestTodayJump.current = { isToday, showDay, date };
  });
  const tabScrollRef = useRef({
    scrollTo: (opts: { y: number; animated?: boolean }) => {
      const current = latestTodayJump.current;
      if (!current.isToday) current.showDay(current.date);
      scrollRef.current?.scrollTo(opts);
    },
  });
  useTabScrollTop('index', tabScrollRef);

  const [pickingDate, setPickingDate] = useState(false);
  const [pickerMonth, setPickerMonth] = useState<Temporal.PlainYearMonth>(() => day.toPlainYearMonth());
  const openDatePicker = useCallback(() => {
    setPickerMonth(day.toPlainYearMonth());
    setPickingDate(true);
  }, [day]);
  const [dayKindsOpen, setDayKindsOpen] = useState(false);
  const done = useDoneOn(dayIso);
  const zonedNow = useMemo(() => nowInstant.toZonedDateTimeISO(timeZone), [nowInstant, timeZone]);
  const nowMinutes = zonedNow.hour * 60 + zonedNow.minute;

  const foldedGroups = useTodayFoldedGroups(todayIso);
  const overdueOpen = !foldedGroups.has('overdue-rows');
  // 출근 / 쉬는 날 of the day shown: the owner says which it is (any date), and only that kind's habits are shown.
  const [dayKind, toggleDayKind] = useDayKindToggle(dayIso, dayLabel);
  const kindOf = kindOfDate(dayTypes.useValue());
  const habitMeta = useHabitMetaMap();
  const { startedHabits, habitDates } = useMemo(() => {
    const habitDates = new Map<string, string>();
    // The habits' own order is the one the 습관 tab lists them in: by time group, each habit followed by the ones set to
    // start after it (layout.ts).
    const all = habitData ?? [];
    const live = habitDisplayOrder(all.filter(habit => !habit.archived_at), id => habitMeta[id], all.map(habit => habit.id));
    const startedHabits = live.filter(habit => {
      const on = habitDates.get(habit.timezone)
        ?? logicalToday(habit.timezone, prefs.dayStartHour, nowInstant).add({ days: dayOffset }).toString();
      habitDates.set(habit.timezone, on);
      return habit.start_date <= on;
    });
    return { startedHabits, habitDates };
  }, [habitData, habitMeta, prefs.dayStartHour, nowInstant, dayOffset]);
  const habitDetails = useHabitDetails(startedHabits);
  useDayTypeFreezes(startedHabits, habitDetails, todayIso);
  // How each habit stands today (schedule.ts): off for this kind of day, excused (건너뛰기 / 쉬어가기), done or open.
  const habitStatus = useMemo(() => new Map(startedHabits.map(habit => {
    const on = habitDates.get(habit.timezone) ?? dayIso;
    const log = habitDetails.get(habit.id)?.logs.find(item => item.log_date === on);
    return [habit.id, habitDayStatus(habit, habitMeta[habit.id], log, on, kindOf(on))];
  })), [startedHabits, habitDates, habitDetails, habitMeta, kindOf, dayIso]);
  const scheduledHabits = useMemo(() => startedHabits.filter(habit => habitStatus.get(habit.id) !== 'off'),
    [startedHabits, habitStatus]);
  // A habit skipped (or rested) today leaves 오늘 at once; 실행 취소 on its toast brings it back.
  const activeHabits = useMemo(() => scheduledHabits.filter(habit => showsToday(habitStatus.get(habit.id) ?? 'off')),
    [scheduledHabits, habitStatus]);
  const hasHabits = scheduledHabits.length > 0;
  // 할 일 목록 표시: the habits are rows of the list, so they count toward the day like tasks do.
  const listHabits = prefs.todayHabitsPosition === 'list' ? activeHabits : NO_HABITS;
  const listHabitsDone = listHabits.filter(habit => habitStatus.get(habit.id) === 'done').length;
  const dailyFocus = useDailyFocus(todayIso);
  // A day ahead shows its habits, but they are checked in on their day.
  const habitsReadOnly = !habitsCheckableOn(dayOffset);
  // The + button adds to the day shown.
  useScreenDefaults({ dueToday: true, dueDate: isToday ? undefined : dayIso });

  const smartNowMs = sort === 'smart' ? minute * 60_000 : 0;
  const savedOrder = todayOrder.useValue();
  // In 직접 정렬 the list waits (a moment, on a cold start) for the saved order, rather than drawing the automatic one and
  // then jumping.
  const holdOrder = sort === 'manual' && !todayOrder.useHydrated();
  const compareManual = useMemo(() => manualRank(savedOrder), [savedOrder]);
  const compare = useMemo(() => {
    if (sort === 'manual') return (a: Task, b: Task) => compareManual(a, b) || byPosition(a, b);
    if (sort === 'priority') return byPriority;
    if (sort === 'schedule') return bySchedule;
    const context = { subtaskProgress, nowMs: smartNowMs, dayStartHour: prefs.dayStartHour };
    return (a: Task, b: Task) => bySmartRank(a, b, context);
  }, [sort, compareManual, subtaskProgress, smartNowMs, prefs.dayStartHour]);
  const projectIds = useMemo(() => (projects ?? []).map((project) => project.id), [projects]);

  const [reuseToday] = useState(createTodayReuser);
  const { overdue, due } = useMemo(
    () => reuseToday(deriveToday(tasks, compare, projectIds, minute * 60_000, grouping, prefs.dayStartHour, dayOffset)),
    [reuseToday, tasks, compare, projectIds, minute, grouping, prefs.dayStartHour, dayOffset],
  );
  // Full overdue list for 오늘 정리 even when opened while viewing another day.
  const allOverdue = useMemo(
    () => (isToday ? overdue : splitToday(tasks, compare, minute * 60_000, prefs.dayStartHour, 0).overdue),
    [isToday, overdue, tasks, compare, minute, prefs.dayStartHour],
  );
  const allVisibleToday = useMemo(() => [...overdue, ...due], [overdue, due]);
  const estimatedMinutes = useMemo(
    () => allVisibleToday.reduce((sum, task) => sum + (task.duration_minutes ?? 0), 0),
    [allVisibleToday],
  );
  // A day ahead also shows the repeating tasks that will fall on it, as 예정 does: previews, not checkable.
  const repeatPreviews = useMemo(
    () => (dayOffset > 0 ? repeatsOn(tasks.filter((task) => !task.parent_task_id), day, nextOccurrence).sort(bySchedule) : []),
    [dayOffset, tasks, day],
  );
  // The strip's dots: days with open tasks (including dated subtasks), and days ahead in the week shown with a repeat.
  const busyDays = useMemo(() => {
    const busy = new Set<string>();
    const week = weekDays(day, prefs.startOfWeek, 0);
    const from = Temporal.PlainDate.compare(week[0], date) > 0 ? week[0] : date.add({ days: 1 });
    for (const task of tasks) {
      const on = dueDate(task);
      if (on) busy.add(on.toString());
      if (!task.parent_task_id && task.recurrence_rule && Temporal.PlainDate.compare(from, week[6]) <= 0) {
        for (const repeat of occurrenceDates(task, from, week[6], nextOccurrence)) busy.add(repeat.toString());
      }
    }
    return busy;
  }, [tasks, day, date, prefs.startOfWeek]);
  // Full month dot metadata for the MonthCalendar date picker (real tasks including dated subtasks, overdue, and repeat previews).
  const pickerDayDots = useMemo(() => {
    if (!pickingDate) return undefined;
    const map = new Map<string, DayDotMeta>();
    const first = pickerMonth.toPlainDate({ day: 1 });
    const last = pickerMonth.toPlainDate({ day: pickerMonth.daysInMonth });
    const previewFrom = Temporal.PlainDate.compare(first, date) > 0 ? first : date.add({ days: 1 });
    const hasPreviewWindow = Temporal.PlainDate.compare(previewFrom, last) <= 0;
    const touch = (key: string): DayDotMeta => {
      let entry = map.get(key);
      if (!entry) {
        entry = {};
        map.set(key, entry);
      }
      return entry;
    };
    for (const task of tasks) {
      const on = dueDate(task);
      if (on && Temporal.PlainDate.compare(on, first) >= 0 && Temporal.PlainDate.compare(on, last) <= 0) {
        const meta = touch(on.toString());
        meta.real = (meta.real ?? 0) + 1;
        if (Temporal.PlainDate.compare(on, date) < 0) meta.overdue = true;
      }
      if (!task.parent_task_id && task.recurrence_rule && hasPreviewWindow) {
        for (const repeat of occurrenceDates(task, previewFrom, last, nextOccurrence)) {
          if (on && Temporal.PlainDate.compare(repeat, on) === 0) continue;
          const meta = touch(repeat.toString());
          meta.preview = (meta.preview ?? 0) + 1;
        }
      }
    }
    return map;
  }, [pickingDate, pickerMonth, tasks, date]);
  const grouped = grouping !== 'none';

  // Start conditions ("명상하기 완료 후"): which of today's tasks still wait, and which have just had their turn come.
  const links = taskLinks.useValue();
  const { dayStartHour } = prefs;
  const { chain, waitLabels } = useMemo(() => {
    const habitById = new Map(activeHabits.map(habit => [habit.id, habit]));
    const doneTaskIds = new Set(done.map((item) => item.completion.task.id));
    // Ignore orphan links whose parent was deleted, archived, or not scheduled today so they never hijack 지금.
    const activeLinks: Record<string, TaskLink> = {};
    for (const task of allVisibleToday) {
      const link = links[task.id];
      if (!link) continue;
      if (link.kind === 'habit') {
        const status = habitStatus.get(link.id);
        if (habitById.has(link.id) && (status === 'open' || status === 'done')) {
          activeLinks[task.id] = link;
        }
      } else if (byId.has(link.id) || doneTaskIds.has(link.id)) {
        activeLinks[task.id] = link;
      }
    }
    const blocks = (link: TaskLink) => {
      // A habit skipped today, or not for today, holds nothing up.
      if (link.kind === 'habit') return habitStatus.get(link.id) === 'open';
      // A repeating task that has moved on to a later day was done for today.
      const parent = byId.get(link.id);
      return !!parent && !(parent.recurrence_rule && dueBucket(parent, dayStartHour) === 'upcoming');
    };
    const chain = chainStatuses(allVisibleToday.map(taskId), activeLinks, blocks);
    const waitLabels = new Map<string, string>();
    for (const [id, status] of chain) {
      const link = activeLinks[id];
      if (status !== 'waiting' || !link) continue;
      const name = link.kind === 'habit' ? habitById.get(link.id)?.name : byId.get(link.id)?.title;
      if (name) waitLabels.set(id, name + ' 완료 후');
    }
    return { chain, waitLabels };
  }, [activeHabits, habitStatus, byId, done, allVisibleToday, links, dayStartHour]);

  const manual = sort === 'manual';
  // Today's pinned MIT and evening focus never leak into other days' ordering or grouping.
  const effectiveMitIds = isToday ? dailyFocus.mitIds : EMPTY_IDS;
  const effectiveEveningIds = isToday ? dailyFocus.eveningIds : EMPTY_IDS;
  // Grouped views keep their sections: pinned MITs above the groups, 저녁 below them.
  const { mitTasks, eveningTasks, restDue } = useMemo(
    () => partitionDailyFocus([], due, effectiveMitIds, effectiveEveningIds),
    [due, effectiveMitIds, effectiveEveningIds],
  );
  const displayGroups = useMemo(() => grouped ? buildTodayGroups([], restDue, projectIds, grouping) : [],
    [grouped, restDue, projectIds, grouping]);
  const mitList = useMemo(() => manual ? [...mitTasks].sort(compareManual) : mitTasks, [mitTasks, manual, compareManual]);

  // No grouping: every task of today in one list. Automatic sorts put the MITs first and 저녁 last; after a drag the
  // dropped order is kept as it is (todayOrder.ts).
  const todayList = useMemo(() => grouped ? [] : arrangeToday(due, {
    mitIds: effectiveMitIds, eveningIds: effectiveEveningIds, links, manualIds: manual ? savedOrder : null,
  }), [grouped, due, effectiveMitIds, effectiveEveningIds, links, manual, savedOrder]);

  // The flat list: today's tasks and (오늘 화면 습관 표시 = 할 일 목록) its habits, one sortable order. Selection shows the
  // tasks alone.
  const todayEntries = useMemo(
    () => grouped ? [] : arrangeTodayEntries(todayList, selecting ? NO_HABITS : listHabits, manual ? savedOrder : null, links),
    [grouped, todayList, selecting, listHabits, manual, savedOrder, links],
  );

  // Every row of the list view in the order it is shown, folded groups included (a drop saves the whole order).
  const shownOrder = useMemo(() => grouped
    ? [...overdue, ...mitList, ...displayGroups.flatMap((group) => [...group.overdue, ...group.due]), ...eveningTasks].map(taskId)
    : [...overdue.map(taskId), ...todayEntries.map((entry) => entry.key)],
  [grouped, overdue, mitList, displayGroups, eveningTasks, todayEntries]);

  // 지금: the one task to do now, marked where it sits in the list.
  const nowTask = useMemo(
    () => pickNowTask(due, mitTasks, nowMinutes, grouped ? [...mitList, ...displayGroups.flatMap((group) => [...group.overdue, ...group.due]), ...eveningTasks] : todayList, chain),
    [due, mitTasks, nowMinutes, grouped, mitList, displayGroups, eveningTasks, todayList, chain],
  );
  // 지금 belongs to today only.
  const nowTaskId = isToday ? nowTask?.id ?? null : null;

  // A drop saves the order of every row on screen and switches to 직접 정렬, which then shows exactly that order. Open
  // tasks of other days keep their saved places (one order serves every day).
  const saveOrder = useCallback((dropped: string[]) => {
    const previousOrder = todayOrder.get();
    const previousSort = sort;
    todayOrder.set((previous) => orderAfterDrop(shownOrder, dropped, previous, (key) => byId.has(key)));
    if (previousSort !== 'manual') {
      setSort('manual');
      showToast('직접 정렬로 바꿨습니다.', {
        actionLabel: '실행 취소',
        onAction: () => {
          todayOrder.set(previousOrder);
          setSort(previousSort);
        },
      });
    }
  }, [shownOrder, sort, setSort, byId]);
  const reorderToday = useCallback((rows: Task[]) => saveOrder(rows.map(taskId)), [saveOrder]);
  const reorderEntries = useCallback((entries: TodayListEntry[]) => saveOrder(entries.map((entry) => entry.key)), [saveOrder]);
  // 직접 정렬 is the one order of the flat list; chosen from the menu while grouped, it shows that list.
  const chooseSort = useCallback((next: TodaySort) => {
    setSort(next);
    if (next === 'manual' && grouping !== 'none') setGrouping('none');
  }, [setSort, grouping, setGrouping]);
  const resetManualOrder = useCallback(() => {
    const previousOrder = todayOrder.get();
    todayOrder.set([]);
    setSort('schedule');
    showToast('기본 순서로 되돌렸습니다.', {
      actionLabel: '실행 취소',
      onAction: () => {
        todayOrder.set(previousOrder);
        setSort('manual');
      },
    });
  }, [setSort]);

  const visibleListTasks = useMemo(() => {
    if (mainView !== 'list') return [];
    const past = selecting || overdueOpen ? overdue : [];
    if (!grouped) return [...past, ...todayList];
    const daytime = displayGroups.flatMap((group) => (
      !selecting && foldedGroups.has(group.key) ? [] : [...group.overdue, ...group.due]
    ));
    return [...past, ...mitList, ...daytime, ...eveningTasks];
  }, [mainView, overdue, overdueOpen, grouped, todayList, eveningTasks, displayGroups, selecting, foldedGroups, mitList]);

  const cursor = useListCursor(visibleListTasks, taskId, {
    enabled: isFocused && mainView === 'list',
    scrollRef,
    estimatedRowHeight: 49,
    headerOffset: 150,
  });

  const remaining = overdue.length + due.length;
  const doneTopLevel = useMemo(() => groupDoneToday(done), [done]);
  const progress = dayProgress(remaining + listHabits.length - listHabitsDone, doneTopLevel.length + listHabitsDone);

  const { toggle: toggleSelect, start: startSelect, clear: clearSelection } = selection;

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const moveOverdue = useCallback(() => {
    if (!overdue.length) return;
    haptic.success();
    const undo = flow.moveOverdueToday(overdue);
    showToast(`기한 지난 할 일 ${overdue.length}개를 오늘로 옮겼습니다.`, { actionLabel: '실행 취소', onAction: undo });
  }, [flow, overdue]);

  const deferRemainingToTomorrow = useCallback(() => {
    if (!allVisibleToday.length) return;
    const tomorrow = date.add({ days: 1 });
    haptic.success();
    const undos = allVisibleToday.map((task) => flow.reschedule(task, tomorrow, undefined, { silent: true }));
    showToast(`남은 할 일 ${allVisibleToday.length}개를 내일로 미뤘습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const undo of undos) undo();
      },
    });
  }, [allVisibleToday, date, flow]);

  const openPlanning = useCallback((initialTab?: 'overdue' | 'suggest') => {
    haptic.tap();
    setPlanInitialTab(initialTab);
    setPlanning(true);
  }, []);

  const openAssistant = () => router.push(AI_ROUTES.hub);
  const openSettings = () => router.push('/settings');
  const openMenu = useCallback(() => {
    haptic.tap();
    setMenuOpen(true);
  }, []);

  const handleAddSubtask = useCallback((task: Task) => {
    quickAdd.open({ parentTaskId: task.id });
  }, [quickAdd]);

  const switchView = useCallback((next: TodayView) => {
    clearSelection();
    setView(next);
  }, [setView, clearSelection]);

  // The drawer's 매트릭스 opens this tab on the matrix (`view`); `at` differs on every tap. Applied while rendering (as
  // 예정 does with its links), then cleared.
  const params = useLocalSearchParams<{ view?: string; at?: string }>();
  const [appliedLink, setAppliedLink] = useState('');
  if (params.at && params.at !== appliedLink) {
    setAppliedLink(params.at);
    if (params.view && isTodayView(params.view)) switchView(params.view);
  }
  useEffect(() => {
    if (params.at && params.at === appliedLink) router.setParams({ view: undefined, at: undefined });
  }, [params.at, appliedLink]);

  const handleTodayKey = useCallback((event: HardwareKeyEvent): boolean => {
    if (event.editing || event.modal) return false;

    // ← / → move one day; T (with no task focused) comes back to today.
    if (matchesCombo(event, 'arrowleft') || matchesCombo(event, 'arrowright')) {
      stepDay(matchesCombo(event, 'arrowleft') ? -1 : 1);
      return true;
    }
    if (matchesCombo(event, 't') && !cursor.focusedId && !isToday) {
      haptic.tap();
      showDay(date);
      return true;
    }

    const step = matchesCombo(event, 'tab') || matchesCombo(event, ']') ? 1
      : matchesCombo(event, 'shift+tab') || matchesCombo(event, '[') ? -1 : 0;
    if (step !== 0) {
      if (!event.repeat) {
        const views: TodayView[] = twoPane ? ['list', 'matrix'] : ['list', 'timeline', 'matrix'];
        const currentIndex = Math.max(0, views.indexOf(mainView));
        switchView(views[(currentIndex + step + views.length) % views.length]);
        haptic.tap();
      }
      return true;
    }
    if (matchesCombo(event, 'p')) {
      if (!event.repeat) openPlanning();
      return true;
    }
    if (matchesCombo(event, 'shift+o')) {
      if (!event.repeat) openMenu();
      return true;
    }
    if (matchesCombo(event, 'shift+t')) {
      if (overdue.length > 0) {
        if (!event.repeat) moveOverdue();
        return true;
      }
      return false;
    }
    if (matchesCombo(event, 'r')) {
      if (!event.repeat) {
        void refresh();
        showToast('새로고침했습니다.');
      }
      return true;
    }
    return false;
  }, [twoPane, mainView, switchView, openPlanning, openMenu, overdue.length, moveOverdue, refresh, stepDay, cursor.focusedId, isToday, showDay, date]);

  const todayShortcutsEnabled = isFocused && !planning && !menuOpen && !listSheets.scheduling && !listSheets.menu;

  useTaskShortcuts(cursor, {
    enabled: todayShortcutsEnabled && mainView === 'list',
    selecting,
    onToggleSelect: toggleSelect,
    onStartSelect: startSelect,
    onSchedule: listSheets.setScheduling,
    onOpenMenu: listSheets.setMenu,
    onAddSubtask: handleAddSubtask,
    onBefore: handleTodayKey,
  });

  useKeyHandler(handleTodayKey, {
    priority: KEY_PRIORITY.screen,
    enabled: todayShortcutsEnabled && mainView !== 'list',
  });

  const shareToday = () => {
    const names = new Map((projects ?? []).map((project) => [project.id, project.name]));
    const message = buildShareText({
      date: day, overdue, due,
      doneTitles: done.map(({ completion }) => completion.task.title),
      projectName: (id) => names.get(id),
      timeFormat: prefs.timeFormat,
    });
    if (!message) {
      showToast('공유할 할 일이 없습니다.');
      return;
    }
    Share.share({ message }).catch(() => showToast('공유하지 못했습니다.'));
  };

  const addAt = (minutes: number) => {
    const clock = String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
    // The slot's day, today included: a time already past today stays today rather than becoming tomorrow.
    quickAdd.open({ dueToday: true, dueDate: dayIso, initialText: clock + ' ' });
  };

  const rescheduleOnTimeline = (task: Task, minutes: number) => {
    // A repeating task moves on the timeline for this day only; an all-day series cannot, and says so.
    const refused = timeChangeScope(task, true, minutes, true) === 'refuse';
    const undo = flow.reschedule(task, day, minutes, { silent: true, occurrenceOnly: true });
    if (refused) return;
    const label = formatTime(minutes, prefs.timeFormat);
    showToast(`‘${task.title}’${josa(task.title, '을/를')} ${label}${josa(label, '으로/로')} 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const habitsPosition = hasHabits && !selecting ? prefs.todayHabitsPosition : 'hidden';

  // 지난 일: a card above the list (scrolling with it) and above the timeline and the matrix.
  const showOverdueRow = overdue.length > 0;
  const top = showOverdueRow ? (
    mainView === 'list' ? (
      <SectionCard
        header={(
          <OverdueBar count={overdue.length} open={selecting || overdueOpen}
            onToggle={selecting ? undefined : () => toggleTodayGroupFold('overdue-rows', todayIso)}
            onSpread={() => openPlanning('overdue')} onMoveToday={moveOverdue} />
        )}>
        {selecting || overdueOpen ? <TaskRows model={dayModel} onOrderChange={reorderToday} tasks={overdue} variant="today"
          selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} /> : null}
      </SectionCard>
    ) : (
      <SectionCard style={styles.overdueAbove}
        header={<OverdueBar count={overdue.length} onOpen={() => openPlanning('overdue')} openLabel={`지난 일 ${overdue.length}개 정리`} />} />
    )
  ) : null;

  const listCount = grouped
    ? mitList.length + displayGroups.length + eveningTasks.length
    : todayList.length;
  const showListHabits = !selecting && listHabits.length > 0;
  const emptyLine = listCount > 0 || showListHabits || repeatPreviews.length > 0 ? null : overdue.length > 0 ? null : done.length > 0 ? '모두 끝냈습니다' : isToday ? '오늘 할 일 없음' : '할 일 없음';

  const timeline = (
    <Timeline
      tasks={due} sessions={sessions ?? []} timeZone={timeZone} day={day} overdueCount={0}
      completedToday={done} repeatPreviews={repeatPreviews}
      onComplete={flow.complete} onAddAt={addAt} onRescheduleTime={rescheduleOnTimeline}
      onPlanOverdue={() => openPlanning('overdue')}
      onMoveOverdueToday={moveOverdue}
      keyboardActive={isFocused && mainView === 'timeline' && !planning && !menuOpen} />
  );

  const list = (
    <TaskWaitContext.Provider value={waitLabels}><SortScrollContext.Provider value={sortScroll}><KeyboardAvoidingView behavior="padding" style={styles.single}>
      <ScrollView
        ref={scrollRef}
        scrollEventThrottle={16}
        scrollEnabled={scrollEnabled}
        onScroll={onScroll}
        onScrollBeginDrag={onScrollBeginDrag}
        onLayout={onScrollLayout}
        onContentSizeChange={onContentSizeChange}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: selecting ? 180 : FAB_CLEARANCE, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} enabled={scrollEnabled} tintColor={colors.accent} colors={[colors.accent]} />}>
        {isError && tasks.length === 0 ? (
          <EmptyState
            icon="cloud-off" title="불러오지 못했습니다" message="인터넷 연결을 확인한 뒤 다시 시도해 주세요."
            action={<Button label="다시 시도" kind="secondary" onPress={refresh} />} />
        ) : (
          // Cards on the canvas: 지난 일 · (habits above) · 할 일 (one sortable list) · (habits below) · 완료. Each day
          // slides in from the side it came from.
          <Animated.View
            key={dayIso} style={styles.cards}
            entering={reduced ? undefined : (isToday && !picked ? FadeIn.duration(120) : (direction > 0 ? SlideInRight : SlideInLeft).duration(180))}>
            {top}
            {habitsPosition === 'top' ? <TodayHabits habits={activeHabits} details={habitDetails} dates={habitDates} readOnly={habitsReadOnly} /> : null}
            {grouped && !emptyLine ? (
              <>
                {mitList.length ? (
                  <SectionCard>
                    <TaskRows
                      model={dayModel} onOrderChange={reorderToday} tasks={mitList} variant="today" hideDate={!isToday} nowTaskId={nowTaskId}
                      selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                  </SectionCard>
                ) : null}
                {displayGroups.length ? (
                  <TodayGroups
                    groups={displayGroups} model={dayModel} selectedIds={selectedIds} onToggleSelect={toggleSelect} onStartSelect={startSelect}
                    focusedTaskId={cursor.focusedId} todayIso={todayIso} dayIso={dayIso} isToday={isToday} hideDate={!isToday}
                    onOrderChange={reorderToday} nowTaskId={nowTaskId} />
                ) : null}
                {eveningTasks.length ? (
                  <SectionCard title="저녁" titleTone="faint">
                    <TaskRows
                      model={dayModel} onOrderChange={reorderToday} tasks={eveningTasks} variant="today" hideDate={!isToday} nowTaskId={nowTaskId}
                      selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                  </SectionCard>
                ) : null}
                {showListHabits ? (
                  <SectionCard><TodayHabits habits={listHabits} details={habitDetails} dates={habitDates} asList readOnly={habitsReadOnly} /></SectionCard>
                ) : null}
              </>
            ) : holdOrder || (!emptyLine && !todayEntries.length) ? null : (
              // No heading: the card itself sets the list apart from 지난 일 and the habits around it.
              <SectionCard>
                {emptyLine ? (
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={`${dayLabel} 할 일 추가`}
                    onPress={() => {
                      haptic.tap();
                      quickAdd.open({ dueToday: true, dueDate: isToday ? undefined : dayIso });
                    }}
                    style={({ pressed }) => [styles.emptyPress, { opacity: pressed ? 0.6 : 1 }]}>
                    <Txt variant="body" tone="muted" style={styles.emptyLine}>{emptyLine}</Txt>
                  </Pressable>
                ) : selecting ? (
                  <TaskRows
                    model={dayModel} tasks={todayList} variant="today" hideDate={!isToday} nowTaskId={nowTaskId}
                    selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                ) : (
                  // Tasks and habit rows in one order: hold and drag moves any of them among the others.
                  <TodayList
                    habitsReadOnly={habitsReadOnly} hideDate={!isToday} entries={todayEntries} model={dayModel}
                    habitDetails={habitDetails} habitDates={habitDates}
                    onReorder={reorderEntries} onStartSelect={startSelect} nowTaskId={nowTaskId} focusedTaskId={cursor.focusedId} />
                )}
              </SectionCard>
            )}
            {repeatPreviews.length && !selecting ? (
              <SectionCard title="반복 예정" titleTone="faint" count={repeatPreviews.length}>
                {repeatPreviews.map((task, index) => (
                  <RepeatPreview key={task.id} task={task} timeFormat={prefs.timeFormat} isLast={index === repeatPreviews.length - 1} />
                ))}
              </SectionCard>
            ) : null}
            {habitsPosition === 'bottom' ? <TodayHabits habits={activeHabits} details={habitDetails} dates={habitDates} readOnly={habitsReadOnly} /> : null}
            {!selecting ? <DoneToday items={done} dayLabel={dayLabel} isToday={isToday} /> : null}
          </Animated.View>
        )}
      </ScrollView>
    </KeyboardAvoidingView></SortScrollContext.Provider></TaskWaitContext.Provider>
  );

  return (
    <TaskSelectionContext.Provider value={selection}><Screen maxWidth={twoPane ? PANE_FRAME_MAX : undefined}>
      {/* Swiping the app bar steps ±1 day; swiping the week strip steps ±1 week. Rows below keep their own swipes. */}
      <DaySwipe onStep={stepDay}>
        <TodayHeader
          date={day} isToday={isToday} dayLabel={dayLabel} progress={progress} onMore={openMenu} onAi={openAssistant}
          onSettings={openSettings} moreActive={selecting || sort !== 'schedule' || grouping !== 'none' || mainView !== 'list'}
          dayKind={dayKind} onToggleDayKind={toggleDayKind}
          onDayKindLongPress={() => setDayKindsOpen(true)} onPickDate={openDatePicker} onToday={() => showDay(date)} />
      </DaySwipe>
      {mainView === 'matrix' ? null : (
        <DaySwipe onStep={stepWeek}>
          <DateStrip
            selected={day} today={date} startOfWeek={prefs.startOfWeek} busy={busyDays} onSelect={showDay}
            onSelectedPress={() => (isToday ? openDatePicker() : showDay(date))} />
        </DaySwipe>
      )}
      <UpdateBanner />
      {selecting || !isToday ? null : <RoutineBar />}
      <View style={twoPane ? styles.panes : styles.single}>
        <View style={twoPane ? { width: twoPane.listWidth } : styles.single}>
          {isLoading ? <Loading /> : mainView === 'list' ? list : (
            <>
              {top}
              {mainView === 'timeline' ? timeline : (
                <EisenhowerView
                  roots={roots} subtaskProgress={subtaskProgress} refreshing={refreshing} onRefresh={refresh}
                  keyboardActive={isFocused && mainView === 'matrix' && !planning && !menuOpen} />
              )}
            </>
          )}

          <SelectionBatchBar selection={selection} inView={visibleListTasks} />
        </View>
        {twoPane ? (
          <View style={[styles.side, { borderLeftColor: colors.border }]}>
            {isLoading ? null : timeline}
          </View>
        ) : null}
      </View>

      <PlanDaySheet
        visible={planning} onClose={() => setPlanning(false)} initialTab={planInitialTab}
        overdue={allOverdue} allOpen={tasks} openRoots={roots} subtaskProgress={subtaskProgress} />

      <TaskListSheets sheets={listSheets} onStartSelect={startSelect} />

      <Sheet visible={pickingDate} onClose={() => setPickingDate(false)} title="날짜 고르기">
        {pickingDate ? (
          <MonthCalendar
            initial={day} month={pickerMonth} selected={day} today={date} dayDots={pickerDayDots}
            onMonthChange={setPickerMonth}
            onSelect={(next) => {
              setPickingDate(false);
              showDay(next);
            }} />
        ) : null}
      </Sheet>
      <DayKindCalendarSheet visible={dayKindsOpen} onClose={() => setDayKindsOpen(false)} initial={day} />

      <TodayMenu
        visible={menuOpen} onClose={() => setMenuOpen(false)}
        view={mainView} views={twoPane ? ['list', 'matrix'] : ['list', 'timeline', 'matrix']} onView={switchView}
        grouping={grouping} onGrouping={setGrouping} sort={sort} onSort={chooseSort}
        onResetManualOrder={sort === 'manual' ? resetManualOrder : undefined}
        habitsPosition={prefs.todayHabitsPosition} onHabitsPosition={(todayHabitsPosition) => setPersonalPrefs({ todayHabitsPosition })}
        hasHabits={hasHabits}
        onSearch={() => router.push('/search')}
        onPlan={() => openPlanning()}
        onDefer={isToday && remaining > 0 ? deferRemainingToTomorrow : undefined}
        onSelect={mainView === 'list' && (selecting || allVisibleToday.length > 1) ? () => {
          haptic.tap();
          if (selecting) clearSelection();
          else selection.enter();
        } : undefined}
        selecting={selecting}
        onShare={shareToday} dayLabel={dayLabel} estimatedMinutes={estimatedMinutes} />
    </Screen></TaskSelectionContext.Provider>
  );
}

const styles = StyleSheet.create({
  single: { flex: 1 },
  panes: { flex: 1, flexDirection: 'row' },
  side: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth },
  cards: { gap: CARD_GAP, paddingTop: 2 },
  overdueAbove: { marginBottom: CARD_GAP },
  emptyPress: { paddingHorizontal: space.xl, paddingVertical: space.xxl },
  emptyLine: { textAlign: 'center' },
});
