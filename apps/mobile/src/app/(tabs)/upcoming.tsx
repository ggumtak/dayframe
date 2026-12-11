import { router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, RefreshControl, ScrollView } from 'react-native-gesture-handler';

import { EmptyUpcoming } from '@/components/art';
import { type DayDotMeta, MonthCalendar } from '@/components/MonthCalendar';
import { closeActiveSwipe } from '@/components/SortableList';
import { YearCalendar } from '@/components/YearCalendar';
import { Divider, Header, Icon, IconButton, Loading, Row, Screen, SectionCard, Segmented, Sheet, Txt } from '@/components/ui';
import { bySchedule, useSubtaskProgress, useTaskActions, useTaskIndex } from '@/data/tasks';
import {
  clipboardSummaryLabel, pasteLocationLabel, pasteTasksFromClipboard, useItemClipboard,
} from '@/features/clipboard/itemClipboard';
import { PasteBanner } from '@/features/clipboard/PasteBanner';
import {
  type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor, useScreenContext, useScreenFocused, useTaskShortcuts,
} from '@/features/keyboard';
import { FAB_CLEARANCE, useQuickAdd } from '@/features/quick-add/QuickAdd';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { withoutNestedSubtasks } from '@/features/tasks/dayEntries';
import { toggleTodayGroupFold, useTodayFoldedGroups } from '@/features/tasks/todayFold';
import { dayWord } from '@/features/tasks/todayList';
import { OverdueBar } from '@/features/tasks/OverdueBar';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { RepeatPreview } from '@/features/tasks/RepeatPreview';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { type TaskListModel, TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { useScreenDefaults } from '@/features/tasks/useScreenDefaults';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { weekDays, weekRangeLabel } from '@/features/tasks/weekNav';
import { TaskSelectionContext, useTaskSelection, useTaskSelectionContext } from '@/features/tasks/useTaskSelection';
import { useLogicalTodayKey } from '@/lib/clock';
import {
  deviceTimeZone, dueBucket, dueDate, formatDate, logicalDayStart, Temporal, weekdayName, weekStart,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { gridColumns } from '@/lib/layout';
import { useLayout } from '@/lib/layoutContext';
import { occurrenceDates } from '@/lib/occurrences';
import { usePersistentState } from '@/lib/persist';
import { nextOccurrence, type Task } from '@/lib/shared';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { yearCounts } from '@/lib/yearView';
import { CARD_GAP, CARD_INSET, radius, space, useTheme } from '@/theme';

type UpcomingView = 'week' | 'month' | 'year';
const VIEW_ORDER: readonly UpcomingView[] = ['week', 'month', 'year'];
const isUpcomingView = (value: string): value is UpcomingView => value === 'week' || value === 'month' || value === 'year';
const taskIdOf = (task: Task) => task.id;
const BEYOND_PREVIEW_DAYS = 30;
const EMPTY_WEEK_MAP = new Map<string, { real: Task[]; previews: Task[] }>();
const EMPTY_BEYOND_WEEK: { key: string; real: Task[]; previews: Task[] }[] = [];

export default function Upcoming() {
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
  const { selecting } = selection;
  const [refreshing, setRefreshing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [showPlanDay, setShowPlanDay] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setStoredView] = usePersistentState<UpcomingView>('dayframe-upcoming-view', 'week', isUpcomingView);
  const clearSelection = selection.clear;
  // A selection belongs to the list it was made in.
  const setView = useCallback((next: UpcomingView) => {
    clearSelection();
    setStoredView(next);
  }, [clearSelection, setStoredView]);
  const [monthDay, setMonthDay] = useState<string | null>(null);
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

  // The floating + adds to the day in view: the picked day of the week strip or of the calendar (today or future only).
  const focusDay = view === 'month' ? monthDay : view === 'week' ? picked : null;
  const canAddFocusDay = !!focusDay && focusDay >= todayKey;
  useScreenDefaults({
    dueToday: canAddFocusDay ? true : undefined,
    dueDate: canAddFocusDay ? focusDay : undefined,
  });
  const addOn = useCallback((date: Temporal.PlainDate) => {
    quickAdd.open({ dueToday: true, dueDate: date.toString() });
  }, [quickAdd]);

  // The calendar widget opens a day here; `at` differs on every tap, so the same day can be opened twice.
  const params = useLocalSearchParams<{ view?: string; date?: string; at?: string }>();
  const link = (params.view ?? '') + '|' + (params.date ?? '') + '|' + (params.at ?? '');
  const [appliedLink, setAppliedLink] = useState('||');
  if (link !== appliedLink) {
    setAppliedLink(link);
    if (params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
      setMonthDay(params.date);
      setCalendarMonth(null);
    }
  }
  const appliedViewLinkRef = useRef('||');
  useEffect(() => {
    if (link === appliedViewLinkRef.current) return;
    appliedViewLinkRef.current = link;
    if (params.view === 'month') setStoredView('month');
  }, [link, params.view, setStoredView]);

  const shownMonth = calendarMonth ?? (monthDay ? monthDay.slice(0, 7) : now.toPlainYearMonth().toString());
  const showMonth = useCallback((next: Temporal.PlainYearMonth) => {
    setCalendarMonth(next.toString());
    setMonthDay(null);
  }, []);
  // A month tapped in the year view opens in the calendar, with no day picked.
  const openMonth = useCallback((year: number, month: number) => {
    setCalendarMonth(Temporal.PlainYearMonth.from({ year, month }).toString());
    setMonthDay(null);
    setView('month');
  }, [setView]);

  const overdue = useMemo(
    () => withoutNestedSubtasks(
      tasks.filter((item) => dueBucket(item, prefs.dayStartHour, dayRefInstant) === 'overdue'),
    ).sort(bySchedule),
    [tasks, prefs.dayStartHour, dayRefInstant],
  );

  // Week strip respects `startOfWeek` (`monday` or `sunday`), navigable into past weeks and future ones (weekNav).
  const week = useMemo(() => weekDays(now, prefs.startOfWeek, weekOffset), [now, prefs.startOfWeek, weekOffset]);
  const weekStartDay = week[0];
  const weekLastDay = week[6];

  // Expand both real tasks AND future repeat previews across the visible week window.
  const weekMap = useMemo(() => {
    if (view !== 'week') return EMPTY_WEEK_MAP;
    const map = new Map<string, { real: Task[]; previews: Task[] }>();
    for (const task of tasks) {
      const due = dueDate(task)?.toString();
      for (const date of occurrenceDates(task, weekStartDay, weekLastDay, nextOccurrence)) {
        const key = date.toString();
        // A repeat's slots before today are not coming up any more; what is still open there is its real due day.
        if (key !== due && key < todayKey) continue;
        const entry = map.get(key) ?? { real: [], previews: [] };
        (key === due ? entry.real : entry.previews).push(task);
        map.set(key, entry);
      }
    }
    map.forEach((entry) => {
      entry.real = withoutNestedSubtasks(entry.real).sort(bySchedule);
      entry.previews.sort(bySchedule);
    });
    return map;
  }, [view, tasks, weekStartDay, weekLastDay, todayKey]);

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

  const selected = picked && week.some((date) => date.toString() === picked) ? picked : null;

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
        ...beyondWeek,
      ];
  }, [view, selected, weekMap, week, weekOffset, now, beyondWeek]);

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
    const map = new Map<string, { real: Task[]; previews: Task[] }>();
    if (view !== 'month') return map;
    const shown = Temporal.PlainYearMonth.from(shownMonth);
    const first = shown.toPlainDate({ day: 1 });
    const last = shown.toPlainDate({ day: shown.daysInMonth });
    for (const task of tasks) {
      const due = dueDate(task)?.toString();
      for (const date of occurrenceDates(task, first, last, nextOccurrence)) {
        const key = date.toString();
        // A repeat's slots before today are not coming up any more; what is still open there is its real due day.
        if (key !== due && key < todayKey) continue;
        const entry = map.get(key) ?? { real: [], previews: [] };
        (key === due ? entry.real : entry.previews).push(task);
        map.set(key, entry);
      }
    }
    // Sorted once here, not on every render of every day section.
    map.forEach((entry) => {
      entry.real = withoutNestedSubtasks(entry.real).sort(bySchedule);
      entry.previews.sort(bySchedule);
    });
    return map;
  }, [view, tasks, shownMonth, todayKey]);

  const monthListed = useMemo(() => {
    if (view !== 'month') return [];
    const keys = [...monthDays.keys()].filter((key) => !monthDay || key === monthDay).sort();
    if (monthDay && !monthDays.has(monthDay)) keys.push(monthDay);
    return keys;
  }, [view, monthDays, monthDay]);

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

  const activeVisibleTasks = view === 'week' ? weekVisibleTasks : view === 'month' ? monthVisibleTasks : [];
  const canSelect = selecting || (
    view !== 'year' && (activeVisibleTasks.length > 0 || (view === 'week' && weekOffset === 0 && !selected && overdue.length > 0))
  );

  const anySheetOpen = !!sheets.scheduling || !!sheets.menu || showPlanDay || menuOpen;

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
      if (matchesCombo(event, 'tab') || matchesCombo(event, 'shift+tab')) {
        if (!event.repeat) {
          const dir = matchesCombo(event, 'shift+tab') ? -1 : 1;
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
          showToast('새로고침했습니다.');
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

  const jumpToToday = useCallback(() => {
    haptic.tap();
    if (view === 'week') {
      if (weekOffset !== 0 || selected !== null) clearSelection();
      setPicked(null);
      setWeekOffset(0);
      listScroll.current?.scrollTo({ y: 0, animated: true });
    } else if (view === 'month') {
      const currentMonth = now.toPlainYearMonth().toString();
      if (shownMonth !== currentMonth || monthDay !== todayKey) clearSelection();
      setCalendarMonth(currentMonth);
      setMonthDay(todayKey);
      monthScroll.current?.scrollTo({ y: 0, animated: true });
    } else {
      setYearShown(now.year);
      yearScroll.current?.scrollTo({ y: 0, animated: true });
    }
  }, [view, weekOffset, selected, clearSelection, now, shownMonth, monthDay, todayKey]);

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
    <PasteBanner accept="tasks" locationLabel={pasteLoc} onPaste={handlePaste} />
  ) : null;

  return (
    <TaskSelectionContext.Provider value={selection}><Screen>
      <Header
        menu title="예정"
        right={(
          <View style={styles.headerActions}>
            {!selecting ? <IconButton name="plus" label="할 일 빠른 추가" onPress={() => quickAdd.open()} color={colors.accentText} /> : null}
            <IconButton name="search" label="검색" onPress={() => router.push('/search')} color={colors.textMuted} />
            <IconButton
              name="more-horizontal" label="더 보기"
              onPress={() => {
                haptic.tap();
                setMenuOpen(true);
              }}
              color={selecting ? colors.accentText : colors.textMuted} />
            <IconButton name="settings" label="설정" onPress={() => router.push('/settings')} color={colors.textMuted} />
          </View>
        )} />
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <Segmented<UpcomingView>
          value={view} onChange={setView}
          options={[
            { value: 'week', label: '주', icon: 'list' },
            { value: 'month', label: '월', icon: 'calendar' },
            { value: 'year', label: '연', icon: 'grid' },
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
          month={shownMonth} onMonthChange={showMonth} selected={monthDay}
          onSelect={setMonthDay} onAdd={addOn} refreshing={refreshing} onRefresh={refresh}
          keyboardActive={isFocused && view === 'month' && !anySheetOpen}
          onSchedule={sheets.setScheduling} onOpenMenu={sheets.setMenu} pasteBanner={pasteBanner} />
      ) : (
        <>
          <View style={styles.weekNav}>
            <IconButton
              name="chevron-left" label="이전 주" size={18} color={colors.textMuted}
              onPress={() => {
                haptic.tap();
                setPicked(null);
                setWeekOffset((w) => w - 1);
              }}
              style={{ width: 32, height: 32 }} />
            <Txt variant="smallStrong" tone="muted" tabular style={{ flex: 1, textAlign: 'center' }}>
              {weekRangeLabel(week, now)}
            </Txt>
            {weekOffset !== 0 || (selected !== null && selected !== todayKey) ? (
              <Pressable
                accessibilityRole="button" accessibilityLabel="이번 주로 돌아가기" hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setPicked(null);
                  setWeekOffset(0);
                }}
                style={({ pressed }) => [styles.todayPill, { borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="accent" style={{ fontWeight: '700' }}>오늘</Txt>
              </Pressable>
            ) : null}
            <IconButton
              name="chevron-right" label="다음 주" size={18} color={colors.textMuted}
              onPress={() => {
                haptic.tap();
                setPicked(null);
                setWeekOffset((w) => w + 1);
              }}
              style={{ width: 32, height: 32 }} />
          </View>

          <GestureDetector gesture={swipeWeek}>
            <View style={[styles.week, { borderBottomColor: colors.border }]}>
              {week.map((date) => {
                const key = date.toString();
                const active = key === selected;
                const isToday = date.equals(now);
                const isPast = Temporal.PlainDate.compare(date, now) < 0;
                const entry = weekMap.get(key);
                const real = entry?.real.length ?? 0;
                const preview = entry?.previews.length ?? 0;
                const count = real + preview;
                const isOverdueDay = isPast && real > 0;
                // Match MonthCalendar's dot language: danger red for overdue past days, solid muted for real tasks,
                // hollow ring for future repeat-only previews.
                const dotKinds: ('overdue' | 'real' | 'preview')[] = isOverdueDay
                  ? (real >= 3 ? ['overdue', 'overdue'] : ['overdue'])
                  : real > 0
                    ? (real >= 3 ? ['real', 'real'] : preview > 0 ? ['real', 'preview'] : ['real'])
                    : preview > 0
                      ? (preview >= 3 ? ['preview', 'preview'] : ['preview'])
                      : [];
                return (
                  <Pressable
                    key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
                    accessibilityLabel={`${date.month}월 ${date.day}일 ${weekdayName(date)}요일, 할 일 ${count}개`}
                    onPress={() => {
                      haptic.tap();
                      setPicked(active ? null : key);
                    }}
                    style={styles.day}>
                    <Txt variant="caption" tone={isPast ? 'faint' : 'muted'}>{weekdayName(date)}</Txt>
                    <View
                      style={[
                        styles.dayNumber,
                        active && { backgroundColor: colors.accent },
                        isToday && !active && { borderWidth: 1.5, borderColor: colors.text },
                      ]}>
                      <Txt
                        variant="bodyStrong" tabular
                        style={{ color: active ? colors.onAccent : isPast ? colors.textFaint : colors.text }}>
                        {date.day}
                      </Txt>
                    </View>
                    <View style={styles.dotRow}>
                      {dotKinds.length > 0 ? dotKinds.map((kind, i) => (
                        <View
                          key={i}
                          style={
                            kind === 'preview'
                              ? [styles.dotHollow, { borderColor: colors.textFaint }]
                              : [styles.dot, { backgroundColor: kind === 'overdue' ? colors.danger : colors.textMuted }]
                          } />
                      )) : <View style={[styles.dot, { backgroundColor: 'transparent' }]} />}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </GestureDetector>

          {selected ? (
            <View style={styles.filterBar}>
              <View style={{ flex: 1 }} />
              <Pressable
                accessibilityRole="button" accessibilityLabel="주간 전체 보기" hitSlop={10}
                onPress={() => {
                  haptic.tap();
                  setPicked(null);
                }}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                <Txt variant="smallStrong" tone="accent">전체 보기</Txt>
              </Pressable>
            </View>
          ) : null}

          {pasteBanner}

          {isLoading ? <Loading /> : (
            <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
              <ScrollView
                ref={listScroll}
                onScrollBeginDrag={closeActiveSwipe}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingBottom: selecting ? 180 : FAB_CLEARANCE, flexGrow: 1 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}>
                <View style={styles.cards}>
                {weekOffset === 0 && !selected && overdue.length > 0 ? (
                  <SectionCard header={(
                    <OverdueBar
                      count={overdue.length} open={selecting || overdueOpen}
                      onToggle={selecting ? undefined : () => toggleTodayGroupFold('overdue-rows', todayKey)}
                      onSpread={() => setShowPlanDay(true)} spreadLabel="기한 지난 할 일 일정 분산"
                      onMoveToday={() => {
                        haptic.success();
                        const undo = flow.moveOverdueToday(overdue);
                        showToast(`기한 지난 할 일 ${overdue.length}개를 오늘로 옮겼습니다.`, { actionLabel: '실행 취소', onAction: undo });
                      }}
                      moveTodayLabel="기한 지난 할 일 모두 오늘로 옮기기" />
                  )}>
                    {selecting || overdueOpen ? <TaskRows model={model} tasks={overdue} focusedTaskId={weekCursor.focusedId} /> : null}
                  </SectionCard>
                ) : null}

                {plannerDays.map((day) => {
                  const date = Temporal.PlainDate.from(day.key);
                  const title = dayTitle(date, now);
                  const total = day.real.length + day.previews.length;
                  const canAdd = Temporal.PlainDate.compare(date, now) >= 0;
                  const isPastDay = Temporal.PlainDate.compare(date, now) < 0;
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
                        <View style={styles.dayCardHeader}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${title}, 일정 ${total}개${selected === day.key ? ', 전체 보기' : ', 이 날만 보기'}`}
                            onPress={() => focusDayInWeek(date)}
                            style={({ pressed }) => [styles.dayCardTitleBtn, pressed && { opacity: 0.6 }]}>
                            <Txt
                              variant="eyebrow"
                              tone={isPastDay ? 'danger' : date.equals(now) ? 'default' : 'muted'}
                              numberOfLines={1}
                              style={{ flexShrink: 1 }}>
                              {title}
                            </Txt>
                            <Txt variant="meta" tone="faint" tabular>{total}</Txt>
                          </Pressable>
                          {canAdd ? <AddButton date={date} onPress={() => addOn(date)} /> : null}
                        </View>
                      )}>
                      {day.real.length ? <TaskRows model={model} tasks={day.real} hideDate focusedTaskId={weekCursor.focusedId} /> : null}
                      {day.real.length > 0 && day.previews.length > 0 ? <Divider inset={space.lg} /> : null}
                      {day.previews.map((task, index) => (
                        <RepeatPreview key={task.id + '-' + day.key} task={task} timeFormat={prefs.timeFormat} isLast={index === day.previews.length - 1} />
                      ))}
                    </SectionCard>
                  );
                })}
                </View>
              </ScrollView>
            </KeyboardAvoidingView>
          )}
          <SelectionBatchBar selection={selection} inView={weekVisibleTasks} />
        </>
      )}

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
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
              if (selecting) clearSelection();
              else selection.enter();
            }} />
        ) : null}
        {overdue.length > 0 ? (
          <Row
            icon="compass" label="일정 정리"
            onPress={() => {
              haptic.tap();
              setMenuOpen(false);
              setShowPlanDay(true);
            }} />
        ) : null}
        <Row
          icon="calendar" label="오늘로 이동"
          onPress={() => {
            setMenuOpen(false);
            jumpToToday();
          }} />
      </Sheet>

      <TaskListSheets sheets={sheets} />
      <PlanDaySheet
        visible={showPlanDay} onClose={() => setShowPlanDay(false)}
        overdue={overdue} allOpen={tasks} openRoots={roots} subtaskProgress={subtaskProgress} />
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

/** Smaller than a full-screen empty state: it sits under the month calendar. */
const MONTH_EMPTY_ART = 120;

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  emptyMonth: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  weekNav: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingBottom: 2 },
  todayPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  week: { flexDirection: 'row', paddingHorizontal: space.sm, paddingBottom: space.sm },
  filterBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: CARD_INSET + space.lg, paddingBottom: space.xs },
  cards: { gap: CARD_GAP, paddingTop: 2 },
  calendarCard: { paddingHorizontal: space.xs, paddingVertical: space.xs },
  dayCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, minHeight: 38 },
  dayCardTitleBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 38, minWidth: 0 },
  addBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginRight: -space.sm },
  monthBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: CARD_INSET + space.lg, paddingVertical: space.sm },
  // A day with nothing on it: one quiet line on the canvas between the cards, no card of its own.
  freeDay: { flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingLeft: CARD_INSET + space.lg, paddingRight: CARD_INSET + space.sm },
  day: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 4 },
  dayNumber: { width: 34, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  dotRow: { flexDirection: 'row', gap: 2.5, height: 5, alignItems: 'center' },
  dot: { width: 4, height: 4, borderRadius: 2 },
  dotHollow: { width: 5, height: 5, borderRadius: 2.5, borderWidth: 1.2, backgroundColor: 'transparent' },
});

/**
 * A month at a glance. Density dots mark workload per day (real tasks solid, repeat previews hollow, overdue past
 * days in danger red); swipe left/right to change months.
 */
function MonthView({
  scrollRef, model, days, listed, visibleTasks: monthVisibleTasks, today: now, timeFormat, month: monthKey, onMonthChange, selected, onSelect, onAdd,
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
  selected: string | null; onSelect: (day: string | null) => void; onAdd: (date: Temporal.PlainDate) => void;
  refreshing: boolean; onRefresh: () => void;
  keyboardActive: boolean;
  onSchedule: (task: Task) => void;
  onOpenMenu: (task: Task) => void;
  pasteBanner?: ReactNode;
}) {
  const { colors } = useTheme();
  const selection = useTaskSelectionContext();
  const picked = useMemo(() => (selected ? Temporal.PlainDate.from(selected) : null), [selected]);
  const month = useMemo(() => Temporal.PlainYearMonth.from(monthKey), [monthKey]);
  const isCurrentMonth = month.equals(now.toPlainYearMonth());
  const monthLabel = month.year !== now.year ? `${month.year}년 ${month.month}월` : `${month.month}월`;

  const dayDots = useMemo(() => {
    const map = new Map<string, DayDotMeta>();
    days.forEach((entry, key) => {
      const real = entry.real.length;
      const preview = entry.previews.length;
      if (real === 0 && preview === 0) return;
      const isPast = Temporal.PlainDate.compare(Temporal.PlainDate.from(key), now) < 0;
      map.set(key, {
        real,
        preview,
        overdue: isPast && real > 0,
      });
    });
    return map;
  }, [days, now]);

  const stepMonthDay = useCallback((delta: -1 | 1) => {
    const base = picked ?? now;
    const next = base.add({ days: delta });
    const nextMonth = next.toPlainYearMonth();
    if (nextMonth.toString() !== monthKey) {
      onMonthChange(nextMonth);
    }
    onSelect(next.toString());
    haptic.tap();
  }, [monthKey, now, onMonthChange, onSelect, picked]);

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

  const title = (date: Temporal.PlainDate) => dayTitle(date, now);

  return (
    <>
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        onScrollBeginDrag={closeActiveSwipe}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: selection?.selecting ? 180 : FAB_CLEARANCE, flexGrow: 1 }}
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
        <View style={[styles.monthBar, !picked && { paddingTop: 0 }]}>
          <View style={{ flex: 1 }} />
          {picked ? (
            <Pressable
              accessibilityRole="button" accessibilityLabel={`${monthLabel} 전체 보기`} hitSlop={10}
              onPress={() => {
                haptic.tap();
                onSelect(null);
              }}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
              <Txt variant="smallStrong" tone="accent">전체 보기</Txt>
            </Pressable>
          ) : null}
        </View>
        {pasteBanner}
        {listed.length === 0 ? (
          <View style={styles.emptyMonth}>
            <EmptyUpcoming size={MONTH_EMPTY_ART} />
            <Txt variant="small" tone="muted">
              {isCurrentMonth ? '이번 달에는 예정된 일정이 없습니다.' : `${monthLabel}에는 예정된 일정이 없습니다.`}
            </Txt>
          </View>
        ) : (
          <View style={styles.cards}>
            {listed.map((key) => {
              const date = Temporal.PlainDate.from(key);
              const entry = days.get(key) ?? { real: [], previews: [] };
              const canAdd = Temporal.PlainDate.compare(date, now) >= 0;
              return (
                <SectionCard
                  key={key} title={title(date)} count={entry.real.length + entry.previews.length}
                  titleTone={Temporal.PlainDate.compare(date, now) < 0 ? 'danger' : undefined}
                  action={canAdd ? <AddButton date={date} onPress={() => onAdd(date)} /> : undefined}>
                  {entry.real.length ? <TaskRows model={model} tasks={entry.real} hideDate focusedTaskId={cursor.focusedId} /> : null}
                  {entry.real.length > 0 && entry.previews.length > 0 ? <Divider inset={space.lg} /> : null}
                  {entry.previews.map((task, index) => (
                    <RepeatPreview key={task.id + '-' + key} task={task} timeFormat={timeFormat} isLast={index === entry.previews.length - 1} />
                  ))}
                  {entry.real.length + entry.previews.length === 0 ? (
                    <Txt variant="small" tone="muted" style={{ paddingHorizontal: space.lg, paddingVertical: space.sm }}>이 날은 예정된 할 일이 없습니다.</Txt>
                  ) : null}
                </SectionCard>
              );
            })}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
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
