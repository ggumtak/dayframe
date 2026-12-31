import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView as PlainScroll, type ScrollViewInstance, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, RefreshControl, ScrollView } from 'react-native-gesture-handler';

import { MonthCalendar } from '@/components/MonthCalendar';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { closeActiveSwipe } from '@/components/SortableList';
import { YearCalendar } from '@/components/YearCalendar';
import { Divider, Header, Icon, IconButton, Loading, Row, Screen, SectionCard, Segmented, Sheet, Txt } from '@/components/ui';
import { bySchedule, useSubtaskProgress, useTaskActions, useTaskIndex } from '@/data/tasks';
import {
  clipboardSummaryLabel, pasteLocationLabel, pasteTasksFromClipboard, useItemClipboard,
} from '@/features/clipboard/itemClipboard';
import { PasteBanner } from '@/features/clipboard/PasteBanner';
import {
  type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useAddShortcut, useKeyHandler, useListCursor, useScreenContext, useScreenFocused, useTaskShortcuts, viewStep,
} from '@/features/keyboard';
import { FAB_CLEARANCE, QuickAddHeaderButton, useQuickAdd } from '@/features/quick-add/QuickAdd';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { withoutNestedSubtasks } from '@/features/tasks/dayEntries';
import { EmptyTaskCard } from '@/features/tasks/EmptyTaskCard';
import { toggleTodayGroupFold, useTodayFoldedGroups } from '@/features/tasks/todayFold';
import { dayWord } from '@/features/tasks/todayList';
import { useOverdueDelete } from '@/features/tasks/DeleteOverdueSheet';
import { OverdueBar } from '@/features/tasks/OverdueBar';
import { DayEstimate, PlanDates } from '@/features/tasks/PlanDates';
import { planDays } from '@/features/tasks/planningDays';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { RepeatPreview } from '@/features/tasks/RepeatPreview';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { useBatchBarSpace } from '@/features/tasks/batchBarSpace';
import { type TaskListModel, TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { useScreenDefaults } from '@/features/tasks/useScreenDefaults';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { monthDayShown, weekDays, weekRangeLabel } from '@/features/tasks/weekNav';
import { TaskSelectionContext, useTaskSelection, useTaskSelectionContext } from '@/features/tasks/useTaskSelection';
import { DateStrip } from '@/features/today/DateStrip';
import type { DayDotMeta } from '@/lib/calendarDots';
import { useLogicalTodayKey } from '@/lib/clock';
import {
  deviceTimeZone, dueBucket, dueDate, formatDate, logicalDayStart, Temporal, weekdayName, weekStart,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { gridColumns } from '@/lib/layout';
import { useLayout } from '@/lib/layoutContext';
import { occurrenceDates } from '@/lib/occurrences';
import { usePersistentState } from '@/lib/persist';
import { say } from '@/lib/say';
import { nextOccurrence, type Task } from '@/lib/shared';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { yearCounts } from '@/lib/yearView';
import { CARD_GAP, CARD_INSET, radius, space, useTheme } from '@/theme';

function dotsForDays(days: ReadonlyMap<string, { real: Task[]; previews: Task[] }>, today: string) {
  const dots = new Map<string, DayDotMeta>();
  days.forEach(({ real, previews }, key) => {
    dots.set(key, { real: real.length, preview: previews.length, overdue: key < today && real.length > 0 });
  });
  return dots;
}

export type UpcomingView = 'week' | 'month' | 'year';
const VIEW_ORDER: readonly UpcomingView[] = ['week', 'month', 'year'];
const isUpcomingView = (value: string): value is UpcomingView => value === 'week' || value === 'month' || value === 'year';
const taskIdOf = (task: Task) => task.id;
const BEYOND_PREVIEW_DAYS = 30;
/** Late in a week the list still shows this many days from today; what comes after waits behind one line. */
const LIST_DAYS = 7;
const EMPTY_TASKS: Task[] = [];
const EMPTY_WEEK_MAP = new Map<string, { real: Task[]; previews: Task[] }>();
const EMPTY_BEYOND_WEEK: { key: string; real: Task[]; previews: Task[] }[] = [];

export default function Upcoming() {
  const [view, setStoredView] = usePersistentState<UpcomingView>('dayframe-upcoming-view', 'week', isUpcomingView);
  return <UpcomingScreen view={view} setStoredView={setStoredView} />;
}

export function UpcomingScreen({ view, setStoredView }: {
  view: UpcomingView; setStoredView: (next: UpcomingView) => void;
}) {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  useScreenContext('upcoming', isFocused);
  const prefs = usePersonalPrefs();
  const { tasks, roots, isLoading, refetch } = useTaskIndex();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const taskActions = useTaskActions();
  const clipboard = useItemClipboard();
  const { model, sheets } = useTaskListModel();
  // Long press on a task: multi-select (week and month lists); Android back and leaving the tab end it.
  const selection = useTaskSelection();
  const batchBarSpace = useBatchBarSpace();
  const { selecting } = selection;
  const [refreshing, setRefreshing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [showPlanDay, setShowPlanDay] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const clearSelection = selection.clear;
  // A selection belongs to the list it was made in.
  const setView = useCallback((next: UpcomingView) => {
    clearSelection();
    setStoredView(next);
  }, [clearSelection, setStoredView]);
  const [laterOpen, setLaterOpen] = useState(false);
  const [monthDay, setMonthDay] = useState<string | null>(null);
  // The month lists one day, today at first, until the whole month is asked for. `monthDay` is only ever a chosen day.
  const [monthAll, setMonthAll] = useState(false);
  const [openedDay, setOpenedDay] = useState<string | null>(null);
  // The calendar's shown month ("YYYY-MM") once the person moves it or picks one in the year view; until then it
  // follows the selected day, or this month.
  const [calendarMonth, setCalendarMonth] = useState<string | null>(null);
  const [yearShown, setYearShown] = useState<number | null>(null);
  const quickAdd = useQuickAdd();
  const flow = useTaskFlow();
  const listScroll = useRef<ScrollViewInstance>(null);
  const monthScroll = useRef<ScrollViewInstance>(null);
  const yearScroll = useRef<ScrollViewInstance>(null);
  useTabScrollTop('upcoming', view === 'week' ? listScroll : view === 'month' ? monthScroll : yearScroll);

  const zone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(prefs.dayStartHour, zone);
  const overdueOpen = !useTodayFoldedGroups(todayKey).has('overdue-rows');
  const now = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);
  const dayRefInstant = useMemo(
    () => logicalDayStart(now, zone, prefs.dayStartHour).add({ hours: 12 }),
    [now, zone, prefs.dayStartHour],
  );

  const shownMonth = calendarMonth ?? (monthDay ? monthDay.slice(0, 7) : now.toPlainYearMonth().toString());
  const shownDay = monthDayShown({ all: monthAll, chosen: monthDay, opened: openedDay, month: shownMonth, today: todayKey });

  // The + adds to the picked day of the week strip or of the calendar (today or future only).
  const focusDay = view === 'month' ? monthDay : view === 'week' ? picked : null;
  const canAddFocusDay = !!focusDay && focusDay >= todayKey;
  useScreenDefaults({
    dueToday: canAddFocusDay ? true : undefined,
    dueDate: canAddFocusDay ? focusDay : undefined,
  });
  const addOn = useCallback((date: Temporal.PlainDate) => {
    quickAdd.open({ dueToday: true, dueDate: date.toString(), shownDay: date.toString() });
  }, [quickAdd]);

  // The calendar widget opens a day here; `at` differs on every tap, so the same day can be opened twice.
  const params = useLocalSearchParams<{ view?: string; date?: string; at?: string }>();
  const link = (params.view ?? '') + '|' + (params.date ?? '') + '|' + (params.at ?? '');
  const [appliedLink, setAppliedLink] = useState('||');
  if (link !== appliedLink) {
    setAppliedLink(link);
    if (params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
      setMonthDay(params.date);
      setMonthAll(false);
      setCalendarMonth(null);
    }
  }
  const appliedViewLinkRef = useRef('||');
  useEffect(() => {
    if (link === appliedViewLinkRef.current) return;
    appliedViewLinkRef.current = link;
    if (params.view === 'month') setStoredView('month');
  }, [link, params.view, setStoredView]);

  // Another month opens on its first day with something on it. Picked once, so finishing a task never turns the day.
  const showMonth = useCallback((next: Temporal.PlainYearMonth) => {
    const first = next.toPlainDate({ day: 1 });
    const busy = planDays(tasks, first, next.toPlainDate({ day: next.daysInMonth }), todayKey, nextOccurrence);
    setCalendarMonth(next.toString());
    setMonthDay(null);
    setOpenedDay([...busy.keys()].sort()[0] ?? null);
  }, [tasks, todayKey]);
  const pickMonthDay = useCallback((day: string | null) => {
    if (!day) setCalendarMonth(shownMonth);
    setMonthDay(day);
    setMonthAll(!day);
  }, [shownMonth]);
  const openMonth = useCallback((year: number, month: number) => {
    showMonth(Temporal.PlainYearMonth.from({ year, month }));
    setMonthAll(false);
    setView('month');
  }, [setView, showMonth]);

  const overdue = useMemo(
    () => withoutNestedSubtasks(
      tasks.filter((item) => dueBucket(item, prefs.dayStartHour, dayRefInstant) === 'overdue'),
    ).sort(bySchedule),
    [tasks, prefs.dayStartHour, dayRefInstant],
  );
  const overdueDelete = useOverdueDelete(overdue, !selecting);

  // Week strip respects `startOfWeek` (`monday` or `sunday`), navigable into past weeks and future ones (weekNav).
  const week = useMemo(() => weekDays(now, prefs.startOfWeek, weekOffset), [now, prefs.startOfWeek, weekOffset]);
  const weekStartDay = week[0];
  const weekLastDay = week[6];

  // Expand both real tasks AND future repeat previews across the visible week window.
  const weekMap = useMemo(() => {
    if (view !== 'week') return EMPTY_WEEK_MAP;
    return planDays(tasks, weekStartDay, weekLastDay, todayKey, nextOccurrence, bySchedule);
  }, [view, tasks, weekStartDay, weekLastDay, todayKey]);

  const weekDots = useMemo(() => dotsForDays(weekMap, todayKey), [weekMap, todayKey]);

  // Collect further-out dated tasks AND repeat previews for the next 30 days after the current week when viewing weekOffset === 0.
  const beyondWeek = useMemo(() => {
    if (view !== 'week' || weekOffset !== 0) return EMPTY_BEYOND_WEEK;
    const beyondStart = weekLastDay.add({ days: 1 });
    const previewEnd = now.add({ days: BEYOND_PREVIEW_DAYS });
    const groups = new Map<string, { real: Task[]; previews: Task[] }>();
    for (const task of tasks) {
      const due = dueDate(task);
      if (!due) continue;
      const dueKey = due.toString();
      if (Temporal.PlainDate.compare(beyondStart, previewEnd) <= 0) {
        for (const date of occurrenceDates(task, beyondStart, previewEnd, nextOccurrence)) {
          const key = date.toString();
          const entry = groups.get(key) ?? { real: [], previews: [] };
          (key === dueKey ? entry.real : entry.previews).push(task);
          groups.set(key, entry);
        }
      }
      // Keep far-future real tasks scheduled beyond the 30-day repeat preview window.
      if (Temporal.PlainDate.compare(due, previewEnd) > 0 && Temporal.PlainDate.compare(due, beyondStart) >= 0) {
        const entry = groups.get(dueKey) ?? { real: [], previews: [] };
        entry.real.push(task);
        groups.set(dueKey, entry);
      }
    }
    groups.forEach((entry) => {
      entry.real = withoutNestedSubtasks(entry.real).sort(bySchedule);
      entry.previews.sort(bySchedule);
    });
    return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, entry]) => ({ key, ...entry }));
  }, [view, tasks, weekOffset, weekLastDay, now]);

  const { width, height, fontScale } = useWindowDimensions();
  // Lower than any phone held upright: the half of a split screen.
  const shortWindow = height < 560;
  const selected = picked && week.some((date) => date.toString() === picked) ? picked : null;

  const showToday = weekOffset !== 0 || (selected !== null && selected !== todayKey);
  const weekLabel = weekRangeLabel(week, now);
  const otherYear = weekStartDay.year !== now.year;
  const roomForText = width / Math.max(1, fontScale);
  const compactWeek = roomForText < (otherYear ? 400 : showToday ? 350 : 330);
  // At large text the range and 오늘 do not fit side by side.
  const todayBelow = roomForText < (otherYear ? 330 : 260);

  const laterFrom = now.add({ days: LIST_DAYS }).toString();
  const laterDays = selected ? EMPTY_BEYOND_WEEK : beyondWeek.filter((day) => day.key >= laterFrom);
  const laterLabel = laterDays.length ? `${Number(laterDays[0].key.slice(5, 7))}월 ${Number(laterDays[0].key.slice(8))}일 이후` : '';
  const laterCount = laterDays.reduce((total, day) => total + day.real.length, 0);
  const plannerDays = useMemo(() => {
    if (view !== 'week') return EMPTY_BEYOND_WEEK;
    return selected
      ? [{ key: selected, ...(weekMap.get(selected) ?? { real: [], previews: [] }) }]
      : [
        ...week
          .filter((date) => weekOffset !== 0 || Temporal.PlainDate.compare(date, now) >= 0)
          .map((date) => {
            const key = date.toString();
            const entry = weekMap.get(key) ?? { real: [], previews: [] };
            return { key, ...entry };
          }),
        ...(laterOpen ? beyondWeek : beyondWeek.filter((day) => day.key < laterFrom)),
      ];
  }, [view, selected, weekMap, week, weekOffset, now, beyondWeek, laterOpen, laterFrom]);

  const weekVisibleTasks = useMemo(() => {
    if (view !== 'week') return [];
    const raw = [
      ...(weekOffset === 0 && !selected && (selecting || overdueOpen) ? overdue : []),
      ...plannerDays.flatMap((d) => d.real),
    ];
    const seen = new Set<string>();
    const unique: Task[] = [];
    for (const task of raw) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      unique.push(task);
    }
    return unique;
  }, [view, weekOffset, selected, selecting, overdueOpen, overdue, plannerDays]);

  const monthDays = useMemo(() => {
    if (view !== 'month') return EMPTY_WEEK_MAP;
    const shown = Temporal.PlainYearMonth.from(shownMonth);
    const first = shown.toPlainDate({ day: 1 });
    const last = shown.toPlainDate({ day: shown.daysInMonth });
    return planDays(tasks, first, last, todayKey, nextOccurrence, bySchedule);
  }, [view, tasks, shownMonth, todayKey]);

  const monthListed = useMemo(() => {
    if (view !== 'month') return [];
    const keys = [...monthDays.keys()].filter((key) => !shownDay || key === shownDay).sort();
    if (shownDay && !monthDays.has(shownDay)) keys.push(shownDay);
    return keys;
  }, [view, monthDays, shownDay]);

  const monthVisibleTasks = useMemo(() => {
    if (view !== 'month') return [];
    const seen = new Set<string>();
    const unique: Task[] = [];
    for (const key of monthListed) {
      for (const task of monthDays.get(key)?.real ?? []) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        unique.push(task);
      }
    }
    return unique;
  }, [view, monthListed, monthDays]);

  const activeVisibleTasks = view === 'week' ? weekVisibleTasks : view === 'month' ? monthVisibleTasks : EMPTY_TASKS;
  useAssistantSource(isFocused, {
    screen: 'upcoming', date: (view === 'week' ? picked : view === 'month' ? monthDay : null) ?? undefined,
    view: view === 'week' ? '주 ' + weekStartDay.toString() + ' ~ ' + weekLastDay.toString()
      : view === 'month' ? '월 ' + shownMonth : '연 ' + (yearShown ?? now.year),
    taskIds: [...(selection.selectedIds ?? [])], taskRows: activeVisibleTasks.slice(0, 80).map(taskIdOf),
  });
  // A fold, another day or week, or a change of the task itself takes rows away: what is not a row is not selected.
  // Before the screen is drawn, so no press falls between the two.
  const keepOnly = selection.keepOnly;
  useLayoutEffect(() => {
    if (selecting) keepOnly(activeVisibleTasks);
  }, [selecting, activeVisibleTasks, keepOnly]);
  const canSelect = selecting || (
    view === 'month' && !monthDay ? [...monthDays.values()].some((day) => day.real.length > 0)
      : activeVisibleTasks.length > 0 || (view === 'week' && weekOffset === 0 && !selected && overdue.length > 0)
  );

  const anySheetOpen = !!sheets.scheduling || !!sheets.menu || showPlanDay || menuOpen || comparing;

  const swipeWeek = useMemo(() => Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-18, 18])
    .runOnJS(true)
    .onEnd((event) => {
      if (event.translationX < -44) {
        haptic.tap();
        setPicked(null);
        setWeekOffset((w) => w + 1);
      } else if (event.translationX > 44) {
        haptic.tap();
        setPicked(null);
        setWeekOffset((w) => w - 1);
      }
    }), []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const stepWeekDay = useCallback((delta: -1 | 1) => {
    const idx = selected ? week.findIndex((d) => d.toString() === selected) : -1;
    if (idx < 0) {
      setPicked(week[0].toString());
      haptic.tap();
      return;
    }
    const next = idx + delta;
    if (next >= 0 && next < week.length) {
      setPicked(week[next].toString());
      haptic.tap();
      return;
    }
    if (next < 0) {
      setWeekOffset((w) => w - 1);
      setPicked(week[0].subtract({ days: 1 }).toString());
      haptic.tap();
      return;
    }
    if (next >= week.length) {
      setWeekOffset((w) => w + 1);
      setPicked(week[week.length - 1].add({ days: 1 }).toString());
      haptic.tap();
    }
  }, [selected, week]);

  useAddShortcut(selecting ? undefined : () => quickAdd.open(), { typing: 'any' });

  const weekCursor = useListCursor(weekVisibleTasks, taskIdOf, {
    enabled: isFocused && view === 'week' && !anySheetOpen,
    scrollRef: listScroll,
    estimatedRowHeight: 64,
    headerOffset: 100,
  });

  const onBeforeWeekKey = useCallback((event: HardwareKeyEvent, focused: Task | null) => {
    if (event.editing) return false;
    if (matchesCombo(event, 'arrowleft') || matchesCombo(event, 'h')) {
      stepWeekDay(-1);
      return true;
    }
    if (matchesCombo(event, 'arrowright') || matchesCombo(event, 'l')) {
      stepWeekDay(1);
      return true;
    }
    if (matchesCombo(event, '[')) {
      haptic.tap();
      setPicked(null);
      setWeekOffset((w) => w - 1);
      return true;
    }
    if (matchesCombo(event, ']')) {
      haptic.tap();
      setPicked(null);
      setWeekOffset((w) => w + 1);
      return true;
    }
    if (matchesCombo(event, 't') && !focused) {
      haptic.tap();
      setPicked(null);
      setWeekOffset(0);
      return true;
    }
    if (matchesCombo(event, 'o') && !focused && weekOffset === 0 && !selected && !selecting && overdue.length > 0) {
      haptic.tap();
      toggleTodayGroupFold('overdue-rows', todayKey);
      return true;
    }
    return false;
  }, [todayKey, overdue.length, selected, selecting, stepWeekDay, weekOffset]);

  const onAfterWeekKey = useCallback((event: HardwareKeyEvent, focused: Task | null) => {
    if (event.editing) return false;
    if (!focused && selected && matchesCombo(event, 'escape')) {
      haptic.tap();
      setPicked(null);
      return true;
    }
    return false;
  }, [selected]);

  useTaskShortcuts(weekCursor, {
    enabled: isFocused && view === 'week' && !anySheetOpen,
    selecting,
    onToggleSelect: selection.toggle,
    onStartSelect: selection.start,
    onSchedule: sheets.setScheduling,
    onOpenMenu: sheets.setMenu,
    onToggleSubtasks: model.toggleSubtasks,
    onAddSubtask: model.addSubtask,
    onBefore: onBeforeWeekKey,
    onAfter: onAfterWeekKey,
  });

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      const dir = event.modal ? 0 : viewStep(event, 'shift+');
      if (dir) {
        if (!event.repeat) {
          const idx = VIEW_ORDER.indexOf(view);
          const next = VIEW_ORDER[(idx + dir + VIEW_ORDER.length) % VIEW_ORDER.length];
          haptic.tap();
          setView(next);
        }
        return true;
      }
      if (matchesCombo(event, 'r')) {
        if (!event.repeat) {
          void refresh();
          say('새로고침 중이에요.');
        }
        return true;
      }
      if (view === 'year') {
        if (matchesCombo(event, '[') || matchesCombo(event, 'arrowleft') || matchesCombo(event, 'h')) {
          haptic.tap();
          setYearShown((y) => (y ?? now.year) - 1);
          return true;
        }
        if (matchesCombo(event, ']') || matchesCombo(event, 'arrowright') || matchesCombo(event, 'l')) {
          haptic.tap();
          setYearShown((y) => (y ?? now.year) + 1);
          return true;
        }
        if (matchesCombo(event, 't')) {
          haptic.tap();
          setYearShown(now.year);
          return true;
        }
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused && !anySheetOpen },
  );

  const focusDayInWeek = useCallback((date: Temporal.PlainDate) => {
    haptic.tap();
    const targetKey = date.toString();
    if (selected === targetKey) {
      setPicked(null);
      return;
    }
    const baseWeekStart = weekStart(now, prefs.startOfWeek);
    const targetWeekStart = weekStart(date, prefs.startOfWeek);
    const diffWeeks = Math.round(baseWeekStart.until(targetWeekStart, { largestUnit: 'days' }).days / 7);
    setWeekOffset(diffWeeks);
    setPicked(targetKey);
  }, [selected, now, prefs.startOfWeek]);

  const jumpToToday = () => {
    haptic.tap();
    if (view === 'week') {
      setPicked(null);
      setWeekOffset(0);
      listScroll.current?.scrollTo({ y: 0, animated: true });
    } else if (view === 'month') {
      setCalendarMonth(now.toPlainYearMonth().toString());
      pickMonthDay(todayKey);
      monthScroll.current?.scrollTo({ y: 0, animated: true });
    } else {
      setYearShown(now.year);
      yearScroll.current?.scrollTo({ y: 0, animated: true });
    }
  };

  const canPasteTasks = clipboard?.kind === 'tasks' && clipboard.items.length > 0;
  const pasteTargetIso = view === 'month'
    ? (monthDay ?? todayKey)
    : view === 'week'
      ? (selected ?? (weekOffset === 0 ? todayKey : week[0].toString()))
      : todayKey;
  const pasteLoc = useMemo(() => {
    const targetDate = Temporal.PlainDate.from(pasteTargetIso);
    const offset = now.until(targetDate, { largestUnit: 'days' }).days;
    return pasteLocationLabel({ dateLabel: dayWord(targetDate, offset) });
  }, [pasteTargetIso, now]);
  const handlePaste = useCallback(() => {
    if (!canPasteTasks) return;
    pasteTasksFromClipboard(
      { dateIso: pasteTargetIso, timezone: zone },
      { create: taskActions.create, remove: taskActions.remove, locationLabel: pasteLoc },
    );
  }, [canPasteTasks, pasteTargetIso, zone, taskActions.create, taskActions.remove, pasteLoc]);
  const pasteBanner = !selecting && view !== 'year' ? (
    <PasteBanner accept="tasks" inView={view === 'week'} locationLabel={pasteLoc} onPaste={handlePaste} />
  ) : null;

  const moveWeek = (to: (from: number) => number) => {
    haptic.tap();
    setPicked(null);
    setWeekOffset(to);
  };
  const weekToday = showToday ? (
    <Pressable
      accessibilityRole="button" accessibilityLabel="이번 주로 돌아가기" hitSlop={8}
      onPress={jumpToToday}
      style={({ pressed }) => [styles.today, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="smallStrong" tone="accent">오늘</Txt>
    </Pressable>
  ) : null;
  // In a short split-screen window these scroll away with the list, which the keyboard would otherwise leave no room.
  const weekControls = view === 'week' ? (
    <SectionCard style={styles.calendarCard}>
      <View style={styles.weekNav}>
        <View style={styles.weekSide}>
          <IconButton name="chevron-left" label="이전 주" color={colors.text} onPress={() => moveWeek((w) => w - 1)} />
        </View>
        <Txt variant="bodyStrong" tabular numberOfLines={todayBelow ? 2 : 1} accessibilityLabel={weekLabel} style={{ flexShrink: 1, textAlign: 'center' }}>
          {compactWeek
            ? `${otherYear ? weekStartDay.year + '. ' : ''}${weekStartDay.month}/${weekStartDay.day} ~ ${weekLastDay.month}/${weekLastDay.day}`
            : weekLabel.replace(/~ \d+년 /, '~ ')}
        </Txt>
        <View style={[styles.weekSide, { justifyContent: 'flex-end' }]}>
          {todayBelow ? null : weekToday}
          <IconButton name="chevron-right" label="다음 주" color={colors.text} onPress={() => moveWeek((w) => w + 1)} />
        </View>
      </View>
      {todayBelow ? weekToday : null}
      <GestureDetector gesture={swipeWeek}>
        <View collapsable={false}>
          <DateStrip flat days={week} selected={selected} today={todayKey} dots={weekDots}
            onSelect={(day) => setPicked(day.toString() === selected ? null : day.toString())} />
        </View>
      </GestureDetector>
    </SectionCard>
  ) : null;

  return (
    <TaskSelectionContext.Provider value={selection}><Screen>
      <Header
        menu title="예정"
        right={(
          <View style={styles.headerActions}>
            <AssistantButton />
            {!selecting ? <QuickAddHeaderButton /> : null}
            <IconButton
              name="more-horizontal" label="더 보기"
              onPress={() => {
                haptic.tap();
                setMenuOpen(true);
              }}
              color={selecting ? colors.accentText : colors.textMuted} />
          </View>
        )} />
      <View style={{ paddingHorizontal: CARD_INSET, paddingBottom: CARD_GAP }}>
        <Segmented<UpcomingView>
          value={view} onChange={setView}
          options={[
            { value: 'week', label: '주' },
            { value: 'month', label: '월' },
            { value: 'year', label: '연' },
          ]} />
      </View>
      {view === 'year' ? (
        <YearView
          scrollRef={yearScroll} tasks={tasks} year={yearShown ?? now.year} today={now} onYearChange={setYearShown}
          onPickMonth={openMonth} refreshing={refreshing} onRefresh={refresh} />
      ) : view === 'month' ? (
        <MonthView
          scrollRef={monthScroll} model={model} days={monthDays} listed={monthListed} visibleTasks={monthVisibleTasks}
          today={now} timeFormat={prefs.timeFormat}
          month={shownMonth} onMonthChange={showMonth} selected={monthDay} shown={shownDay}
          onSelect={pickMonthDay} onAdd={addOn} refreshing={refreshing} onRefresh={refresh}
          keyboardActive={isFocused && view === 'month' && !anySheetOpen}
          onSchedule={sheets.setScheduling} onOpenMenu={sheets.setMenu} pasteBanner={pasteBanner} />
      ) : (
        <>
          {shortWindow && !isLoading ? null : weekControls}
          {/* Never in the list: scrolled away, it could not show that something was copied. */}
          {pasteBanner}

          {isLoading ? <Loading /> : (
            <ScreenKeyboardAvoid scroll={listScroll}>
              <ScrollView
                ref={listScroll}
                onScrollBeginDrag={closeActiveSwipe}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingBottom: selecting ? batchBarSpace : FAB_CLEARANCE, flexGrow: 1 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}>
                {shortWindow ? weekControls : null}
                <View style={styles.cards}>
                {weekOffset === 0 && !selected && overdue.length > 0 ? (
                  <SectionCard header={(
                    <OverdueBar
                      plain
                      count={overdue.length} open={selecting || overdueOpen}
                      onToggle={selecting ? undefined : () => toggleTodayGroupFold('overdue-rows', todayKey)}
                      onSpread={() => setShowPlanDay(true)} spreadLabel="지난 할 일 여러 날로 나누기"
                      onMoveToday={() => {
                        haptic.success();
                        const undo = flow.moveOverdueToday(overdue);
                        showToast(`지난 할 일 ${overdue.length}개를 오늘로 옮겼어요.`, { actionLabel: '실행 취소', onAction: undo });
                      }}
                      moveTodayLabel="지난 할 일 모두 오늘로 옮기기"
                      onCompleteAll={selecting ? undefined : overdueDelete.completeAll}
                      onDeleteAll={selecting ? undefined : overdueDelete.deleteAll} onPickDelete={overdueDelete.pick} />
                  )}>
                    {selecting || overdueOpen ? <TaskRows staticLayout model={model} tasks={overdue} focusedTaskId={weekCursor.focusedId} /> : null}
                  </SectionCard>
                ) : null}

                {!selected && plannerDays.every(day => !day.real.length && !day.previews.length) ? (
                  <EmptyTaskCard title={weekOffset === 0 ? '이번 주 남은 할 일이 없어요.' : '이 주에는 할 일이 없어요.'} />
                ) : null}
                {plannerDays.map((day) => {
                  const date = Temporal.PlainDate.from(day.key);
                  const title = dayTitle(date, now);
                  const total = day.real.length + day.previews.length;
                  const canAdd = Temporal.PlainDate.compare(date, now) >= 0;
                  if (total === 0 && selected) return <EmptyDay key={day.key} date={date} today={now} onAdd={addOn} />;
                  if (total === 0) {
                    if (canAdd) {
                      return (
                        <Pressable
                          key={day.key}
                          accessibilityRole="button"
                          accessibilityLabel={`${title}, 할 일 추가`}
                          onPress={() => {
                            haptic.tap();
                            addOn(date);
                          }}
                          style={({ pressed }) => [styles.freeDay, pressed && { opacity: 0.6 }]}>
                          <Txt variant={date.equals(now) ? 'smallStrong' : 'small'} tone={date.equals(now) ? 'default' : 'faint'} style={{ flex: 1 }}>{title}</Txt>
                          <View style={styles.addBtn} pointerEvents="none">
                            <Icon name="plus" size={16} color={colors.textFaint} />
                          </View>
                        </Pressable>
                      );
                    }
                    return (
                      <View key={day.key} style={styles.freeDay}>
                        <Txt variant="small" tone="faint" style={{ flex: 1 }}>{title}</Txt>
                      </View>
                    );
                  }
                  return (
                    <SectionCard
                      key={day.key}
                      header={(
                        <DayHeader date={date} today={now} count={total} entry={selected ? day : undefined} onAdd={addOn}
                          title={{ label: `${title}, 일정 ${total}개${selected === day.key ? ', 전체 보기' : ', 이 날만 보기'}`, onPress: () => focusDayInWeek(date) }} />
                      )}>
                      {day.real.length ? <TaskRows staticLayout model={model} tasks={day.real} hideDate focusedTaskId={weekCursor.focusedId} /> : null}
                      {day.real.length > 0 && day.previews.length > 0 ? <Divider inset={space.lg} /> : null}
                      {day.previews.map((task, index) => (
                        <RepeatPreview key={task.id + '-' + day.key} task={task} timeFormat={prefs.timeFormat} isLast={index === day.previews.length - 1} />
                      ))}
                    </SectionCard>
                  );
                })}
                {selected ? <WholeLine label="주간 전체 보기" onPress={() => setPicked(null)} /> : null}
                {laterDays.length ? (
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={`${laterLabel}${laterCount ? `, 할 일 ${laterCount}개` : ''}`}
                    accessibilityState={{ expanded: laterOpen }}
                    onPress={() => {
                      haptic.tap();
                      setLaterOpen(!laterOpen);
                    }}
                    style={({ pressed }) => [styles.later, pressed && { opacity: 0.6 }]}>
                    <Txt variant="smallStrong" tone="muted" style={{ flex: 1 }}>{laterLabel}</Txt>
                    {laterCount ? <Txt variant="small" tone="faint" tabular>{laterCount}</Txt> : null}
                    <Icon name={laterOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textFaint} />
                  </Pressable>
                ) : null}
                </View>
              </ScrollView>
            </ScreenKeyboardAvoid>
          )}
          <SelectionBatchBar selection={selection} inView={weekVisibleTasks} />
        </>
      )}

      <Sheet visible={comparing} onClose={() => setComparing(false)} title={weekRangeLabel(week, now)}>
        <ScrollView style={{ flexShrink: 1 }}>
          <PlanDates dates={week} today={now} entries={weekMap} onPick={date => {
            setComparing(false);
            setPicked(date.toString());
            listScroll.current?.scrollTo({ y: 0, animated: false });
          }} />
        </ScrollView>
      </Sheet>

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        <PlainScroll style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
          {canPasteTasks && clipboard ? (
            <Row
              icon="clipboard"
              label={`${clipboardSummaryLabel(clipboard)} 붙여넣기`}
              detail={pasteLoc || undefined}
              onPress={() => {
                setMenuOpen(false);
                handlePaste();
              }} />
          ) : null}
          {canSelect ? (
            <Row
              icon="check-square" label={selecting ? '선택 취소' : '여러 개 선택'}
              onPress={() => {
                haptic.tap();
                setMenuOpen(false);
                if (selecting) {
                  clearSelection();
                  return;
                }
                // No day chosen: the whole month is what there is to select from.
                if (view === 'month' && !monthDay) setMonthAll(true);
                selection.enter();
              }} />
          ) : null}
          {view === 'week' && !selecting && !isLoading ? (
            <Row
              icon="bar-chart-2" label="주간 비교"
              onPress={() => {
                haptic.tap();
                setMenuOpen(false);
                setComparing(true);
              }} />
          ) : null}
          {/* While 지난 일 is on screen its own button does this. */}
          {overdue.length > 0 && (view !== 'week' || weekOffset !== 0 || selected) ? (
            <Row
              icon="compass" label="여러 날로 나누기" detail={`지난 일 ${overdue.length}`}
              onPress={() => {
                haptic.tap();
                setMenuOpen(false);
                setShowPlanDay(true);
              }} />
          ) : null}
          {/* The week's own 오늘 is always in view; the month's and the year's scroll away with the calendar. */}
          {view !== 'week' || !showToday || shortWindow ? (
            <Row
              icon="calendar" label="오늘로 이동"
              onPress={() => {
                setMenuOpen(false);
                jumpToToday();
              }} />
          ) : null}
          <Row
            icon="search" label="검색"
            onPress={() => {
              setMenuOpen(false);
              router.push('/search');
            }} />
        </PlainScroll>
      </Sheet>

      <TaskListSheets sheets={sheets} />
      <PlanDaySheet
        visible={showPlanDay} onClose={() => setShowPlanDay(false)} initialTab="overdue"
        overdue={overdue} allOpen={tasks} openRoots={roots} subtaskProgress={subtaskProgress} />
      {overdueDelete.layer}
    </Screen></TaskSelectionContext.Provider>
  );
}

/** "오늘 · 11월 23일 (월)", "내일 · 11월 24일 (화)", "수요일 · 11월 25일", or the plain date when further away. */
function dayTitle(date: Temporal.PlainDate, now: Temporal.PlainDate): string {
  const label = formatDate(date, now);
  if (/^\d/.test(label)) return label;
  const day = `${date.month}월 ${date.day}일`;
  return label.endsWith('요일') ? `${label} · ${day}` : `${label} · ${day} (${weekdayName(date)})`;
}

/** `entry`: the hours of a day shown on its own. Beside each other the days are compared in 주간 비교. */
function DayHeader({ date, today, count, entry, title, onAdd }: {
  date: Temporal.PlainDate; today: Temporal.PlainDate; count: number;
  entry?: { real: Task[]; previews: Task[] };
  /** Makes the title a button. */
  title?: { label: string; onPress: () => void };
  onAdd: (date: Temporal.PlainDate) => void;
}) {
  const past = Temporal.PlainDate.compare(date, today) < 0;
  const name = (
    <>
      <Txt variant="smallStrong" tone={past ? 'danger' : date.equals(today) ? 'default' : 'muted'} numberOfLines={2}
        accessibilityRole={title ? undefined : 'header'} style={{ flexShrink: 1 }}>{dayTitle(date, today)}</Txt>
      <Txt variant="meta" tone="faint" tabular>{count}</Txt>
    </>
  );
  return (
    <View style={styles.dayCardHeader}>
      {title ? (
        <Pressable accessibilityRole="button" accessibilityLabel={title.label} onPress={title.onPress}
          style={({ pressed }) => [styles.dayCardTitleBtn, pressed && { opacity: 0.6 }]}>
          {name}
        </Pressable>
      ) : <View style={styles.dayCardTitleBtn}>{name}</View>}
      <View style={styles.dayCardEnd}>
        {entry ? <DayEstimate entry={entry} /> : null}
        {past ? null : <AddButton date={date} onPress={() => onAdd(date)} />}
      </View>
    </View>
  );
}

/** The same `+` as Today's group headings. */
function AddButton({ date, onPress }: { date: Temporal.PlainDate; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${date.month}월 ${date.day}일에 할 일 추가`} hitSlop={10}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.addBtn, pressed && { backgroundColor: colors.surfaceMuted, opacity: 0.85 }]}>
      <Icon name="plus" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

/** Under a day shown on its own: back to every day of the week or month. */
function WholeLine({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.whole, pressed && { opacity: 0.6 }]}>
      <Txt variant="smallStrong" tone="accent">{label}</Txt>
    </Pressable>
  );
}

/** Only a selected, writable day offers quick add. Keep the unfiltered week's quiet day rows. */
function EmptyDay({ date, today, onAdd }: {
  date: Temporal.PlainDate; today: Temporal.PlainDate; onAdd: (date: Temporal.PlainDate) => void;
}) {
  const offset = today.until(date).days;
  return (
    <EmptyTaskCard title={`${dayWord(date, offset)} 할 일이 없어요.`}
      action={offset >= 0 ? {
        label: '할 일 추가', accessibilityLabel: `${dayTitle(date, today)}, 할 일 추가`, icon: 'plus', onPress: () => onAdd(date),
      } : undefined} />
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  // The same line as the calendar's own under 월, so nothing moves between the two.
  weekNav: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  weekSide: { flex: 1, minWidth: 40, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  today: { minHeight: 36, paddingHorizontal: space.sm, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  cards: { gap: CARD_GAP },
  calendarCard: { paddingHorizontal: space.xs, paddingVertical: space.xs, marginBottom: CARD_GAP },
  // With large text the hours and + go under the name of the day.
  dayCardHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, paddingHorizontal: space.lg },
  dayCardEnd: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  dayCardTitleBtn: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, minWidth: 0 },
  addBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginRight: -space.sm },
  whole: { minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  later: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 48,
    paddingLeft: CARD_INSET + space.lg, paddingRight: CARD_INSET + space.lg,
  },
  // A day with nothing on it: one quiet line on the canvas between the cards, no card of its own.
  freeDay: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingLeft: CARD_INSET + space.lg, paddingRight: CARD_INSET + space.sm },
});

/**
 * A month at a glance. Density dots mark workload per day (real tasks solid, repeat previews hollow, overdue past
 * days in danger red); swipe left/right to change months.
 */
function MonthView({
  scrollRef, model, days, listed, visibleTasks: monthVisibleTasks, today: now, timeFormat, month: monthKey, onMonthChange, selected, shown, onSelect, onAdd,
  refreshing, onRefresh, keyboardActive, onSchedule, onOpenMenu, pasteBanner,
}: {
  scrollRef: RefObject<ScrollViewInstance | null>;
  model: TaskListModel;
  days: Map<string, { real: Task[]; previews: Task[] }>;
  listed: string[];
  visibleTasks: Task[];
  today: Temporal.PlainDate;
  timeFormat: TimeFormat;
  /** The shown month, "YYYY-MM"; held by the screen so the year view can open a month here. */
  month: string; onMonthChange: (month: Temporal.PlainYearMonth) => void;
  /** `selected` is the day the person chose, `shown` the one listed; null lists the month. */
  selected: string | null; shown: string | null; onSelect: (day: string | null) => void; onAdd: (date: Temporal.PlainDate) => void;
  refreshing: boolean; onRefresh: () => void;
  keyboardActive: boolean;
  onSchedule: (task: Task) => void;
  onOpenMenu: (task: Task) => void;
  pasteBanner?: ReactNode;
}) {
  const { colors } = useTheme();
  const selection = useTaskSelectionContext();
  const batchBarSpace = useBatchBarSpace();
  const picked = useMemo(() => (selected ? Temporal.PlainDate.from(selected) : null), [selected]);
  const month = useMemo(() => Temporal.PlainYearMonth.from(monthKey), [monthKey]);
  const isCurrentMonth = month.equals(now.toPlainYearMonth());
  const monthLabel = month.year !== now.year ? `${month.year}년 ${month.month}월` : `${month.month}월`;

  const dayDots = useMemo(() => dotsForDays(days, now.toString()), [days, now]);

  const stepMonthDay = useCallback((delta: -1 | 1) => {
    const base = shown ? Temporal.PlainDate.from(shown) : now;
    const next = base.add({ days: delta });
    const nextMonth = next.toPlainYearMonth();
    if (nextMonth.toString() !== monthKey) {
      onMonthChange(nextMonth);
    }
    onSelect(next.toString());
    haptic.tap();
  }, [monthKey, now, onMonthChange, onSelect, shown]);

  const cursor = useListCursor(monthVisibleTasks, taskIdOf, {
    enabled: keyboardActive,
    scrollRef,
    estimatedRowHeight: 64,
    headerOffset: 340,
  });

  const onBeforeMonthKey = useCallback((event: HardwareKeyEvent, focused: Task | null) => {
    if (event.editing) return false;
    if (matchesCombo(event, '[')) {
      haptic.tap();
      onMonthChange(month.subtract({ months: 1 }));
      return true;
    }
    if (matchesCombo(event, ']')) {
      haptic.tap();
      onMonthChange(month.add({ months: 1 }));
      return true;
    }
    if (matchesCombo(event, 'arrowleft') || matchesCombo(event, 'h')) {
      stepMonthDay(-1);
      return true;
    }
    if (matchesCombo(event, 'arrowright') || matchesCombo(event, 'l')) {
      stepMonthDay(1);
      return true;
    }
    if (matchesCombo(event, 't') && !focused) {
      haptic.tap();
      onMonthChange(now.toPlainYearMonth());
      onSelect(now.toString());
      return true;
    }
    return false;
  }, [month, now, onMonthChange, onSelect, stepMonthDay]);

  const onAfterMonthKey = useCallback((event: HardwareKeyEvent, focused: Task | null) => {
    if (event.editing) return false;
    if (!focused && selected && matchesCombo(event, 'escape')) {
      haptic.tap();
      onSelect(null);
      return true;
    }
    return false;
  }, [onSelect, selected]);

  useTaskShortcuts(cursor, {
    enabled: keyboardActive,
    selecting: !!selection?.selecting,
    onToggleSelect: selection?.toggle,
    onStartSelect: selection?.start,
    onSchedule,
    onOpenMenu,
    onToggleSubtasks: model.toggleSubtasks,
    onAddSubtask: model.addSubtask,
    onBefore: onBeforeMonthKey,
    onAfter: onAfterMonthKey,
  });

  return (
    <>
    <ScreenKeyboardAvoid scroll={scrollRef}>
      <ScrollView
        ref={scrollRef}
        onScrollBeginDrag={closeActiveSwipe}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: selection?.selecting ? batchBarSpace : FAB_CLEARANCE, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} />}>
        <SectionCard style={styles.calendarCard}>
          <MonthCalendar
            initial={picked ?? now} month={month} selected={picked} today={now} dayDots={dayDots}
            onMonthChange={onMonthChange}
            onSelect={(date) => onSelect(date.toString() === selected ? null : date.toString())}
            onLongPress={(date) => {
              onSelect(date.toString());
              if (Temporal.PlainDate.compare(date, now) >= 0) {
                onAdd(date);
              }
            }} />
        </SectionCard>
        {pasteBanner}
        {listed.length === 0 ? (
          <EmptyTaskCard title={`${isCurrentMonth ? '이번 달' : monthLabel} 할 일이 없어요.`} />
        ) : (
          <View style={styles.cards}>
            {listed.map((key) => {
              const date = Temporal.PlainDate.from(key);
              const entry = days.get(key) ?? { real: [], previews: [] };
              if (!entry.real.length && !entry.previews.length) return <EmptyDay key={key} date={date} today={now} onAdd={onAdd} />;
              return (
                <SectionCard
                  key={key}
                  header={(
                    <DayHeader date={date} today={now} count={entry.real.length + entry.previews.length} entry={shown ? entry : undefined} onAdd={onAdd} />
                  )}>
                  {entry.real.length ? <TaskRows staticLayout model={model} tasks={entry.real} hideDate focusedTaskId={cursor.focusedId} /> : null}
                  {entry.real.length > 0 && entry.previews.length > 0 ? <Divider inset={space.lg} /> : null}
                  {entry.previews.map((task, index) => (
                    <RepeatPreview key={task.id + '-' + key} task={task} timeFormat={timeFormat} isLast={index === entry.previews.length - 1} />
                  ))}
                </SectionCard>
              );
            })}
            {shown ? <WholeLine label={`${monthLabel} 전체 보기`} onPress={() => onSelect(null)} /> : null}
          </View>
        )}
      </ScrollView>
    </ScreenKeyboardAvoid>
    {selection ? <SelectionBatchBar selection={selection} inView={monthVisibleTasks} /> : null}
    </>
  );
}

/**
 * The year at a glance. Per-day counts are built once per task list and year (repeats included, as in the month
 * view); the twelve months are memoized blocks, so only months whose days changed re-render.
 */
function YearView({ scrollRef, tasks, year, today: now, onYearChange, onPickMonth, refreshing, onRefresh }: {
  scrollRef: RefObject<ScrollViewInstance | null>;
  tasks: Task[]; year: number; today: Temporal.PlainDate;
  onYearChange: (year: number) => void; onPickMonth: (year: number, month: number) => void;
  refreshing: boolean; onRefresh: () => void;
}) {
  const { colors } = useTheme();
  const { column } = useLayout();
  const counts = useMemo(() => yearCounts(tasks, year, nextOccurrence, now), [tasks, year, now]);
  // Three months a row on a phone; four in a tablet's column, so a landscape screen shows the year in three rows.
  const columns = column.maxWidth === undefined ? 3 : gridColumns(column.width - 2 * space.lg, 150, 3, 6, 20);
  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: FAB_CLEARANCE, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} />}>
      <YearCalendar
        year={year} today={now} counts={counts} columns={columns} onYearChange={onYearChange} onPickMonth={onPickMonth} />
    </ScrollView>
  );
}
