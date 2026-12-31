import { CheckOnlyCard } from '@/features/tasks/CheckOnlyCard';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { useTaskKinds } from '@/features/tasks/useTaskKinds';
import { useAssistantSource } from '@/features/ai/assistantSource';
import { router, useLocalSearchParams } from 'expo-router';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable, type ScrollViewInstance, Share, StyleSheet, View,
} from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';
import Animated, { SlideInLeft, SlideInRight } from 'react-native-reanimated';

import { MonthCalendar } from '@/components/MonthCalendar';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { SortScrollContext, useSortScroll } from '@/components/SortableList';
import { Button, EmptyState, Loading, Screen, SectionCard, Sheet, Txt } from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { useHabitActions, useHabitDetails, useHabits } from '@/data/habits';
import { HabitHistoryRetry } from '@/features/habits/HabitHistoryRetry';
import { byPosition, byPriority, bySchedule, useDoneOn, useTaskActions } from '@/data/tasks';
import { AI_ROUTES } from '@/features/ai';
import {
  pasteHabitsFromClipboard, pasteLocationLabel, pasteTasksFromClipboard, useItemClipboard,
} from '@/features/clipboard/itemClipboard';
import { PasteBanner } from '@/features/clipboard/PasteBanner';
import { DayKindPickerSheet, useDayKindToggle } from '@/features/dayType/DayKindChip';
import { DayKindCalendarSheet, DayKindManageSheet } from '@/features/dayType/DayKindSettings';
import { allDayKinds } from '@/features/dayType/model';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useDayTypeFreezes } from '@/features/dayType/useDayTypeFreezes';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitOrder } from '@/features/habits/habitOrder';
import { habitPriority, priorityHabits } from '@/features/habits/priority';
import { habitDisplayOrder, habitTimeGroup } from '@/features/habits/layout';
import { habitDayStatus, habitsCheckableOn, showsToday } from '@/features/habits/schedule';
import { TodayHabits } from '@/features/habits/TodayHabits';
import {
  type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor,
  useAddShortcut, useScreenContext, useScreenFocused, useTaskShortcuts, viewStep,
} from '@/features/keyboard';
import { FAB_CLEARANCE, FAB_MARGIN, FAB_SIZE, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { PICK_TITLE, ResolutionPicker, TodayResolution, useNoResolution } from '@/features/insights/TodayResolution';
import { TodayPlans, TodayReading } from '@/features/reading/TodayPlans';
import { RoutineBar } from '@/features/routineRun/RoutineBar';
import { useRoutineRun } from '@/features/routineRun/run';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { useBatchBarSpace } from '@/features/tasks/batchBarSpace';
import { groupDoneToday } from '@/features/tasks/doneGrouping';
import { DoneToday, openDoneToday } from '@/features/tasks/DoneToday';
import { useOverdueDelete } from '@/features/tasks/DeleteOverdueSheet';
import { OverdueBar } from '@/features/tasks/OverdueBar';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { planningUntimed } from '@/features/planning/copy';
import { EveningPlanEntry, PlanningEntry, PlanningEveningEntry } from '@/features/planning/PlanningEntry';
import * as feedbackCopy from '@/features/planning/feedbackCopy';
import { FeedbackLine } from '@/features/planning/FeedbackLine';
import { usePlanningBoundIds } from '@/features/planning/usePlanningRoles';
import { RepeatPreview } from '@/features/tasks/RepeatPreview';
import { TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { nextTasks, taskWindow, todayChain } from '@/features/tasks/nextTask';
import { TaskElapsedContext, taskLinks, TaskWaitContext } from '@/features/tasks/taskLinks';
import { toggleTodayGroupFold, useTodayFoldedGroups } from '@/features/tasks/todayFold';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { arrangeToday, arrangeTodayEntries, habitKey, leadSchedule, manualRank, orderAfterDrop, partitionKinds, priorityEntries } from '@/features/tasks/todayOrder';
import { TodayGroups } from '@/features/tasks/TodayGroups';
import {
  buildShareText, buildTodayGroups, createRowContextReuser, createTodayReuser, dayQuickAddDefaults, dayWord, filterTasksByTimeSlot,
  groupByPriority, groupByTimeOfDay, overdueMoveCount, partitionDailyFocus, shownTasks, splitToday, todayBadge, timeSlotCounts, tomorrowChoices,
  type TodayGrouping, type TodayTimeSlot,
} from '@/features/tasks/todayList';
import { useScreenDefaults } from '@/features/tasks/useScreenDefaults';
import { timeChangeScope } from '@/features/tasks/useTaskFlow';
import { TaskSelectionContext, useTaskSelection } from '@/features/tasks/useTaskSelection';
import { DaySwipe } from '@/features/today/DateStrip';
import { habitRemaining } from '@/features/habits/remaining';
import { DayPanel } from '@/features/today/DayPanel';
import { DaySummary } from '@/features/today/DaySummary';
import { QuietLine } from '@/features/today/QuietLine';
import { SectionLine } from '@/features/today/SectionLine';
import { closeDrawer } from '@/features/drawer/store';
import { useFocusStatus } from '@/features/focus/runtime';
import { taskRun } from '@/features/taskRun/store';
import { TaskRunBar } from '@/features/taskRun/TaskRunBar';
import { TodayHeader } from '@/features/today/TodayHeader';
import { TodayList, type TodayListEntry } from '@/features/today/TodayList';
import {
  isTodayGrouping, isTodaySort, isTodayView, SLOT_LABELS, TodayMenu, type TodaySort, type TodayView,
} from '@/features/today/TodayMenu';
import { compactTaskSection } from '@/features/today/compactTaskSection';
import { listCue } from '@/features/today/listCue';
import { UpdateBanner } from '@/features/update/UpdateBanner';
import { UnclaimedAdds } from '@/features/widget/UnclaimedAdds';
import { taskDayDots } from '@/lib/calendarDots';
import { useHabitDates, useLogicalTodayKey, useMinute } from '@/lib/clock';
import { deviceTimeZone, formatTime, logicalDayStart, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { PANE_FRAME_MAX } from '@/lib/layout';
import { useLayout } from '@/lib/layoutContext';
import { usePersistentState } from '@/lib/persist';
import { repeatsOn } from '@/lib/occurrences';
import { say } from '@/lib/say';
import { type Habit, nextOccurrence, type Task } from '@/lib/shared';
import { bySmartRank } from '@/lib/smart';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { CARD_GAP, space, useMotion, useTheme } from '@/theme';

// Keep the alternative views out of the initial list render. Metro bundles them locally in native release builds.
const Timeline = lazy(() => import('@/features/tasks/Timeline').then(module => ({ default: module.Timeline })));
const EisenhowerView = lazy(() => import('@/features/tasks/EisenhowerView').then(module => ({ default: module.EisenhowerView })));

const PHONE_VIEWS: readonly TodayView[] = ['list', 'timeline', 'matrix'];
const SPLIT_VIEWS: readonly TodayView[] = ['list', 'matrix'];

const taskId = (task: Task) => task.id;

const noTimeline = () => [];
const NO_HABITS: Habit[] = [];
const EMPTY_IDS: readonly string[] = [];
const EMPTY_TASKS: Task[] = [];
const EMPTY_CHAIN_MAP: ReturnType<typeof todayChain> = new Map();
const EMPTY_WAIT_MAP = new Map<string, string>();
const DAY_SLIDE_RIGHT = SlideInRight.duration(180);
const DAY_SLIDE_LEFT = SlideInLeft.duration(180);

/** What stands above the rows keeps its height while selecting, faded and out of reach, so the held row does not move. */
function Aside({ off, children }: { off: boolean; children: ReactNode }) {
  return (
    <View style={off && styles.aside} pointerEvents={off ? 'none' : 'auto'} accessibilityElementsHidden={off}
      importantForAccessibility={off ? 'no-hide-descendants' : 'auto'}>
      {children}
    </View>
  );
}

/**
 * 할 일: finish one thing now. The date, one line for the day (done, 지난 일, 시간표), then one list of its tasks that can be
 * dragged into any order: the task to do now carries a badge, every row starts itself. Below it quiet lines
 * for what is still open elsewhere (습관, 읽을 책, 피드백) and the folded 완료한 일. The day's count opens 하루 한눈에, and ⋯ says how
 * the list looks.
 */
export default function Today() {
  const batchBarSpace = useBatchBarSpace();
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const isFocused = useScreenFocused();
  useScreenContext('today', isFocused);
  const prefs = usePersonalPrefs();
  const { model: listModel, sheets: listSheets, flow, index, dailyFocus } = useTaskListModel();
  const { tasks, roots, byId, isLoading, isError, refetch } = index;
  const { data: habitData } = useHabits();
  const taskActions = useTaskActions();
  const habitActions = useHabitActions();
  const clipboard = useItemClipboard();
  const quickAdd = useQuickAdd();
  const { progress: subtaskProgress, projectNames } = listModel;

  const [view, setView] = usePersistentState<TodayView>('dayframe-today-view', 'list', isTodayView);
  const { twoPane, widthClass } = useLayout();
  const views = twoPane ? SPLIT_VIEWS : PHONE_VIEWS;
  const mainView: TodayView = twoPane && view === 'timeline' ? 'list' : view;
  // What the button beside the day's count opens. On two panes the timeline already stands beside the list.
  const otherView: TodayView | undefined = mainView !== 'list' ? 'list' : twoPane ? undefined : 'timeline';
  const { data: sessions } = useFocusSessions(twoPane || mainView === 'timeline' ? undefined : noTimeline);
  const phone = widthClass === 'compact';
  const condensed = phone && mainView === 'list';
  const taskSectionStyle = condensed ? compactTaskSection : undefined;
  const [sort, setSort] = usePersistentState<TodaySort>('dayframe-today-sort', 'schedule', isTodaySort);
  const [grouping, setGrouping] = usePersistentState<TodayGrouping>('dayframe-today-group', 'none', isTodayGrouping);
  const [timeTab, setTimeTab] = useState<TodayTimeSlot>('all');
  const [overview, setOverview] = useState(false);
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
  } = useSortScroll(scrollRef, { edgeInsets: { bottom: selecting ? 0 : FAB_SIZE + FAB_MARGIN } });

  const timeZone = deviceTimeZone();
  const clockDay = useLogicalTodayKey(prefs.dayStartHour, timeZone);
  // The day stays put while 스케줄 피드백 has the cursor, so a rollover can't take the field away mid-sentence.
  const [editingDay, setEditingDay] = useState<string>();
  const todayIso = editingDay ?? clockDay;
  const reading = useRef<(day: string) => void>(null);
  const openReading = useCallback((of: string) => reading.current?.(of), []);
  const date = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);
  const dayRefMs = useMemo(
    () => logicalDayStart(date, timeZone, prefs.dayStartHour).epochMilliseconds + 12 * 3_600_000,
    [date, timeZone, prefs.dayStartHour],
  );
  // The day shown (할 일 is one day at a time): today unless another was picked. A picked day is kept only for the day
  // it was picked on, so the screen is back on today after midnight (or the day-start hour) and on every cold start.
  const [picked, setPicked] = useState<{ day: string; on: string } | null>(null);
  const dayIso = picked && picked.on === todayIso ? picked.day : todayIso;
  useEffect(() => {
    resetScroll();
  }, [dayIso, mainView, timeTab, resetScroll]);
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
    setEditingDay(undefined);
    setPicked(iso === clockDay ? null : { day: iso, on: clockDay });
  }, [dayIso, clockDay, clearForDay]);
  const stepDay = useCallback((days: 1 | -1) => showDay(day.add({ days })), [showDay, day]);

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
  const [dayKindManageOpen, setDayKindManageOpen] = useState(false);
  const done = useDoneOn(dayIso);
  const run = useRoutineRun();
  const { isActive: focusing, activeTarget } = useFocusStatus();
  const taskSteps = taskRun.useValue();
  const workingId = !isToday ? undefined : focusing ? (activeTarget?.kind === 'task' ? activeTarget.id : undefined)
    : taskSteps?.date === todayIso ? taskSteps.steps[taskSteps.index]?.id : undefined;
  const workId = (workingId && byId.get(workingId)?.parent_task_id) || workingId;
  const now = useMinute() * 60_000;
  const clockHour = new Date(now).getHours();
  const inEvening = clockHour >= 18 || clockHour < prefs.dayStartHour;
  const noResolution = useNoResolution();
  const [pickingResolution, setPickingResolution] = useState(false);
  const pickResolution = () => setPickingResolution(true);
  // Opens the routine chooser, while there is a routine to start.
  const [openRoutines, setOpenRoutines] = useState<(() => void) | null>(null);
  const offerRoutines = useCallback((open: (() => void) | null) => setOpenRoutines(() => open), []);

  const foldedGroups = useTodayFoldedGroups(todayIso);
  const [expandedPast, setExpandedPast] = useState('');
  // 하루 유형 of the day shown: the owner says which it is (any date), and only that kind's habits are shown.
  const [dayKind, toggleDayKind, dayKindPickerOpen, closeDayKindPicker] = useDayKindToggle(dayIso, dayLabel);
  const dayTypeState = dayTypes.useValue();
  const activeDayKindIds = useMemo(
    () => allDayKinds(dayTypeState.custom, dayTypeState.hiddenBuiltins).map((opt) => opt.id),
    [dayTypeState.custom, dayTypeState.hiddenBuiltins],
  );
  const kindOf = useMemo(() => kindOfDate(dayTypeState), [dayTypeState]);
  const habitMeta = useHabitMetaMap();
  // The two planning habits are pinned entries of their own (top and bottom), never ordinary habit rows,
  // counts, drag order or day-type freezes.
  const planningIds = usePlanningBoundIds();
  const zoneDates = useHabitDates(habitData, prefs.dayStartHour);
  const { startedHabits, habitDates } = useMemo(() => {
    const habitDates = new Map<string, string>();
    // The habits' own order is the one the 습관 tab lists them in: by time group, each habit followed by the ones set to
    // start after it (layout.ts).
    const all = habitData ?? [];
    const live = habitDisplayOrder(all.filter(habit => !habit.archived_at && !planningIds.has(habit.id)), id => habitMeta[id],
      all.map(habit => habit.id));
    const startedHabits = live.filter(habit => {
      let on = habitDates.get(habit.timezone);
      if (!on) {
        const base = habit.timezone === timeZone ? date : Temporal.PlainDate.from(zoneDates.get(habit.timezone)!);
        on = dayOffset === 0 ? base.toString() : base.add({ days: dayOffset }).toString();
        habitDates.set(habit.timezone, on);
      }
      return habit.start_date <= on;
    });
    return { startedHabits, habitDates };
  }, [habitData, habitMeta, planningIds, zoneDates, timeZone, date, dayOffset]);
  const habitDetails = useHabitDetails(startedHabits);
  useDayTypeFreezes(startedHabits, habitDetails, todayIso);
  // How each habit stands today (schedule.ts): off for this kind of day, excused (건너뛰기 / 쉬어가기), done or open.
  const habitStatus = useMemo(() => new Map(startedHabits.map(habit => {
    const on = habitDates.get(habit.timezone) ?? dayIso;
    const log = habitDetails.get(habit.id)?.logs.find(item => item.log_date === on);
    return [habit.id, habitDayStatus(habit, habitMeta[habit.id], log, on, kindOf(on), activeDayKindIds)];
  })), [startedHabits, habitDates, habitDetails, habitMeta, kindOf, dayIso, activeDayKindIds]);
  const scheduledHabits = useMemo(() => startedHabits.filter(habit => habitStatus.get(habit.id) !== 'off'),
    [startedHabits, habitStatus]);
  // A habit skipped (or rested) today leaves 오늘 at once; 실행 취소 on its toast brings it back.
  const savedHabits = habitOrder.useValue();
  const activeHabits = useMemo(() => priorityHabits(
    scheduledHabits.filter(habit => showsToday(habitStatus.get(habit.id) ?? 'off')), habitMeta,
    savedHabits.length > 0 && (prefs.todayHabitsPosition !== 'list' || sort !== 'priority'),
  ), [scheduledHabits, habitStatus, habitMeta, savedHabits, sort, prefs.todayHabitsPosition]);
  const knownHabitIds = useMemo(() => new Set((habitData ?? []).map((habit) => habit.id)), [habitData]);
  const habitGroupMap = useMemo(
    () => new Map(activeHabits.map((habit) => [habit.id, habitTimeGroup(habit.id, (id) => habitMeta[id], knownHabitIds)])),
    [activeHabits, habitMeta, knownHabitIds],
  );
  const hasHabits = scheduledHabits.length > 0;
  // 할 일 목록 표시: the habits are rows of the list, so they count toward the day like tasks do.
  const listHabits = prefs.todayHabitsPosition === 'list' ? activeHabits : NO_HABITS;
  const pendingHabits = useMemo(() => activeHabits.filter(habit => {
    const on = habitDates.get(habit.timezone) ?? dayIso;
    return habitRemaining(habit, habitMeta[habit.id], habitDetails.get(habit.id)?.logs ?? [], on,
      kindOf(on), activeDayKindIds, prefs.startOfWeek);
  }), [activeHabits, habitDates, dayIso, habitMeta, habitDetails, kindOf, activeDayKindIds, prefs.startOfWeek]);
  const highlightedHabit = pendingHabits.find(habit => habitPriority(habitMeta[habit.id]) < 4);
  const listHabitsDone = listHabits.filter(habit => habitStatus.get(habit.id) === 'done').length;
  // A day ahead shows its habits, but they are checked in on their day.
  const habitsReadOnly = !habitsCheckableOn(dayOffset);
  // The + button adds to the day shown (and prefills the active time slot while in the list view).
  const slotDefaults = dayQuickAddDefaults(dayIso, isToday, timeTab);

  const { setTodayFabVisible } = quickAdd;
  useLayoutEffect(() => {
    if (!isFocused || mainView === 'timeline') return;
    setTodayFabVisible(true);
    return () => setTodayFabVisible(false);
  }, [isFocused, mainView, setTodayFabVisible]);

  const smartNowMs = sort === 'smart' ? dayRefMs : 0;
  const savedOrder = todayOrder.useValue();
  // In 직접 정렬 the list waits (a moment, on a cold start) for the saved order, rather than drawing the automatic one and
  // then jumping.
  const orderReady = todayOrder.useHydrated();
  const holdOrder = sort === 'manual' && !orderReady;
  const compareManual = useMemo(() => manualRank(savedOrder), [savedOrder]);
  const compare = useMemo(() => {
    if (sort === 'manual') return (a: Task, b: Task) => compareManual(a, b) || byPosition(a, b);
    if (sort === 'priority') return byPriority;
    if (sort === 'schedule') return bySchedule;
    const context = { subtaskProgress, nowMs: smartNowMs, dayStartHour: prefs.dayStartHour };
    return (a: Task, b: Task) => bySmartRank(a, b, context);
  }, [sort, compareManual, subtaskProgress, smartNowMs, prefs.dayStartHour]);
  const projectIds = useMemo(() => [...projectNames.keys()], [projectNames]);

  const [reuseToday] = useState(createTodayReuser);
  const { overdue, due } = useMemo(
    () => reuseToday({ ...splitToday(tasks, compare, dayRefMs, prefs.dayStartHour, dayOffset), groups: [] }),
    [reuseToday, tasks, compare, dayRefMs, prefs.dayStartHour, dayOffset],
  );
  // Full overdue list for 오늘 정리 even when opened while viewing another day.
  const allOverdue = useMemo(
    () => (isToday ? overdue : splitToday(tasks, compare, dayRefMs, prefs.dayStartHour, 0).overdue),
    [isToday, overdue, tasks, compare, dayRefMs, prefs.dayStartHour],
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
  const pickerDayDots = useMemo(() => {
    if (!pickingDate) return undefined;
    return taskDayDots(tasks, pickerMonth.toPlainDate({ day: 1 }), pickerMonth.toPlainDate({ day: pickerMonth.daysInMonth }), date, nextOccurrence);
  }, [pickingDate, pickerMonth, tasks, date]);
  const grouped = grouping !== 'none';

  // Start conditions ("명상하기 완료 후"): which of today's tasks still wait, and which have just had their turn come.
  const links = taskLinks.useValue();
  const { dayStartHour } = prefs;
  const { chain, waitLabels: labels } = useMemo(() => {
    if (Object.keys(links).length === 0 || allVisibleToday.length === 0) {
      return { chain: EMPTY_CHAIN_MAP, waitLabels: EMPTY_WAIT_MAP };
    }
    const habitById = new Map(activeHabits.map(habit => [habit.id, habit]));
    const doneTaskIds = new Set(done.map((item) => item.completion.task.id));
    const chain = todayChain(allVisibleToday, links, byId, doneTaskIds, habitStatus, dayStartHour, now);
    const waitLabels = new Map<string, string>();
    for (const [id, status] of chain) {
      const link = links[id];
      if (status !== 'waiting' || !link) continue;
      const name = link.kind === 'habit' ? habitById.get(link.id)?.name : byId.get(link.id)?.title;
      if (name) waitLabels.set(id, name + ' 완료 후');
    }
    return { chain, waitLabels: waitLabels.size > 0 ? waitLabels : EMPTY_WAIT_MAP };
  }, [activeHabits, habitStatus, byId, done, allVisibleToday, links, dayStartHour, now]);
  const manual = sort === 'manual';
  // Today's pinned MIT and evening focus never leak into other days' ordering or grouping.
  const effectiveMitIds = isToday ? dailyFocus.mitIds : EMPTY_IDS;
  const effectiveEveningIds = isToday ? dailyFocus.eveningIds : EMPTY_IDS;
  const eveningSet = useMemo(() => new Set(effectiveEveningIds), [effectiveEveningIds]);
  const resolveLinkedBucket = useCallback((task: Task): 'morning' | 'afternoon' | 'evening' | null => {
    const seen = new Set<string>([task.id]);
    let link = links[task.id];
    while (link) {
      if (link.kind === 'habit') {
        const group = habitGroupMap.get(link.id);
        return group === 'morning' || group === 'afternoon' || group === 'evening' ? group : null;
      }
      if (seen.has(link.id)) return null;
      seen.add(link.id);
      link = links[link.id];
    }
    return null;
  }, [links, habitGroupMap]);

  const timeCounts = useMemo(() => timeSlotCounts(
    due, overdue.length, eveningSet, resolveLinkedBucket,
    listHabits.length ? pendingHabits.map(habit => habitGroupMap.get(habit.id) ?? 'anytime') : [],
  ), [overdue.length, due, eveningSet, resolveLinkedBucket, listHabits.length, pendingHabits, habitGroupMap]);

  // What 전체 counts beyond the three slots: past tasks, and tasks and habits without a time.
  const untimed = timeCounts.all - timeCounts.morning - timeCounts.afternoon - timeCounts.evening - overdue.length;
  const outsideSlots = [overdue.length ? `지난 일 ${overdue.length}개` : '', untimed ? planningUntimed(untimed) : ''].filter(Boolean).join(' · ');

  const slotDue = useMemo(
    () => (timeTab === 'all' ? due : filterTasksByTimeSlot(due, timeTab, eveningSet, resolveLinkedBucket)),
    [due, timeTab, eveningSet, resolveLinkedBucket],
  );
  const { checks } = useTaskKinds();
  const focusDue = useMemo(() => partitionKinds(due, checks).focus, [due, checks]);
  const slotOverdue = useMemo(() => timeTab === 'all' ? overdue.filter(t => !checks.has(t.id)) : EMPTY_TASKS,
    [timeTab, overdue, checks]);
  const checkRows = useMemo(() => partitionKinds(timeTab === 'all' ? allVisibleToday : slotDue, checks).checks,
    [timeTab, allVisibleToday, slotDue, checks]);
  const slotHabits = useMemo(
    () => (timeTab === 'all' ? activeHabits : activeHabits.filter((habit) => habitGroupMap.get(habit.id) === timeTab)),
    [activeHabits, timeTab, habitGroupMap],
  );
  const slotListHabits = prefs.todayHabitsPosition === 'list' ? slotHabits : NO_HABITS;
  const slotRepeatPreviews = useMemo(
    () => (timeTab === 'all' ? repeatPreviews : filterTasksByTimeSlot(repeatPreviews, timeTab)),
    [repeatPreviews, timeTab],
  );

  const byTime = grouping === 'time';
  // Keep marks in the already sorted due array (inside 저녁).
  const waitingEvening = byTime && effectiveEveningIds.some(id => !checks.has(id) && !effectiveMitIds.includes(id) && chain.get(id) === 'waiting');
  // A waiting mark keeps main's separate trailing card, so it never runs ahead of independent work.
  const { mitTasks, eveningTasks: dayEvening, restDue } = useMemo(
    () => partitionDailyFocus([], focusDue, effectiveMitIds, byTime && !waitingEvening ? EMPTY_IDS : effectiveEveningIds),
    [focusDue, effectiveMitIds, effectiveEveningIds, byTime, waitingEvening],
  );
  const groupHabits = grouping === 'priority' && !selecting && listHabits.some(habit => habitPriority(habitMeta[habit.id]) < 4);
  const dayGroups = useMemo(() => byTime ? groupByTimeOfDay([], restDue, eveningSet, selecting ? NO_HABITS : listHabits, habitGroupMap)
    : groupHabits ? groupByPriority([], restDue, listHabits, habitMeta)
      : grouped ? buildTodayGroups([], restDue, projectIds, grouping) : [],
  [byTime, eveningSet, selecting, habitGroupMap, groupHabits, grouped, restDue, projectIds, grouping, listHabits, habitMeta]);
  const dayMit = useMemo(() => manual ? [...mitTasks].sort(compareManual) : mitTasks, [mitTasks, manual, compareManual]);

  const arrangement = useMemo(() => ({
    mitIds: effectiveMitIds, eveningIds: effectiveEveningIds, links, manualIds: manual ? savedOrder : null,
  }), [effectiveMitIds, effectiveEveningIds, links, manual, savedOrder]);
  const scheduledList = useMemo(() => grouped ? [] : arrangeToday(focusDue, arrangement),
    [grouped, focusDue, arrangement]);
  const [reuseRows] = useState(createRowContextReuser);
  const { elapsed, waitLabels } = useMemo(() => reuseRows(new Set(isToday
    ? due.filter(task => taskWindow(task, now) === 'elapsed').map(taskId) : []), labels), [due, isToday, now, labels, reuseRows]);
  const nextTask = useMemo(() => isToday ? nextTasks(focusDue, {
    now, chain, evening: eveningSet, mitIds: effectiveMitIds, manualOrder: manual ? savedOrder : null, dayStartHour,
  })[0] ?? null : null, [isToday, focusDue, now, chain, eveningSet, effectiveMitIds, manual, savedOrder, dayStartHour]);
  // While a routine runs it is the thing to do now, so no row is marked. A task in 집중 or the step of a task run is 지금
  // itself, and nothing else is 다음.
  const nowTask = run.active ? null : workId ? byId.get(workId) ?? null : nextTask;
  const badge = useMemo(() => workId ? nowTask && { id: nowTask.id, label: '지금' as const } : todayBadge(nowTask, now,
    !!nowTask && (effectiveMitIds.includes(nowTask.id) || chain.get(nowTask.id) === 'ready')),
    [workId, nowTask, now, effectiveMitIds, chain]);

  // Change presentation only. Cursor, AI screen context, drag and multi-select all use the same visible order.
  const defaultSchedule = !phone && isToday && !grouped && sort === 'schedule';
  const dayList = useMemo(() => defaultSchedule ? leadSchedule(scheduledList, nowTask, arrangement) : scheduledList,
    [defaultSchedule, scheduledList, nowTask, arrangement]);
  const preferred = useMemo(() => nowTask
    ? { id: nowTask.id, label: badge?.label ?? '다음' as const, working: focusing && !!workId } : null, [badge?.label, nowTask, focusing, workId]);

  // The folded count stays beside today's progress. Planning actions belong with the expanded rows.
  const foldedPast = foldedGroups.has('overdue-rows');
  // Dragging switches to manual order. Don't suddenly expand the overdue panel above the user's finger.
  // Starting a routine changes nothing about today's tasks, so 지난 일 stays as it was then too.
  const hasListWork = nextTask || (condensed && slotListHabits.length && pendingHabits.length);
  const overdueOpen = !foldedPast && (!isToday || timeTab !== 'all' || !hasListWork || expandedPast === todayIso);
  // Overdue tasks that are all 체크만 show in their own card, but moving them to today still starts here.
  const pastCount = slotOverdue.length || (timeTab === 'all' ? overdue.length : 0);
  const overdueDelete = useOverdueDelete(slotOverdue.length ? slotOverdue : overdue, !selecting);
  // Selecting opens nothing by itself: the held row must stay under the finger. An open 지난 일 stays open then, so a
  // selected row can't fold out of sight.
  const compactPast = mainView === 'list' ? !overdueOpen && pastCount > 0 : overdue.length > 0;
  const togglePast = () => {
    if (!overdueOpen) {
      setExpandedPast(todayIso);
      if (compactPast) scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
    if (foldedPast || overdueOpen) toggleTodayGroupFold('overdue-rows', todayIso);
  };

  const dayEntries = useMemo(() => {
    if (grouped) return [];
    const entries = arrangeTodayEntries(dayList, selecting ? NO_HABITS : listHabits, arrangement.manualIds, arrangement.links);
    return sort === 'priority' ? priorityEntries(entries, habitMeta, arrangement) : entries;
  }, [grouped, dayList, selecting, listHabits, arrangement, sort, habitMeta]);
  const cue = useMemo(() => isToday && !grouped && !workId ? listCue(dayEntries, {
    preferred, manual, run, now, dayStartHour, chain, evening: eveningSet, statuses: habitStatus,
    groups: habitGroupMap, meta: habitMeta, dates: habitDates, details: habitDetails, startOfWeek: prefs.startOfWeek,
  }) : null, [dayStartHour, isToday, grouped, workId, dayEntries, preferred, manual, run, now, chain,
    eveningSet, habitStatus, habitGroupMap, habitMeta, habitDates, habitDetails, prefs.startOfWeek]);
  const leadBadge = cue?.kind === 'task' ? cue : workId ? preferred : null;

  // Filter after arranging and choosing the cue so a hidden row keeps its place and its badge.
  const { mitList, displayGroups, eveningTasks, todayList, todayEntries } = useMemo(() => {
    if (timeTab === 'all') {
      return { mitList: dayMit, displayGroups: dayGroups, eveningTasks: dayEvening, todayList: dayList, todayEntries: dayEntries };
    }
    const tasks = new Set(slotDue);
    const habits = new Set(slotListHabits);
    const inSlot = (task: Task) => tasks.has(task);
    return {
      mitList: dayMit.filter(inSlot),
      displayGroups: dayGroups.map(group => ({
        ...group, beforeTasks: group.beforeTasks?.filter(habit => habits.has(habit)),
        due: group.due.filter(inSlot), habits: group.habits?.filter(habit => habits.has(habit)),
      })).filter(group => group.due.length || group.beforeTasks?.length || group.habits?.length),
      eveningTasks: dayEvening.filter(inSlot),
      todayList: dayList.filter(inSlot),
      todayEntries: dayEntries.filter(entry => entry.kind === 'task' ? inSlot(entry.task) : habits.has(entry.habit)),
    };
  }, [timeTab, slotDue, slotListHabits, dayMit, dayGroups, dayEvening, dayList, dayEntries]);

  // Every row of the list view in the order it is shown, folded groups included (a drop saves the whole order).
  const shownOrder = useMemo(() => grouped
    ? [...slotOverdue.map(taskId), ...mitList.map(taskId), ...displayGroups.flatMap(group => [
      ...group.overdue.map(taskId), ...group.due.map(taskId), ...(group.habits ?? []).map(habit => habitKey(habit.id)),
    ]), ...eveningTasks.map(taskId)]
    : [...slotOverdue.map(taskId), ...todayEntries.map((entry) => entry.key)],
  [grouped, slotOverdue, mitList, displayGroups, eveningTasks, todayEntries]);

  // A drop saves the order of every row on screen and switches to 직접 정렬, which then shows exactly that order. Open
  // tasks of other days keep their saved places (one order serves every day).
  const saveOrder = useCallback((dropped: string[]) => {
    const previousOrder = todayOrder.get();
    const previousSort = sort;
    todayOrder.set((previous) => orderAfterDrop(shownOrder, dropped, previous, (key) => byId.has(key)));
    if (previousSort !== 'manual') {
      setSort('manual');
      showToast('직접 정렬로 바꿨어요.', {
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
    showToast('기본 순서로 되돌렸어요.', {
      actionLabel: '실행 취소',
      onAction: () => {
        todayOrder.set(previousOrder);
        setSort('manual');
      },
    });
  }, [setSort]);

  const visibleFocus = useMemo(() => {
    if (mainView !== 'list') return [];
    return shownTasks({
      past: slotOverdue, pastOpen: overdueOpen, groups: grouped ? displayGroups : null, foldedGroups, selecting,
      mit: mitList, evening: eveningTasks,
      flat: selecting ? todayList : todayEntries.flatMap(entry => entry.kind === 'task' ? [entry.task] : []),
    });
  }, [mainView, slotOverdue, overdueOpen, grouped, todayList, todayEntries, eveningTasks, displayGroups, selecting, foldedGroups, mitList]);

  const visibleListTasks = useMemo(() => mainView === 'list' ? [...checkRows, ...visibleFocus] : [],
    [mainView, checkRows, visibleFocus]);

  const cursor = useListCursor(visibleListTasks, taskId, {
    enabled: isFocused && mainView === 'list',
    scrollRef,
    estimatedRowHeight: 49,
    headerOffset: 150,
  });

  const remaining = overdue.length + due.length;
  const doneTopLevel = useMemo(() => groupDoneToday(done), [done]);

  const { toggle: toggleSelect, start: startSelect, clear: clearSelection } = selection;
  const selectTimeTab = useCallback((next: TodayTimeSlot) => {
    setTimeTab(next);
    clearSelection();
  }, [clearSelection]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const moveCount = useMemo(() => overdue.length ? overdueMoveCount(tasks, checks, dayRefMs, prefs.dayStartHour)
    : { total: 0, appointments: 0 }, [tasks, checks, dayRefMs, prefs.dayStartHour, overdue.length]);
  const moveOverdue = useCallback(() => {
    if (!overdue.length) return;
    haptic.success();
    const undo = flow.moveOverdueToday(overdue);
    showToast(kindCopy.moved(moveCount.total), { actionLabel: '실행 취소', onAction: undo });
  }, [flow, overdue, moveCount.total]);

  const deferredAt = useRef(0);
  const deferRemainingToTomorrow = useCallback((targets: readonly Task[]) => {
    // Its line stays where it was with what is left (a subtask of a moved task), so a double tap must not take that too.
    if (!targets.length || Date.now() - deferredAt.current < 1000) return;
    deferredAt.current = Date.now();
    const tomorrow = date.add({ days: 1 });
    haptic.success();
    const undos = targets.map((task) => flow.reschedule(task, tomorrow, undefined, { silent: true }));
    showToast(`할 일 ${targets.length}개를 내일로 옮겼어요.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const undo of undos) undo();
      },
    });
  }, [date, flow]);

  const openPlanning = useCallback((initialTab?: 'overdue' | 'suggest') => {
    haptic.tap();
    setPlanInitialTab(initialTab);
    setPlanning(true);
  }, []);

  useAssistantSource(isFocused, {
    screen: 'index', date: dayIso,
    view: [mainView, mainView === 'list' ? timeTab : '', twoPane ? '목록과 시간표 나란히' : ''].filter(Boolean).join(' · '),
    taskIds: [...(selectedIds ?? [])],
    taskRows: mainView === 'list' ? visibleListTasks.slice(0, 80).map(taskId) : undefined,
    habitRows: mainView === 'list' && prefs.todayHabitsPosition !== 'hidden' ? slotHabits.slice(0, 80).map(habit => habit.id) : undefined,
  });
  const openAssistant = () => router.push(AI_ROUTES.hub);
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

  // 하루 한눈에 → 완료한 일: the section sits at the end of the whole day's list.
  const cardsTop = useRef(0);
  const linesTop = useRef(0);
  const doneTop = useRef(0);
  // The day whose feedback field was asked for in 하루 한눈에.
  const [askedFeedback, setAskedFeedback] = useState('');
  const answerFeedback = useCallback(() => setAskedFeedback(''), []);
  const doneScroll = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(doneScroll.current), []);
  const showDone = () => {
    clearSelection();
    if (mainView !== 'list') switchView('list');
    if (timeTab !== 'all') selectTimeTab('all');
    openDoneToday();
    // Once the sheet has gone and the unfolded rows are laid out.
    clearTimeout(doneScroll.current);
    doneScroll.current = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: cardsTop.current + linesTop.current + doneTop.current, animated: !reduced });
    }, 350);
  };
  const askFeedback = () => {
    clearSelection();
    if (mainView !== 'list') switchView('list');
    clearTimeout(doneScroll.current);
    // Once the menu has gone, or its closing would take the keyboard along.
    doneScroll.current = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: cardsTop.current + linesTop.current, animated: false });
      setAskedFeedback(dayIso);
    }, 350);
  };

  // The drawer's 매트릭스 opens this tab on the matrix (`view`), AI 하루 계획 on the day it planned (`day`), the 다짐
  // widget on today's sentence. Applied while rendering (as 예정 does with its links), then cleared, so the same link
  // works again.
  const params = useLocalSearchParams<{ view?: string; at?: string; overview?: string; day?: string }>();
  const link = params.at ?? '';
  const [appliedLink, setAppliedLink] = useState('');
  if (link !== appliedLink) {
    setAppliedLink(link);
    if (link && params.overview === '1') setOverview(true);
    if (link && params.view && isTodayView(params.view)) switchView(params.view);
    const linkedDay = params.day === 'today' ? todayIso : params.day;
    if (link && linkedDay && /^\d{4}-\d{2}-\d{2}$/.test(linkedDay) && linkedDay !== dayIso) showDay(Temporal.PlainDate.from(linkedDay));
  }
  const toTop = !!link && params.day === 'today';
  useEffect(() => {
    if (!link || link !== appliedLink) return;
    if (toTop) {
      // Left open in another tab, it would lie over the sentence.
      closeDrawer();
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
    router.setParams({ view: undefined, overview: undefined, day: undefined, at: undefined });
  }, [link, appliedLink, toTop]);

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

    const step = viewStep(event);
    if (step !== 0) {
      if (!event.repeat) {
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
        say('새로고침 중이에요.');
      }
      return true;
    }
    return false;
  }, [views, mainView, switchView, openPlanning, openMenu, overdue.length, moveOverdue, refresh, stepDay, cursor.focusedId, isToday, showDay, date]);

  const todayShortcutsEnabled = isFocused && !overview && !planning && !menuOpen && !listSheets.scheduling && !listSheets.menu;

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

  const effectivePasteSlot = mainView === 'list' ? timeTab : 'all';
  const pasteLoc = useMemo(() => {
    if (!clipboard || clipboard.items.length === 0) return '';
    if (clipboard.kind === 'tasks') {
      return pasteLocationLabel({ dateLabel: dayLabel, timeSlot: effectivePasteSlot });
    }
    const targetTimeOfDay = effectivePasteSlot === 'all' ? undefined : effectivePasteSlot;
    return pasteLocationLabel({ timeOfDay: targetTimeOfDay });
  }, [clipboard, dayLabel, effectivePasteSlot]);

  const handlePaste = useCallback(() => {
    if (!clipboard || clipboard.items.length === 0) return;
    if (clipboard.kind === 'tasks') {
      const locationLabel = pasteLocationLabel({ dateLabel: dayLabel, timeSlot: effectivePasteSlot });
      pasteTasksFromClipboard(
        { dateIso: dayIso, timeSlot: effectivePasteSlot, timezone: timeZone },
        { create: taskActions.create, remove: taskActions.remove, locationLabel },
      );
      return;
    }
    const targetTimeOfDay = effectivePasteSlot === 'all' ? undefined : effectivePasteSlot;
    const locationLabel = pasteLocationLabel({ timeOfDay: targetTimeOfDay });
    pasteHabitsFromClipboard(
      { timeOfDay: targetTimeOfDay, dayKindFilter: 'all', timezone: timeZone },
      { create: habitActions.create, remove: habitActions.remove, locationLabel },
    );
  }, [
    clipboard, dayLabel, effectivePasteSlot, dayIso, timeZone,
    taskActions.create, taskActions.remove, habitActions.create, habitActions.remove,
  ]);

  const shareToday = () => {
    const message = buildShareText({
      date: day, overdue, due,
      doneTitles: done.map(({ completion }) => completion.task.title),
      projectName: (id) => projectNames.get(id),
      timeFormat: prefs.timeFormat,
    });
    if (!message) {
      showToast('공유할 할 일이 없어요.', { why: 'blocked' });
      return;
    }
    Share.share({ message }).catch(() => showToast('공유하지 못했어요.', { tone: 'error' }));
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
    showToast(`‘${task.title}’${josa(task.title, '을/를')} ${label}${josa(label, '으로/로')} 옮겼어요.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const habitsPosition = hasHabits ? prefs.todayHabitsPosition : 'hidden';

  // 지난 일, unfolded: above the list and scrolling with it.
  const top = mainView === 'list' && pastCount > 0 && !compactPast ? (
      <SectionCard style={taskSectionStyle}
        header={(
          <OverdueBar plain count={pastCount} moveCount={moveCount.total}
            moveTodayLabel={kindCopy.moveAll(moveCount.total, moveCount.appointments)}
            open={overdueOpen}
            onToggle={selecting && overdueOpen ? undefined : togglePast}
            onSpread={() => openPlanning('overdue')} onMoveToday={moveOverdue}
            onCompleteAll={selecting ? undefined : overdueDelete.completeAll}
            onDeleteAll={selecting ? undefined : overdueDelete.deleteAll} onPickDelete={overdueDelete.pick} />
        )}>
        {slotOverdue.length && overdueOpen ? <TaskRows model={dayModel} onOrderChange={reorderToday} tasks={slotOverdue} variant="today" badge={workId ? preferred : null}
          selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} /> : null}
      </SectionCard>
  ) : null;

  // Today's habits are checked in on their own tab, one tap away; another day's only here.
  const openHabits = timeTab === 'all' ? pendingHabits : pendingHabits.filter(habit => habitGroupMap.get(habit.id) === timeTab);
  const habitsBlock = !isToday ? (
    <TodayHabits dated habits={slotHabits} details={habitDetails} dates={habitDates} readOnly={habitsReadOnly} />
  ) : !openHabits.length || openHabits.some(habit => habitDetails.get(habit.id)?.logsPending) ? null : (
    <QuietLine title={openHabits.some(habit => habitDetails.get(habit.id)?.logsMissing) ? '습관' : `습관 ${openHabits.length}개 남음`}
      onPress={() => router.navigate('/habits')} />
  );

  const slotTitle = timeTab === 'all' ? undefined : SLOT_LABELS[timeTab];
  // With 시간대 on, that part of the day comes first and the whole day second.
  const deferChoices = isToday && remaining > 0
    ? tomorrowChoices(allVisibleToday, slotDue, mainView === 'list' ? slotTitle : undefined) : [];
  // Until noon choosing a 다짐 is a line of today's list. After that, and on the other views, it is in 하루 한눈에.
  const resolutionLine = isToday && noResolution && !inEvening && clockHour < 12 && !selecting;
  // Its line stands on today's list. Elsewhere, and while a run is on that line, ⋯ has the routines.
  const routineLine = isToday && mainView === 'list' && !isLoading && !taskSteps;
  const hideDayHeading = condensed || isToday;
  const showTaskHeading = !hideDayHeading && !listHabits.length && dayList.length > 0;
  const listCount = grouped
    ? mitList.length + displayGroups.length + eveningTasks.length
    : todayList.length;
  const showListHabits = !selecting && slotListHabits.length > 0;
  const renderGroupHabits = useCallback((habits: Habit[], afterTasks: boolean) => (
    <TodayHabits dated={!isToday} habits={habits} dayHabits={listHabits} details={habitDetails} dates={habitDates}
      asList afterTasks={afterTasks} readOnly={habitsReadOnly} />
  ), [listHabits, habitDetails, habitDates, habitsReadOnly, isToday]);
  const emptyLine = checkRows.length || listCount > 0 || showListHabits || slotRepeatPreviews.length > 0
    ? null
    : slotTitle
      ? `${slotTitle} 할 일이 없어요.`
      : slotOverdue.length > 0
        ? null
        : done.length > 0
          ? '할 일을 모두 끝냈어요.'
          : isToday
            ? '오늘 할 일이 없어요.'
            : '할 일이 없어요.';

  // Only while the whole day fits a phone screen: in a longer list the new row may land below it.
  const listDefaults = {
    ...slotDefaults, shownDay: timeTab === 'all' && !grouped && !overdueOpen && todayEntries.length <= 6 ? dayIso : undefined,
  };
  useScreenDefaults(mainView === 'list' ? listDefaults : dayQuickAddDefaults(dayIso, isToday));
  // The visible view's add button, also pressed by Ctrl+N.
  const addTask = mainView === 'list' ? selecting ? undefined : () => quickAdd.open(listDefaults)
    : mainView === 'matrix' && quickAdd.fabHidden ? undefined : () => quickAdd.open();
  useAddShortcut(addTask, { typing: 'any' });

  const timeline = (
    <Timeline
      onQuickAdd={mainView === 'timeline' ? addTask : undefined} onQuickMenu={quickAdd.openQuickMenu}
      tasks={due} sessions={sessions ?? []} timeZone={timeZone} day={day} overdueCount={0}
      completedToday={done} repeatPreviews={repeatPreviews}
      onComplete={flow.complete} onAddAt={addAt} onRescheduleTime={rescheduleOnTimeline} onSchedule={listSheets.setScheduling}
      onPlanOverdue={() => openPlanning('overdue')}
      onMoveOverdueToday={moveOverdue}
      keyboardActive={isFocused && mainView === 'timeline' && !planning && !menuOpen} />
  );

  const unavailable = isError && !tasks.length;
  const ready = !isLoading && !unavailable;
  const failed = unavailable ? (
    <EmptyState
      icon="cloud-off" title="불러오지 못했어요." message="인터넷 연결을 확인한 뒤 다시 시도해 주세요."
      action={<Button label="다시 시도" kind="secondary" onPress={refresh} />} />
  ) : null;
  const list = (
    <TaskElapsedContext.Provider value={elapsed}>
    <TaskWaitContext.Provider value={waitLabels}><SortScrollContext.Provider value={sortScroll}><ScreenKeyboardAvoid scroll={scrollRef} style={styles.single}>
      <ScrollView
        ref={scrollRef}
        scrollEventThrottle={16}
        scrollEnabled={scrollEnabled}
        onScroll={onScroll}
        onScrollBeginDrag={onScrollBeginDrag}
        onLayout={onScrollLayout}
        onContentSizeChange={onContentSizeChange}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: selecting ? batchBarSpace : FAB_CLEARANCE, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} enabled={scrollEnabled} tintColor={colors.accent} colors={[colors.accent]} />}>
        {isToday ? <TodayResolution /> : null}
        {/* 지난 일 · (habits above) · 할 일 (one sortable list) · quiet lines: 습관, 읽을 책, 피드백, 완료한 일.
            Each day slides in from the side it came from. Loading and errors switch inside it, so a retry never
            unmounts the feedback field while it has the cursor. */}
        <Animated.View
          key={dayIso} style={[styles.cards, condensed && styles.phoneCards]}
          onLayout={event => { cardsTop.current = event.nativeEvent.layout.y; }}
          entering={reduced || (isToday && !picked) ? undefined : (direction > 0 ? DAY_SLIDE_RIGHT : DAY_SLIDE_LEFT)}>
          {isLoading ? <Loading /> : failed ? failed : <>
            {slotTitle ? <Aside off={selecting}>
              <Pressable accessibilityRole="button" accessibilityLabel={[slotTitle, outsideSlots, '전체 보기'].filter(Boolean).join(', ')}
                onPress={() => { haptic.tap(); selectTimeTab('all'); }}
                style={({ pressed }) => [styles.slot, { opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="smallStrong">{slotTitle}</Txt>
                <Txt variant="small" tone="muted" tabular style={{ flex: 1 }}>{outsideSlots}</Txt>
                <Txt variant="smallStrong" tone="accent">전체 보기</Txt>
              </Pressable>
            </Aside> : null}
            <CheckOnlyCard style={taskSectionStyle} model={dayModel} tasks={checkRows} hideDate={!isToday} selectedIds={selectedIds}
              onToggleSelect={toggleSelect} onStartSelect={startSelect} focusedTaskId={cursor.focusedId} />
            {top}
          </>}
          {/* Never tied to the task query: another day's habits have a field of their own. */}
          {habitsPosition === 'top' ? <Aside off={selecting}>{habitsBlock}</Aside> : null}
          {!ready ? null : <>
            {grouped && !emptyLine ? (
              <>
                {mitList.length ? (
                  <SectionCard style={taskSectionStyle}>
                    <TaskRows
                      model={dayModel} onOrderChange={reorderToday} tasks={mitList} variant="today" hideDate={!isToday} badge={preferred}
                      selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                  </SectionCard>
                ) : null}
                {displayGroups.length ? (
                  <TodayGroups
                    renderHabits={renderGroupHabits}
                    groups={displayGroups} model={dayModel} selectedIds={selectedIds} onToggleSelect={toggleSelect} onStartSelect={startSelect}
                    focusedTaskId={cursor.focusedId} todayIso={todayIso} dayIso={dayIso} isToday={isToday} hideDate={!isToday}
                    onOrderChange={reorderToday} badge={preferred} condensed={condensed} />
                ) : null}
                {eveningTasks.length ? (
                  <SectionCard style={taskSectionStyle} header={<SectionLine title="저녁" />}>
                    <TaskRows
                      model={dayModel} onOrderChange={reorderToday} tasks={eveningTasks} variant="today" hideDate={!isToday} badge={preferred}
                      selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                  </SectionCard>
                ) : null}
                {showListHabits && !groupHabits && !byTime ? (
                  <SectionCard style={taskSectionStyle}>
                    <TodayHabits dated={!isToday} habits={slotListHabits} dayHabits={listHabits} details={habitDetails} dates={habitDates} asList readOnly={habitsReadOnly} />
                  </SectionCard>
                ) : null}
              </>
            ) : holdOrder ? null : emptyLine ? (
              <View style={styles.empty}>
                <Txt variant="bodyStrong" tone="muted" style={styles.emptyText}>{emptyLine}</Txt>
                {isToday && !slotTitle && !done.length ? <Button label="오늘 정리" kind="ghost" onPress={() => openPlanning()} /> : null}
              </View>
            ) : !todayEntries.length ? null : (
              // Show a local count separately from overdue tasks and habit progress.
              <SectionCard style={taskSectionStyle}
                header={showTaskHeading ? <SectionLine title={dayLabel + ' 할 일'} count={todayList.length} /> : undefined}>
                {selecting || !listHabits.length ? (
                  <TaskRows
                    model={dayModel} tasks={todayList} variant="today" hideDate={!isToday} badge={leadBadge}
                    selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId}
                    onOrderChange={selecting ? undefined : reorderToday} onStartSelect={startSelect} />
                ) : (
                  // Tasks and habit rows in one order: hold and drag moves any of them among the others.
                  <TodayList
                    habitsReadOnly={habitsReadOnly} dayHabits={listHabits} hideDate={!isToday} entries={todayEntries} model={dayModel}
                    habitDetails={habitDetails} habitDates={habitDates}
                    compact={condensed} habitCue={cue?.kind === 'habit' ? cue : undefined}
                    activeStepId={condensed && isToday && run.active ? run.id : undefined}
                    onReorder={reorderEntries} onStartSelect={startSelect} badge={leadBadge} focusedTaskId={cursor.focusedId} />
                )}
              </SectionCard>
            )}
            {slotRepeatPreviews.length && !selecting ? (
              <SectionCard style={taskSectionStyle} header={<SectionLine title="반복 예정" count={slotRepeatPreviews.length} />}>
                {slotRepeatPreviews.map((task, index) => (
                  <RepeatPreview roomy key={task.id} task={task} timeFormat={prefs.timeFormat} isLast={index === slotRepeatPreviews.length - 1} />
                ))}
              </SectionCard>
            ) : null}
          </>}
          <View style={styles.lines} onLayout={event => { linesTop.current = event.nativeEvent.layout.y; }}>
            {/* What can be typed into is mounted whatever the task query does: loading, failed or trying again. */}
            {habitsPosition === 'bottom' ? <Aside off={selecting}>{habitsBlock}</Aside> : null}
            {isToday ? <Aside off={selecting}><TodayPlans day={todayIso} quiet onOpen={openReading} /></Aside> : null}
            {ready ? <PlanningEveningEntry today={isToday && !selecting} /> : null}
            {resolutionLine ? <QuietLine title={PICK_TITLE} onPress={pickResolution} /> : null}
            {ready && !selecting && inEvening && deferChoices[0]?.tasks.length ? (
              <QuietLine icon="moon" title={deferChoices[0].label} onPress={() => deferRemainingToTomorrow(deferChoices[0].tasks)} />
            ) : null}
            {!selecting && dayOffset <= 0 ? (
              <FeedbackLine date={dayIso} past={!isToday} today={todayIso} due={!isToday || inEvening} asked={askedFeedback === dayIso} onAsked={answerFeedback}
                onEditingDay={setEditingDay} />
            ) : null}
            {ready && !selecting && timeTab === 'all' && done.length ? (
              <View onLayout={event => { doneTop.current = event.nativeEvent.layout.y; }}>
                <DoneToday style={taskSectionStyle} items={done} dayLabel={dayLabel} isToday={isToday} />
              </View>
            ) : null}
          </View>
        </Animated.View>
      </ScrollView>
    </ScreenKeyboardAvoid></SortScrollContext.Provider></TaskWaitContext.Provider>
    </TaskElapsedContext.Provider>
  );

  return (
    <TaskSelectionContext.Provider value={selection}><Screen maxWidth={twoPane ? PANE_FRAME_MAX : undefined}>
      <RoutineBar condensed={condensed} hidden={selecting || !isToday} onChooser={offerRoutines} renderToday={() => (
        <>
          {/* Swiping the app bar steps ±1 day. Rows below keep their own swipes. */}
          <DaySwipe onStep={stepDay}>
            <TodayHeader
              date={day} isToday={isToday} dayLabel={dayLabel} onMore={openMenu} onAi={openAssistant}
              moreActive={selecting || sort !== 'schedule' || grouping !== 'none' || timeTab !== 'all' || mainView !== 'list'}
              dayKind={dayKind} onToggleDayKind={toggleDayKind}
              onDayKindLongPress={() => setDayKindsOpen(true)} onPickDate={openDatePicker} onToday={() => showDay(date)} />
          </DaySwipe>
          <DaySummary
            overdue={!compactPast ? undefined : mainView === 'list' ? { count: pastCount, onPress: togglePast }
              : { count: overdue.length, onPress: () => openPlanning('overdue'), opensSheet: true }}
            view={mainView} other={otherView} onView={switchView} onOverview={() => setOverview(true)} dayLabel={dayLabel}
            remaining={timeCounts.all} done={doneTopLevel.length + listHabitsDone}
            estimatedMinutes={estimatedMinutes} previews={repeatPreviews.length} />
          <PasteBanner accept="both" locationLabel={pasteLoc} onPaste={handlePaste} />
          <HabitHistoryRetry details={habitDetails} />
          <UnclaimedAdds />
          <UpdateBanner />
          <TodayMenu
            visible={menuOpen} onClose={() => setMenuOpen(false)}
            view={mainView} views={views} onView={switchView}
            slot={timeTab} slotCounts={timeCounts} onSlot={selectTimeTab}
            grouping={grouping} onGrouping={setGrouping} sort={sort} onSort={chooseSort}
            onResetManualOrder={sort === 'manual' ? resetManualOrder : undefined}
            onRoutine={isToday && !selecting && !routineLine ? openRoutines ?? undefined : undefined}
            onSelect={(mainView === 'list' || mainView === 'matrix') && (selecting || (mainView === 'list' ? checkRows.length + slotOverdue.length + slotDue.length > 0 : roots.length > 0)) ? () => {
              haptic.tap();
              if (selecting) clearSelection();
              else selection.enter();
            } : undefined}
            selecting={selecting} onShare={shareToday} dayLabel={dayLabel} />
        </>
      )} />
      <View style={twoPane ? styles.panes : styles.single}>
        <View style={twoPane ? { width: twoPane.listWidth } : styles.single}>
          <Aside off={selecting}>
            <PlanningEntry today={isToday} focused={isFocused} />
            {isToday && inEvening ? <EveningPlanEntry /> : null}
          </Aside>
          {isToday && mainView === 'list' && !isLoading ? <Aside off={selecting}><TaskRunBar rows={visibleFocus} byId={byId} onRoutine={openRoutines ?? undefined} /></Aside> : null}
          {mainView === 'list' ? list : isLoading ? <Loading /> : failed ? failed : (
            <>
              {top}
              <Suspense fallback={<Loading />}>
                {mainView === 'timeline' ? timeline : (
                  <EisenhowerView
                    roots={roots} subtaskProgress={subtaskProgress} refreshing={refreshing} onRefresh={refresh}
                    selection={selection}
                    keyboardActive={isFocused && mainView === 'matrix' && !planning && !menuOpen} />
                )}
              </Suspense>
            </>
          )}

          {mainView === 'list' ? <SelectionBatchBar selection={selection} inView={visibleListTasks} /> : null}
        </View>
        {twoPane ? (
          <View style={[styles.side, { borderLeftColor: colors.border }]}>
            {isLoading || unavailable ? null : <Suspense fallback={<Loading />}>{timeline}</Suspense>}
          </View>
        ) : null}
      </View>

      <Sheet visible={overview} title="하루 한눈에" onClose={() => setOverview(false)}>
        {overview ? (
          <DayPanel day={day} offset={dayOffset} ready={ready} done={doneTopLevel.length} remaining={allVisibleToday.length}
            estimate={estimatedMinutes} previews={repeatPreviews.length} undated={roots.filter(task => !task.due_at).length}
            pendingHabits={isToday ? pendingHabits.length : 0}
            highlight={highlightedHabit && { name: highlightedHabit.name, priority: habitPriority(habitMeta[highlightedHabit.id]) }}
            next={cue?.kind === 'habit' ? null : nowTask}
            close={() => setOverview(false)} showDone={showDone}
            plan={() => openPlanning(overdue.length ? 'overdue' : undefined)}
            defer={deferChoices} onDefer={deferRemainingToTomorrow}
            feedback={isToday ? feedbackCopy.todayTitle : feedbackCopy.title} onFeedback={dayOffset <= 0 ? askFeedback : undefined}
            onResolution={isToday && noResolution && !(resolutionLine && mainView === 'list') ? pickResolution : undefined} />
        ) : null}
      </Sheet>
      {pickingResolution ? <ResolutionPicker onExited={() => setPickingResolution(false)} /> : null}
      <PlanDaySheet
        visible={planning} onClose={() => setPlanning(false)} initialTab={planInitialTab}
        overdue={allOverdue} allOpen={tasks} openRoots={roots} subtaskProgress={subtaskProgress} />
      {overdueDelete.layer}
      <TodayReading ref={reading} />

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
      <DayKindPickerSheet
        visible={dayKindPickerOpen}
        isoDate={dayIso}
        dayLabel={dayLabel}
        onClose={closeDayKindPicker}
        onOpenCalendar={() => setDayKindsOpen(true)}
        onOpenManage={() => setDayKindManageOpen(true)}
      />
      <DayKindCalendarSheet visible={dayKindsOpen} onClose={() => setDayKindsOpen(false)} initial={day} />
      <DayKindManageSheet visible={dayKindManageOpen} onClose={() => setDayKindManageOpen(false)} />

    </Screen></TaskSelectionContext.Provider>
  );
}

const styles = StyleSheet.create({
  single: { flex: 1 },
  panes: { flex: 1, flexDirection: 'row' },
  side: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth },
  cards: { gap: CARD_GAP, paddingTop: 2 },
  phoneCards: { gap: space.sm },
  lines: { marginTop: space.sm },
  empty: { paddingHorizontal: space.lg, paddingVertical: 48, alignItems: 'center' },
  emptyText: { textAlign: 'center' },
  aside: { opacity: 0.4 },
  slot: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.lg },
});
