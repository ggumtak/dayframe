import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  BackHandler, KeyboardAvoidingView, RefreshControl, type ScrollViewInstance, Share, StyleSheet, View,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { SortScrollContext } from '@/components/SortableList';
import { Button, EmptyState, Loading, Screen, Txt } from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { useHabitDetails, useHabits } from '@/data/habits';
import { byPosition, byPriority, bySchedule, useDoneToday, useProjects, useSubtaskProgress, useTaskIndex } from '@/data/tasks';
import { AI_ROUTES } from '@/features/ai';
import { DAY_KIND_LABEL, habitApplies, nextDayKind } from '@/features/dayType/model';
import { setDayKind, useDayKind } from '@/features/dayType/store';
import { useDayTypeFreezes } from '@/features/dayType/useDayTypeFreezes';
import { dayMet } from '@/features/habits/goal';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { WakeRoutineButton } from '@/features/habits/WakeRoutineButton';
import { TodayHabits } from '@/features/habits/TodayHabits';
import {
  type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor,
  useScreenContext, useScreenFocused, useTaskShortcuts,
} from '@/features/keyboard';
import { FAB_CLEARANCE, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { BatchBar } from '@/features/tasks/BatchBar';
import { groupDoneToday } from '@/features/tasks/doneGrouping';
import { DoneToday } from '@/features/tasks/DoneToday';
import { EisenhowerView } from '@/features/tasks/EisenhowerView';
import { useDailyFocus } from '@/features/tasks/mitStore';
import { OverdueBar } from '@/features/tasks/OverdueBar';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { afterParents, chainStatuses, type TaskLink } from '@/features/tasks/taskChain';
import { RoutineRunEntry } from '@/features/routineRun/RoutineRunEntry';
import { taskLinks, TaskWaitContext } from '@/features/tasks/taskLinks';
import { Timeline } from '@/features/tasks/Timeline';
import { toggleTodayGroupFold, useTodayFoldedGroups } from '@/features/tasks/todayFold';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { manualRank, withSectionOrder } from '@/features/tasks/todayOrder';
import { TodayGroups } from '@/features/tasks/TodayGroups';
import {
  buildShareText, buildTodayGroups, createTodayReuser, dayProgress, deriveToday, partitionDailyFocus, pickNowTask,
  type TodayGroup, type TodayGrouping, withoutTask,
} from '@/features/tasks/todayList';
import { useScreenDefaults } from '@/features/tasks/useScreenDefaults';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { QuickHabitsStrip } from '@/features/rpg/QuickHabitsStrip';
import { NowBlock } from '@/features/today/NowBlock';
import { TodayHeader } from '@/features/today/TodayHeader';
import {
  isTodayGrouping, isTodaySort, isTodayView, TodayMenu, type TodaySort, type TodayView,
} from '@/features/today/TodayMenu';
import { UpdateBanner } from '@/features/update/UpdateBanner';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueBucket, formatTime, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { PANE_FRAME_MAX } from '@/lib/layout';
import { useLayout } from '@/lib/layoutContext';
import { usePersistentState } from '@/lib/persist';
import type { Habit, Task, TaskPatch } from '@/lib/shared';
import { bySmartRank } from '@/lib/smart';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

const taskId = (task: Task) => task.id;

const NO_HABITS: Habit[] = [];

function snapshotSchedule(task: Task): TaskPatch {
  return {
    due_at: task.due_at,
    all_day: task.all_day,
    recurrence_rule: task.recurrence_rule,
    recurrence_mode: task.recurrence_mode,
    recurrence_local_time: task.recurrence_local_time,
  };
}

/** The groups without the 지금 task (it is shown above them), dropping a group it leaves empty. */
function groupsWithout(groups: TodayGroup[], task: Task | null): TodayGroup[] {
  if (!task) return groups;
  let changed = false;
  const next: TodayGroup[] = [];
  for (const group of groups) {
    const overdue = withoutTask(group.overdue, task);
    const due = withoutTask(group.due, task);
    if (overdue === group.overdue && due === group.due) {
      next.push(group);
      continue;
    }
    changed = true;
    if (overdue.length + due.length > 0) next.push({ ...group, overdue, due });
  }
  return changed ? next : groups;
}

/**
 * 오늘 (타임페이지): the date, 지금 (the one task to do now), 지난 일 when something is overdue, then one quiet list of
 * today's tasks (pinned MITs first, 저녁 last), the habit circles and a folded 완료 line. Everything secondary lives in
 * the 더 보기 menu.
 */
export default function Today() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  useScreenContext('today', isFocused);
  const prefs = usePersonalPrefs();
  const { tasks, roots, byId, isLoading, isError, refetch } = useTaskIndex();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const { data: sessions } = useFocusSessions();
  const done = useDoneToday();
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
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollMetrics = useRef({ y: 0, max: 0 });
  const sortScroll = useMemo(() => ({ ref: scrollRef, metrics: scrollMetrics }), []);
  useTabScrollTop('index', scrollRef);
  const { data: projects } = useProjects();

  const minute = useMinute();
  const timeZone = deviceTimeZone();
  const nowInstant = useMemo(() => Temporal.Instant.fromEpochMilliseconds(minute * 60_000), [minute]);
  const date = useMemo(() => logicalToday(timeZone, prefs.dayStartHour, nowInstant), [timeZone, prefs.dayStartHour, nowInstant]);
  const todayIso = date.toString();
  const zonedNow = useMemo(() => nowInstant.toZonedDateTimeISO(timeZone), [nowInstant, timeZone]);
  const nowMinutes = zonedNow.hour * 60 + zonedNow.minute;
  const nowHour = zonedNow.hour;

  const foldedGroups = useTodayFoldedGroups(todayIso);
  const overdueOpen = !foldedGroups.has('overdue-rows');
  // 주간 근무 / 24시간 근무 / 쉬는 날: the owner says which today is, and only the habits of that kind of day are shown.
  const dayKind = useDayKind(todayIso);
  const habitMeta = useHabitMetaMap();
  const { startedHabits, habitDates } = useMemo(() => {
    const habitDates = new Map<string, string>();
    const startedHabits = (habitData ?? []).filter(habit => {
      if (habit.archived_at) return false;
      const day = habitDates.get(habit.timezone) ?? logicalToday(habit.timezone, prefs.dayStartHour, nowInstant).toString();
      habitDates.set(habit.timezone, day);
      return habit.start_date <= day;
    });
    return { startedHabits, habitDates };
  }, [habitData, prefs.dayStartHour, nowInstant]);
  const activeHabits = useMemo(() => startedHabits.filter(habit => habitApplies(habitMeta[habit.id], dayKind)),
    [startedHabits, habitMeta, dayKind]);
  const habitDetails = useHabitDetails(startedHabits);
  useDayTypeFreezes(startedHabits, habitDetails, todayIso);
  const toggleDayKind = () => {
    haptic.tap();
    const next = nextDayKind(dayKind);
    setDayKind(todayIso, next);
    showToast(next === 'rest' ? '오늘은 쉬는 날로 바꿨어요.' : `오늘은 ${DAY_KIND_LABEL[next]}하는 날로 바꿨어요.`);
  };
  const hasHabits = activeHabits.length > 0;
  // 할 일 목록 표시: the habits are rows of the list, so they count toward the day like tasks do.
  const listHabits = prefs.todayHabitsPosition === 'list' ? activeHabits : NO_HABITS;
  const listHabitsDone = listHabits.filter(habit => dayMet(habit, habitDetails.get(habit.id)?.logs.find(
    log => log.log_date === habitDates.get(habit.timezone)
  ))).length;
  const dailyFocus = useDailyFocus(todayIso);
  useScreenDefaults({ dueToday: true });

  const selecting = selectedIds !== null;

  // Selection mode: Android back clears the selection first, and leaving the tab clears it (B4).
  useFocusEffect(useCallback(() => {
    if (!selecting) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedIds(null);
      return true;
    });
    return () => back.remove();
  }, [selecting]));
  useFocusEffect(useCallback(() => () => setSelectedIds(null), []));

  const smartNowMs = sort === 'smart' ? minute * 60_000 : 0;
  const savedOrder = todayOrder.useValue();
  const compareManual = useMemo(() => manualRank(savedOrder), [savedOrder]);
  const compare = useMemo(() => {
    if (sort === 'manual') return (a: Task, b: Task) => compareManual(a, b) || byPosition(a, b);
    if (sort === 'priority') return byPriority;
    if (sort === 'schedule') return bySchedule;
    const context = { subtaskProgress, nowMs: smartNowMs };
    return (a: Task, b: Task) => bySmartRank(a, b, context);
  }, [sort, compareManual, subtaskProgress, smartNowMs]);
  const projectIds = useMemo(() => (projects ?? []).map((project) => project.id), [projects]);

  const [reuseToday] = useState(createTodayReuser);
  const { overdue, due } = useMemo(
    () => reuseToday(deriveToday(tasks, compare, projectIds, minute * 60_000, grouping, prefs.dayStartHour)),
    [reuseToday, tasks, compare, projectIds, minute, grouping, prefs.dayStartHour],
  );
  const allVisibleToday = useMemo(() => [...overdue, ...due], [overdue, due]);
  const grouped = grouping !== 'none';

  // Start conditions ("명상하기 완료 후"): which of today's tasks still wait, and which have just had their turn come.
  const links = taskLinks.useValue();
  const { chain, waitLabels } = useMemo(() => {
    const habitById = new Map(activeHabits.map(habit => [habit.id, habit]));
    const blocks = (link: TaskLink) => {
      if (link.kind === 'habit') {
        const habit = habitById.get(link.id);
        return !!habit && !dayMet(habit, habitDetails.get(habit.id)?.logs.find(log => log.log_date === habitDates.get(habit.timezone)));
      }
      // A repeating task that has moved on to a later day was done for today.
      const parent = byId.get(link.id);
      return !!parent && !(parent.recurrence_rule && dueBucket(parent) === 'upcoming');
    };
    const chain = chainStatuses(allVisibleToday.map(taskId), links, blocks);
    const waitLabels = new Map<string, string>();
    for (const [id, status] of chain) {
      const link = links[id];
      if (status !== 'waiting' || !link) continue;
      const name = link.kind === 'habit' ? habitById.get(link.id)?.name : byId.get(link.id)?.title;
      if (name) waitLabels.set(id, name + ' 완료 후');
    }
    return { chain, waitLabels };
  }, [activeHabits, habitDetails, habitDates, byId, allVisibleToday, links]);

  const { mitTasks, eveningTasks, restDue } = useMemo(
    () => partitionDailyFocus([], due, dailyFocus.mitIds, dailyFocus.eveningIds),
    [due, dailyFocus.mitIds, dailyFocus.eveningIds],
  );

  const baseGroups = useMemo(() => grouped ? buildTodayGroups([], restDue, projectIds, grouping) : [],
    [grouped, restDue, projectIds, grouping]);

  const nowTask = useMemo(() => {
    if (selecting) return null;
    const ordered = grouped
      ? [...mitTasks, ...baseGroups.flatMap((group) => [...group.overdue, ...group.due]), ...eveningTasks]
      : [...mitTasks, ...restDue, ...eveningTasks];
    return pickNowTask(due, mitTasks, nowMinutes, ordered, chain);
  }, [selecting, grouped, mitTasks, baseGroups, eveningTasks, restDue, due, nowMinutes, chain]);

  const mitList = useMemo(() => {
    const list = withoutTask(mitTasks, nowTask);
    return sort === 'manual' ? [...list].sort(compareManual) : list;
  }, [mitTasks, nowTask, sort, compareManual]);
  const dayList = useMemo(() => withoutTask(restDue, nowTask), [restDue, nowTask]);
  const eveningList = useMemo(() => withoutTask(eveningTasks, nowTask), [eveningTasks, nowTask]);
  const displayGroups = useMemo(() => groupsWithout(baseGroups, nowTask), [baseGroups, nowTask]);
  const flatList = useMemo(() => {
    const rows = [...mitList, ...dayList];
    return afterParents(sort === 'manual' ? rows.sort(compareManual) : rows, links);
  }, [mitList, dayList, sort, compareManual, links]);
  const reorderToday = useCallback((rows: Task[]) => {
    const visible = nowTask ? [nowTask, ...allVisibleToday.filter(t => t.id !== nowTask.id)] : allVisibleToday;
    todayOrder.set(withSectionOrder(visible.map(taskId), rows.map(taskId)));
    setSort('manual');
  }, [nowTask, allVisibleToday, setSort]);

  const visibleListTasks = useMemo(() => {
    if (mainView !== 'list') return [];
    const past = selecting || overdueOpen ? overdue : [];
    if (!grouped) return [...past, ...flatList, ...eveningList];
    const daytime = displayGroups.flatMap((group) => (
      !selecting && foldedGroups.has(group.key) ? [] : [...group.overdue, ...group.due]
    ));
    return [...past, ...mitList, ...daytime, ...eveningList];
  }, [mainView, overdue, overdueOpen, grouped, flatList, eveningList, displayGroups, selecting, foldedGroups, mitList]);

  const keyboardTasks = useMemo(
    () => nowTask ? [nowTask, ...visibleListTasks] : visibleListTasks,
    [nowTask, visibleListTasks],
  );
  const cursor = useListCursor(keyboardTasks, taskId, {
    enabled: isFocused && mainView === 'list',
    scrollRef,
    estimatedRowHeight: 49,
    headerOffset: 150,
  });

  const remaining = overdue.length + due.length;
  const doneTopLevel = useMemo(() => groupDoneToday(done), [done]);
  const progress = dayProgress(remaining + listHabits.length - listHabitsDone, doneTopLevel.length + listHabitsDone);

  const selectedTasks = useMemo(
    () => (selectedIds ? allVisibleToday.filter((t) => selectedIds.has(t.id)) : []),
    [selectedIds, allVisibleToday],
  );

  const toggleSelect = useCallback((task: Task) => {
    setSelectedIds((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(task.id)) next.delete(task.id);
      else next.add(task.id);
      return next;
    });
  }, []);

  const startSelect = useCallback((task: Task) => {
    setSelectedIds(new Set([task.id]));
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const moveOverdue = useCallback(() => {
    if (!overdue.length) return;
    const snapshots = overdue.map((task) => ({ id: task.id, patch: snapshotSchedule(task) }));
    haptic.success();
    flow.rescheduleOverdue();
    showToast(`기한 지난 할 일 ${overdue.length}개를 오늘로 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const snap of snapshots) flow.update(snap.id, snap.patch);
      },
    });
  }, [flow, overdue]);

  const deferRemainingToTomorrow = useCallback(() => {
    if (!allVisibleToday.length) return;
    const tomorrow = date.add({ days: 1 });
    const snapshots = allVisibleToday.map((task) => ({ id: task.id, patch: snapshotSchedule(task) }));
    haptic.success();
    for (const task of allVisibleToday) {
      flow.reschedule(task, tomorrow);
    }
    showToast(`남은 할 일 ${allVisibleToday.length}개를 내일로 미뤘습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const snap of snapshots) flow.update(snap.id, snap.patch);
      },
    });
  }, [allVisibleToday, date, flow]);

  const openPlanning = useCallback((initialTab?: 'overdue' | 'suggest') => {
    haptic.tap();
    setPlanInitialTab(initialTab);
    setPlanning(true);
  }, []);

  const openAssistant = () => router.push(AI_ROUTES.hub);
  const openMenu = useCallback(() => {
    haptic.tap();
    setMenuOpen(true);
  }, []);

  const handleAddSubtask = useCallback((task: Task) => {
    quickAdd.open({ parentTaskId: task.id });
  }, [quickAdd]);

  const switchView = useCallback((next: TodayView) => {
    setSelectedIds(null);
    setView(next);
  }, [setView]);

  const handleTodayKey = useCallback((event: HardwareKeyEvent): boolean => {
    if (event.editing || event.modal) return false;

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
  }, [twoPane, mainView, switchView, openPlanning, openMenu, overdue.length, moveOverdue, refresh]);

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
      date, overdue, due,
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
    quickAdd.open({ dueToday: true, initialText: '오늘 ' + clock + ' ' });
  };

  const rescheduleOnTimeline = (task: Task, minutes: number) => {
    const prevPatch = snapshotSchedule(task);
    flow.reschedule(task, date, minutes);
    const label = formatTime(minutes, prefs.timeFormat);
    showToast(`‘${task.title}’${josa(task.title, '을/를')} ${label}${josa(label, '으로/로')} 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => flow.update(task.id, prevPatch),
    });
  };

  const habitsPosition = hasHabits && !selecting ? prefs.todayHabitsPosition : 'hidden';

  // 지금, then 지난 일: above the list (scrolling with it) and above the timeline and the matrix.
  const showOverdueRow = overdue.length > 0;
  const top = (
    <>
      {nowTask ? (
        <NowBlock
          task={nowTask} timeFormat={prefs.timeFormat} onOpen={listModel.open} onComplete={flow.complete}
          onMenu={listSheets.setMenu} focused={cursor.focusedId === nowTask.id} />
      ) : null}
      {showOverdueRow ? (
        mainView === 'list' ? <>
          <OverdueBar count={overdue.length} open={selecting || overdueOpen}
            onToggle={selecting ? undefined : () => toggleTodayGroupFold('overdue-rows', todayIso)}
            onSpread={() => openPlanning('overdue')} onMoveToday={moveOverdue} />
          {selecting || overdueOpen ? <TaskRows model={listModel} onOrderChange={reorderToday} tasks={overdue} variant="today"
            selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} /> : null}
        </> : <OverdueBar count={overdue.length} onOpen={() => openPlanning('overdue')} openLabel={`지난 일 ${overdue.length}개 정리`} separator />
      ) : null}
    </>
  );

  const listCount = grouped
    ? mitList.length + displayGroups.length + eveningList.length
    : flatList.length + eveningList.length;
  const showListHabits = !selecting && listHabits.length > 0;
  const emptyLine = listCount > 0 || nowTask || showListHabits ? null : overdue.length > 0 ? null : done.length > 0 ? '모두 끝냈습니다' : '오늘 할 일 없음';

  const timeline = (
    <Timeline
      tasks={due} sessions={sessions ?? []} timeZone={timeZone} overdueCount={0}
      completedToday={done}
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
        onScroll={({ nativeEvent: e }) => {
          scrollMetrics.current = { y: e.contentOffset.y, max: Math.max(0, e.contentSize.height - e.layoutMeasurement.height) };
        }}
        onContentSizeChange={(_w, h) => scrollRef.current?.measureInWindow((_x, _y, _width, height) => {
          scrollMetrics.current.max = Math.max(0, h - height);
        })}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: selecting ? 180 : FAB_CLEARANCE, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}>
        {isError && tasks.length === 0 ? (
          <EmptyState
            icon="cloud-off" title="불러오지 못했습니다" message="인터넷 연결을 확인한 뒤 다시 시도해 주세요."
            action={<Button label="다시 시도" kind="secondary" onPress={refresh} />} />
        ) : (
          <>
            {!selecting ? <QuickHabitsStrip /> : null}
            {top}
            {habitsPosition === 'top' ? <TodayHabits habits={activeHabits} details={habitDetails} dates={habitDates} /> : null}
            {!selecting && !grouped && (flatList.length > 0 || showListHabits) ? (
              <View style={styles.sectionHeader}>
                <Txt variant="eyebrow" tone="muted" accessibilityRole="header">오늘 할 일</Txt>
                <Txt variant="caption" tone="faint" tabular>{flatList.length + (showListHabits ? listHabits.length : 0)}</Txt>
              </View>
            ) : null}
            {emptyLine ? (
              <Txt variant="body" tone="muted" style={styles.emptyLine}>{emptyLine}</Txt>
            ) : grouped ? (
              <>
                {mitList.length ? (
                  <TaskRows
                    model={listModel} onOrderChange={reorderToday} tasks={mitList} variant="today"
                    selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                ) : null}
                {displayGroups.length ? (
                  <TodayGroups
                    groups={displayGroups} model={listModel} selectedIds={selectedIds} onToggleSelect={toggleSelect} onStartSelect={startSelect}
                    focusedTaskId={cursor.focusedId} todayIso={todayIso} onOrderChange={reorderToday} />
                ) : null}
              </>
            ) : flatList.length ? (
              <TaskRows
                model={listModel} onOrderChange={reorderToday} tasks={flatList} variant="today"
                selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
            ) : null}
            {showListHabits ? <TodayHabits habits={listHabits} details={habitDetails} dates={habitDates} asList /> : null}
            {!emptyLine && eveningList.length ? (
              <>
                <Txt variant="eyebrow" tone="faint" accessibilityRole="header" style={styles.evening}>저녁</Txt>
                <TaskRows
                  model={listModel} onOrderChange={reorderToday} tasks={eveningList} variant="today"
                  selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
              </>
            ) : null}
            {habitsPosition === 'bottom' ? <TodayHabits habits={activeHabits} details={habitDetails} dates={habitDates} /> : null}
            {!selecting ? <DoneToday items={done} /> : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView></SortScrollContext.Provider></TaskWaitContext.Provider>
  );

  return (
    <Screen maxWidth={twoPane ? PANE_FRAME_MAX : undefined}>
      <TodayHeader date={date} progress={progress} onMore={openMenu} onAi={openAssistant} moreActive={selecting}
        dayKind={dayKind} onToggleDayKind={toggleDayKind} />
      <UpdateBanner />
      <WakeRoutineButton habits={activeHabits} />
      {selecting ? null : <RoutineRunEntry />}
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

          {selectedIds ? (
            <BatchBar
              selected={selectedTasks}
              totalCount={visibleListTasks.length}
              onSelectAll={() => {
                haptic.tap();
                setSelectedIds((prev) => (
                  prev && prev.size === visibleListTasks.length ? new Set() : new Set(visibleListTasks.map((t) => t.id))
                ));
              }}
              onCancel={() => setSelectedIds(null)} />
          ) : null}
        </View>
        {twoPane ? (
          <View style={[styles.side, { borderLeftColor: colors.border }]}>
            {isLoading ? null : timeline}
          </View>
        ) : null}
      </View>

      <PlanDaySheet
        visible={planning} onClose={() => setPlanning(false)} initialTab={planInitialTab}
        overdue={overdue} allOpen={tasks} openRoots={roots} subtaskProgress={subtaskProgress} />

      <TaskListSheets sheets={listSheets} onStartSelect={startSelect} />

      {menuOpen ? (
        <TodayMenu
          visible onClose={() => setMenuOpen(false)}
          view={mainView} views={twoPane ? ['list', 'matrix'] : ['list', 'timeline', 'matrix']} onView={switchView}
          grouping={grouping} onGrouping={setGrouping} sort={sort} onSort={setSort}
          habitsPosition={prefs.todayHabitsPosition} onHabitsPosition={(todayHabitsPosition) => setPersonalPrefs({ todayHabitsPosition })}
          hasHabits={hasHabits}
          onSearch={() => router.push('/search')}
          onPlan={() => openPlanning()}
          onDefer={nowHour >= 18 && remaining > 0 ? deferRemainingToTomorrow : undefined}
          onSelect={mainView === 'list' && (selecting || allVisibleToday.length > 1) ? () => {
            haptic.tap();
            setSelectedIds((prev) => (prev ? null : new Set()));
          } : undefined}
          selecting={selecting}
          onShare={shareToday}
          onSettings={() => router.push('/settings')} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  single: { flex: 1 },
  panes: { flex: 1, flexDirection: 'row' },
  side: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth },
  emptyLine: { textAlign: 'center', paddingHorizontal: space.xl, paddingVertical: space.xxl * 1.5 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xs,
  },
  evening: { paddingHorizontal: space.lg, paddingTop: space.xl, paddingBottom: space.xs },
});
