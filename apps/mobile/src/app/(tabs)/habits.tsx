import { HabitSteps } from '@/features/habitSteps/HabitSteps';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Fragment, lazy, memo, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, type ScrollViewInstance, StyleSheet, useWindowDimensions, View } from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';

import { SortableList, SortScrollContext, useSortScroll } from '@/components/SortableList';
import {
  Button, Card, Chip, Divider, EmptyState, Header, Icon, IconButton, Loading, Row, Screen, SectionCard, Segmented, SelectBox,
  Sheet, Txt, useRowBackground,
} from '@/components/ui';
import { requireHabitDay, useHabitActions, useHabitDetails, useHabits } from '@/data/habits';
import { HabitHistoryRetry } from '@/features/habits/HabitHistoryRetry';
import {
  clipboardSummaryLabel, pasteHabitsFromClipboard, pasteLocationLabel, useItemClipboard,
} from '@/features/clipboard/itemClipboard';
import { PasteBanner } from '@/features/clipboard/PasteBanner';
import { applyDayKindWithUndo, DayKindChip, DayKindPickerSheet, useDayKindToggle } from '@/features/dayType/DayKindChip';
import { DayKindCalendarSheet, DayKindManageSheet } from '@/features/dayType/DayKindSettings';
import { dayKindIcon, dayKindLabel, habitApplies, habitDaysIcon, habitDaysList, habitDaysShortLabel, isDayKind } from '@/features/dayType/model';
import { dayTypes, kindOfDate, useDayKinds } from '@/features/dayType/store';
import { RunningRoutineBar } from '@/features/routineRun/RoutineBar';
import { useDayTypeFreezes } from '@/features/dayType/useDayTypeFreezes';
import { routineSteps, shownLinks, WAKE } from '@/features/habits/chain';
import { checkInMessage, nextCheckIn } from '@/features/habits/checkIn';
import { sharedNameIds, startDateLabel } from '@/features/habits/display';
import { dayMet, logsByDate } from '@/features/habits/goal';
import { HabitBatchBar } from '@/features/habits/HabitBatchBar';
import { HabitAdjustSheet, HabitCard, showHabitUndoToast } from '@/features/habits/HabitCard';
import {
  buildSortableHabitRows, type HabitDragRow, isDraggableHabitRow, resolveHabitDrop,
} from '@/features/habits/habitDrag';
import {
  HABIT_TIME_GROUPS, type HabitTimeOfDay, relinkUnarchivedHabit, setHabitMeta, useHabitMetaMap,
} from '@/features/habits/habitMeta';
import { habitOrder } from '@/features/habits/habitOrder';
import { habitGroups, habitTimeGroup, placeHabits } from '@/features/habits/layout';
import { habitRemaining } from '@/features/habits/remaining';
import { RoutineRunner, type RoutineRunnerItem } from '@/features/habits/RoutineRunner';
import { habitDayStatus, type HabitKindFilter, habitsTabView, scheduledOn, weekdaysLabel } from '@/features/habits/schedule';
import { weekHabitSummary } from '@/features/habits/weekSummary';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { KEY_PRIORITY, matchesCombo, useAddShortcut, useKeyHandler, useListCursor, useScreenContext, useScreenFocused, viewStep } from '@/features/keyboard';
import * as planningCopy from '@/features/planning/copy';
import { usePlanningExtras } from '@/features/planning/usePlanningRoles';
import { useFocusPrefs } from '@/features/focus/prefs';
import { FAB_CLEARANCE } from '@/features/quick-add/QuickAdd';
import type { PomodoroSubject } from '@/features/routineRun/durations';
import type { LongBreakRule } from '@/features/routineRun/plan';
import {
  formatGroupItemBreakdown, formatGroupProgressSummary, getGroupProgress,
  useTodayPomodoroProgress,
} from '@/features/routineRun/pomodoroProgress';
import {
  type PomodoroRotationGroup, pomodoroRotations, rotationSummaryLabel,
} from '@/features/routineRun/rotations';
import { resetGroupToday } from '@/features/routineRun/resetGroup';
import { RotationSheet } from '@/features/routineRun/RotationSheet';
import { routineRunsAvailable, startRotationRun } from '@/features/routineRun/run';
import { HABITS_LABEL, SKIN_LABEL } from '@/features/skin/copy';
import type { SkinEdit } from '@/features/skin/SkinView';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { toggleSelectAll, toggleSelected } from '@/features/tasks/batchUndo';
import { habitPriority } from '@/features/habits/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { priorityLabel, priorityShortcut, taskA11yLabel } from '@/features/tasks/priority';
import { syncHabitsInTodayOrder } from '@/features/tasks/todayOrder';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { onBack } from '@/lib/back';
import { useHabitDates, useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, logicalToday, Temporal, weekdayName, weekStart } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { say } from '@/lib/say';
import type { Habit, HabitLog } from '@/lib/shared';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { useUnsaved } from '@/lib/useUnsaved';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

const NO_LOGS: HabitLog[] = [];
const habitId = (habit: Habit) => habit.id;
const dragRowKey = (row: HabitDragRow<Habit>) => row.key;
const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

const ROUTINE_TITLES: Record<HabitTimeOfDay, string> = {
  morning: '아침 루틴',
  afternoon: '오후 루틴',
  evening: '저녁 루틴',
  anytime: '오늘의 루틴',
};

const HabitGroupHeaderRow = memo(function HabitGroupHeaderRow({
  group,
  count,
  isFirst,
  showPaste,
  canRunRoutine,
  onPaste,
  onRunRoutine,
}: {
  group: HabitTimeOfDay;
  count: number;
  isFirst: boolean;
  showPaste: boolean;
  canRunRoutine: boolean;
  onPaste: (group: HabitTimeOfDay) => void;
  onRunRoutine: (group: HabitTimeOfDay) => void;
}) {
  const { colors } = useTheme();
  const rowBg = useRowBackground();
  const info = HABIT_TIME_GROUPS.find((item) => item.key === group)!;

  return (
    <View
      style={[
        styles.groupHeader,
        {
          backgroundColor: rowBg,
          borderTopColor: colors.border,
          borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
          paddingTop: isFirst ? space.xs : space.sm,
          paddingBottom: count === 0 ? space.sm : space.xs,
        },
      ]}>
      <Icon name={info.icon} size={14} color={count > 0 ? colors.textMuted : colors.textFaint} />
      <Txt variant="eyebrow" tone={count > 0 ? 'muted' : 'faint'} accessibilityRole="header">{info.label}</Txt>
      {count > 0 ? (
        <View style={[styles.groupCountBadge, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="caption" tone="muted" tabular>{count}</Txt>
        </View>
      ) : (
        <Txt variant="meta" tone="faint">비어 있음</Txt>
      )}
      <View style={{ flex: 1 }} />
      {showPaste || canRunRoutine ? (
        <View style={styles.groupHeaderActions}>
          {showPaste ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${info.label}에 붙여넣기`}
              hitSlop={6}
              onPress={() => onPaste(group)}
              style={({ pressed }) => [
                styles.groupPasteBtn,
                {
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
                },
              ]}>
              <Icon name="clipboard" size={12} color={colors.accentText} />
              <Txt variant="metaStrong" tone="accent">붙여넣기</Txt>
            </Pressable>
          ) : null}
          {canRunRoutine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${info.label} 루틴 실행`}
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                onRunRoutine(group);
              }}
              style={({ pressed }) => [styles.runGroupBtn, pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Icon name="play" size={12} color={colors.accentText} />
              <Txt variant="smallStrong" tone="accent">루틴</Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const SkinView = lazy(() => import('@/features/skin/SkinView'));
const sections = [
  { value: 'habits', label: HABITS_LABEL },
  { value: 'skin', label: SKIN_LABEL },
] as const;

export default function Habits() {
  const focused = useScreenFocused();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const [skin, select] = useState(section === 'skin');
  // A deep link is a one-shot request. Consume it so a frozen tab cannot
  // replay it on the next normal visit. Keep independent routine parameters.
  const requested = section === 'skin' || section === 'habits' ? section : undefined;
  if (requested && skin !== (requested === 'skin')) select(requested === 'skin');
  useEffect(() => {
    if (focused && requested) router.setParams({ section: undefined });
  }, [focused, requested]);
  useFocusEffect(useCallback(() => () => select(false), []));
  // Drafts are session-only, scoped to the owner, and survive unmounting the reader.
  const [edit, onEdit] = useState<SkinEdit>();
  useUnsaved(!!edit);
  const showHabits = useCallback(() => select(false), []);
  useScreenContext(skin ? 'skin' : 'habits', focused);
  useAssistantSource(focused && skin, { screen: 'skin' });
  useKeyHandler(event => {
    if (event.editing || event.modal || (skin && edit)) return false;
    if (!viewStep(event)) return false;
    if (!event.repeat) select(!skin);
    return true;
  }, { priority: KEY_PRIORITY.screen, enabled: focused });

  const switcher = useMemo(() => (
    <View style={{ paddingHorizontal: CARD_INSET }}>
      <Segmented options={sections} value={skin ? 'skin' : 'habits'} onChange={value => select(value === 'skin')} />
    </View>
  ), [skin]);

  return <View style={{ flex: 1 }}>
    {/* Preserve layout, scroll offset, selection and the latched runner while covered. */}
    <View style={skin ? styles.covered : styles.visible} pointerEvents={skin ? 'none' : 'auto'}
      accessibilityElementsHidden={skin} importantForAccessibility={skin ? 'no-hide-descendants' : 'auto'} aria-hidden={skin}>
      <HabitList focused={focused} onReturn={skin ? showHabits : undefined} switcher={switcher} />
    </View>
    {skin && <Suspense fallback={<Screen><Header title={SKIN_LABEL} />{switcher}<Loading /></Screen>}>
      <SkinView switcher={switcher} edit={edit} onEdit={onEdit} />
    </Suspense>}
  </View>;
}

const HabitList = memo(function HabitList({ focused, onReturn, switcher }: {
  focused: boolean; onReturn?: () => void; switcher: ReactNode;
}) {
  const covered = !!onReturn;
  const isFocused = focused && !covered;
  const { width, fontScale } = useWindowDimensions();
  const compact = width / Math.max(1, fontScale) < 380;
  const showGear = width / Math.max(1, fontScale) >= 350;
  const { colors } = useTheme();
  const prefs = usePersonalPrefs();
  const { data, isLoading, refetch } = useHabits();
  const habitActions = useHabitActions();
  const habitMeta = useHabitMetaMap();
  const { bindings: planningBindings } = usePlanningExtras();
  const planningRoleOf = useMemo(() => {
    const morning = planningBindings?.morningHabitId, evening = planningBindings?.eveningHabitId;
    return (id: string) => id === morning ? planningCopy.planningBadgeMorning
      : id === evening ? planningCopy.planningBadgeEvening : undefined;
  }, [planningBindings?.morningHabitId, planningBindings?.eveningHabitId]);
  const clipboard = useItemClipboard();
  const savedRotations = pomodoroRotations.useValue();
  const [refreshing, setRefreshing] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [kbdMenuHabit, setKbdMenuHabit] = useState<Habit | null>(null);
  const [dayKindsOpen, setDayKindsOpen] = useState(false);
  const { after, chainRun, remaining: remainingParam, at } = useLocalSearchParams<{
    after?: string; chainRun?: string; remaining?: string; at?: string;
  }>();
  const [closedRun, closeRun] = useState<string>();
  const anchor = after && chainRun && chainRun !== closedRun ? after : undefined;
  const [runnerGroup, setRunnerGroup] = useState<HabitTimeOfDay | null>(null);
  const [remainingDay, setRemainingDay] = useState<string | null>(null);
  const [remainingRun, setRemainingRun] = useState<RoutineRunnerItem[] | null>(null);
  const [latchedRunKey, setLatchedRunKey] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rotationSheetOpen, setRotationSheetOpen] = useState(false);
  const [editingRotation, setEditingRotation] = useState<PomodoroRotationGroup | null>(null);
  const [rotationSeedSubjects, setRotationSeedSubjects] = useState<PomodoroSubject[] | undefined>(undefined);
  const [activeRotationRun, setActiveRotationRun] = useState<PomodoroRotationGroup | null>(null);
  const [selectedHabitIds, setSelectedHabitIds] = useState<Set<string> | null>(null);
  const selecting = selectedHabitIds !== null;
  const scrollRef = useRef<ScrollViewInstance>(null);
  useTabScrollTop('habits', scrollRef, onReturn);
  const {
    context: sortScroll, scrollEnabled, onScroll, onScrollBeginDrag, onLayout, onContentSizeChange,
  } = useSortScroll(scrollRef, {
    edgeInsets: { bottom: selecting ? 0 : FAB_CLEARANCE },
  });
  // 출근 / 쉬는 날 (set on 할 일, here, or in 설정): habits of the other kind of day are listed apart and stay out of
  // routines. 요일 지정 likewise: a habit set to other weekdays is listed apart today (schedule.ts).
  const localTimeZone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(prefs.dayStartHour, localTimeZone);
  const [dayKind, toggleDayKind, dayKindPickerOpen, closeDayKindPicker] = useDayKindToggle(todayKey, '오늘');
  const [dayKindManageOpen, setDayKindManageOpen] = useState(false);
  const dayTypeState = dayTypes.useValue();
  const dayKinds = useDayKinds();
  const activeDayKindIds = useMemo(() => dayKinds.map((opt) => opt.id), [dayKinds]);
  // What to list: 전체, or the habits of one kind of day. Only a view: no day's kind changes.
  const [rawKindFilter, setKindFilter] = useState<HabitKindFilter>('all');
  // The timestamp distinguishes a new request from returning to the same tab after clearing its filter.
  const remainingLink = remainingParam === '1' ? (at ?? 'remaining') : null;
  const [appliedRemainingLink, setAppliedRemainingLink] = useState<string | null>(null);
  if (isFocused && remainingLink !== appliedRemainingLink) {
    setAppliedRemainingLink(remainingLink);
    if (remainingLink) {
      setKindFilter('all');
      setSelectedHabitIds(null);
      setSelectedDayKey(null);
      setRemainingDay(todayKey);
    }
  }
  useEffect(() => {
    if (appliedRemainingLink) scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [appliedRemainingLink]);
  const kindFilter: HabitKindFilter = rawKindFilter === 'all' || isDayKind(rawKindFilter, dayTypeState.custom, dayTypeState.hiddenBuiltins)
    ? rawKindFilter
    : 'all';
  const previewFilterKind = kindFilter !== 'all' && !!dayKind && kindFilter !== dayKind ? kindFilter : null;
  const todayKindLabel = dayKind ? dayKindLabel(dayKind, dayTypeState.custom, dayTypeState.hiddenBuiltins) : '';
  const filterKindLabel = previewFilterKind ? dayKindLabel(previewFilterKind, dayTypeState.custom, dayTypeState.hiddenBuiltins) : '';
  const archived = useMemo(() => (data ?? []).filter((habit) => !!habit.archived_at), [data]);
  const habitNameById = useMemo(() => new Map((data ?? []).map((habit) => [habit.id, habit.name])), [data]);
  // Every live habit in the order it is listed: by time group, each followed by the habits set to start after it
  // (layout.ts, the same order as 할 일, the routine runs and the widget).
  const placed = useMemo(
    () => placeHabits((data ?? []).filter((habit) => !habit.archived_at), (id) => habitMeta[id], archived.map((habit) => habit.id)),
    [data, archived, habitMeta],
  );
  const liveHabits = useMemo(() => placed.map((entry) => entry.habit), [placed]);
  // Two habits with one name are two habits: each row of them also says when it began.
  const sharedNames = useMemo(() => sharedNameIds(liveHabits), [liveHabits]);
  const { main: habits, apart: resting } = useMemo(
    () => habitsTabView(liveHabits, (habit) => habitMeta[habit.id], todayKey, dayKind, kindFilter, activeDayKindIds),
    [liveHabits, habitMeta, dayKind, todayKey, kindFilter, activeDayKindIds],
  );
  // Unfiltered today's habits so incoming 기상 루틴 / chain runs never break when `kindFilter` differs from `dayKind`.
  const todayAllHabits = useMemo(
    () => habitsTabView(liveHabits, (habit) => habitMeta[habit.id], todayKey, dayKind, 'all', activeDayKindIds).main,
    [liveHabits, habitMeta, dayKind, todayKey, activeDayKindIds],
  );
  // Off today only for its weekdays (not for day kind): the section is then 오늘 아닌 습관.
  const offByWeekday = (habit: Habit) => habitApplies(habitMeta[habit.id]?.days, dayKind, activeDayKindIds);
  const restingTitle = kindFilter !== 'all' || dayTypeState.custom.length > 0 || (dayTypeState.hiddenBuiltins?.length ?? 0) > 0 || resting.some(offByWeekday) ? '오늘 아닌 습관'
    : dayKind === 'work' ? '쉬는 날 습관' : '출근하는 날 습관';
  // Today's habits and those listed apart in the active filter: the week strip counts each on the days it is for.
  const kept = useMemo(() => [...habits, ...resting], [habits, resting]);
  // Fetch logs/stats for all live habits once so filter switches don't churn queries and auto-freezes stay in sync.
  const details = useHabitDetails(liveHabits);
  useDayTypeFreezes(liveHabits, details, todayKey);
  const kindOf = useMemo(() => kindOfDate(dayTypeState), [dayTypeState]);

  const zoneDates = useHabitDates(habits, prefs.dayStartHour);
  const habitDateFor = useCallback((habit: Habit) => (
    zoneDates.get(habit.timezone) ?? logicalToday(habit.timezone, prefs.dayStartHour).toString()
  ), [zoneDates, prefs.dayStartHour]);

  const remainingOnly = remainingDay === todayKey && kept.length > 0 && !previewFilterKind && !selecting;
  const missingHistory = kept.some(habit => details.get(habit.id)?.logsMissing);
  const logsPending = habits.some(habit => details.get(habit.id)?.logsPending);
  const remaining = useMemo(() => habits.filter(habit => {
    const date = habitDateFor(habit);
    return habitRemaining(habit, habitMeta[habit.id], details.get(habit.id)?.logs ?? NO_LOGS,
      date, kindOf(date), activeDayKindIds, prefs.startOfWeek);
  }), [habits, habitMeta, details, habitDateFor, kindOf, activeDayKindIds, prefs.startOfWeek]);

  const runRemaining = () => {
    if (!remaining.length || logsPending) return;
    const links = shownLinks(remaining.map(habit => habit.id), habitMeta);
    // Keep this run's membership stable as each check-in removes a row from the list underneath.
    setRemainingRun(remaining.map(habit => ({
      habit, date: habitDateFor(habit), meta: habitMeta[habit.id], parent: links[habit.id]?.after,
      logs: details.get(habit.id)?.logs ?? NO_LOGS,
    })));
  };

  // Done, skipped or rested today: nothing left to run (schedule.ts).
  const isSettledToday = (habit: Habit) => {
    const date = habitDateFor(habit);
    const logs = details.get(habit.id)?.logs ?? NO_LOGS;
    return habitDayStatus(habit, habitMeta[habit.id], logs.find((log) => log.log_date === date), date, dayKind, activeDayKindIds) !== 'open';
  };

  // Weekly completion summary across all kept habits respecting user startOfWeek and dayStartHour.
  const nowDay = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);
  const { bars: weeklySummary, pct: weeklyPct } = useMemo(
    () => weekHabitSummary(
      kept, (habit) => details.get(habit.id)?.logs ?? NO_LOGS, weekStart(nowDay, prefs.startOfWeek), nowDay,
      (habit, date) => scheduledOn(habit, habitMeta[habit.id], date, kindOf(date), activeDayKindIds),
      prefs.startOfWeek,
    ),
    [kept, details, nowDay, prefs.startOfWeek, habitMeta, kindOf, activeDayKindIds],
  );

  const selectedBar = useMemo(
    () => (selectedDayKey ? weeklySummary.find((bar) => bar.key === selectedDayKey && !bar.future) ?? null : null),
    [selectedDayKey, weeklySummary],
  );

  const shownSet = useMemo(() => new Set(habits.map((habit) => habit.id)), [habits]);
  // A habit set to start after another is in that habit's group, right after it; never a row of its own elsewhere.
  const { groups: timeGroups, timed: hasTimeGroups } = useMemo(
    () => habitGroups(placed, (habit) => shownSet.has(habit.id)),
    [placed, shownSet],
  );
  const groupedHabits = useMemo(() => {
    if (!hasTimeGroups) {
      return [{
        key: 'anytime' as HabitTimeOfDay,
        label: '',
        icon: 'clock' as const,
        items: habits,
        entries: placed.filter((entry) => shownSet.has(entry.habit.id)),
      }];
    }
    return timeGroups.map((group) => ({
      ...HABIT_TIME_GROUPS.find((item) => item.key === group.key)!,
      items: group.items,
      entries: group.entries,
    }));
  }, [habits, placed, shownSet, timeGroups, hasTimeGroups]);

  // Unified cross-group rows for direct long-press drag-reorder on the 습관 tab (respects active day-kind filter).
  const { rows: dragRows } = useMemo(
    () => buildSortableHabitRows(placed, (habit) => shownSet.has(habit.id), { showAllGroups: hasTimeGroups }),
    [placed, shownSet, hasTimeGroups],
  );
  const prevVisibleHabitIds = useMemo(
    () => dragRows.filter(isDraggableHabitRow).map((row) => row.entry.habit.id),
    [dragRows],
  );
  const dragGroupMeta = useMemo(() => {
    const counts: Record<HabitTimeOfDay, number> = { morning: 0, afternoon: 0, evening: 0, anytime: 0 };
    const ids: Record<HabitTimeOfDay, Set<string>> = {
      morning: new Set(),
      afternoon: new Set(),
      evening: new Set(),
      anytime: new Set(),
    };
    for (const row of dragRows) {
      if (row.kind !== 'habit') continue;
      counts[row.entry.group] += 1;
      ids[row.entry.group].add(row.entry.habit.id);
    }
    return { counts, ids };
  }, [dragRows]);

  const groupHasOpenHabits = (group: HabitTimeOfDay) =>
    dragRows.some((row) => row.kind === 'habit' && row.entry.group === group && !isSettledToday(row.entry.habit));

  const handleHabitDragReorder = (nextRows: HabitDragRow<Habit>[], moved: HabitDragRow<Habit>) => {
    const prevHabitOrder = habitOrder.get();
    const prevTodayOrder = todayOrder.get();
    const allLiveIds = placed.map((entry) => entry.habit.id);
    const plan = resolveHabitDrop(nextRows, moved, habitMeta, prevVisibleHabitIds, prevHabitOrder, allLiveIds);
    if (!plan) return;

    haptic.light();
    if (plan.nextMetaPatch) {
      setHabitMeta(plan.habitId, plan.nextMetaPatch);
    }
    const included = new Set(plan.nextOrder);
    const trailing = (data ?? []).filter((habit) => !included.has(habit.id)).map((habit) => habit.id);
    habitOrder.set([...plan.nextOrder, ...trailing]);
    todayOrder.set((order) => {
      const next = syncHabitsInTodayOrder(order, plan.nextOrder);
      return sameList(order, next) ? order : next;
    });

    if (plan.groupChanged || plan.brokeChain) {
      const habitName = habitNameById.get(plan.habitId) ?? '';
      const targetGroupLabel = HABIT_TIME_GROUPS.find((item) => item.key === plan.targetGroup)?.label ?? '';
      const undo = () => {
        haptic.light();
        setHabitMeta(plan.habitId, {
          timeOfDay: plan.previousTimeOfDay,
          after: plan.previousAfter,
        });
        habitOrder.set(prevHabitOrder);
        todayOrder.set(prevTodayOrder);
      };
      if (plan.groupChanged) {
        showToast(
          `‘${habitName}’ 시간대를 ${targetGroupLabel}${josa(targetGroupLabel, '으로/로')} 옮겼습니다.`,
          { actionLabel: '실행 취소', onAction: undo },
        );
      } else if (plan.brokeChain) {
        const parentName = plan.previousAfter
          ? (plan.previousAfter === WAKE ? '기상 후' : (habitNameById.get(plan.previousAfter) ?? '이전 루틴'))
          : '이전 루틴';
        showToast(
          `‘${parentName}’ 연결을 해제하고 순서를 바꿨습니다.`,
          { actionLabel: '실행 취소', onAction: undo },
        );
      }
    }
  };

  const activeFilterLabel = kindFilter === 'all' ? undefined : dayKindLabel(kindFilter, dayTypeState.custom, dayTypeState.hiddenBuiltins);
  const pasteLoc = pasteLocationLabel({ dayKindFilter: kindFilter, dayKindLabel: activeFilterLabel });
  const pasteHabits = useCallback((targetTimeOfDay?: HabitTimeOfDay) => {
    pasteHabitsFromClipboard(
      { timeOfDay: targetTimeOfDay, dayKindFilter: kindFilter, timezone: deviceTimeZone() },
      {
        create: habitActions.create,
        remove: habitActions.remove,
        locationLabel: pasteLocationLabel({ timeOfDay: targetTimeOfDay, dayKindFilter: kindFilter, dayKindLabel: activeFilterLabel }),
      },
    );
  }, [kindFilter, activeFilterLabel, habitActions.create, habitActions.remove]);

  const openNewRotation = useCallback((subjects?: PomodoroSubject[]) => {
    setEditingRotation(null);
    setRotationSeedSubjects(subjects);
    setRotationSheetOpen(true);
  }, []);

  const openEditRotation = useCallback((group: PomodoroRotationGroup) => {
    haptic.tap();
    setEditingRotation(group);
    setRotationSeedSubjects(undefined);
    setRotationSheetOpen(true);
  }, []);

  const closeRotationSheet = useCallback(() => {
    setRotationSheetOpen(false);
    setEditingRotation(null);
    setRotationSeedSubjects(undefined);
  }, []);

  const focusPrefs = useFocusPrefs();
  const longBreakRule = useMemo<LongBreakRule>(() => ({
    focusMinutes: focusPrefs.focusMinutes,
    shortBreakMinutes: focusPrefs.shortBreakMinutes,
    longBreakMinutes: focusPrefs.longBreakMinutes,
    roundsBeforeLongBreak: focusPrefs.roundsBeforeLongBreak,
  }), [
    focusPrefs.focusMinutes,
    focusPrefs.shortBreakMinutes,
    focusPrefs.longBreakMinutes,
    focusPrefs.roundsBeforeLongBreak,
  ]);
  const pomodoroProgress = useTodayPomodoroProgress(todayKey);

  const launchRotation = useCallback((group: PomodoroRotationGroup) => {
    if (routineRunsAvailable() && startRotationRun(group, longBreakRule)) {
      haptic.success();
      return;
    }
    haptic.tap();
    setActiveRotationRun(group);
  }, [longBreakRule]);

  const handleCreateRotationFromSelection = useCallback((selectedActive: Habit[]) => {
    const subjects: PomodoroSubject[] = selectedActive.map((habit) => {
      const info = habitMeta[habit.id];
      const minutes = info?.pomodoro?.focus ?? info?.minutes;
      return {
        name: habit.name,
        habitId: habit.id,
        ...(minutes !== undefined ? { minutes } : {}),
        ...(info?.app ? { app: info.app, ...(info.appLabel ? { appLabel: info.appLabel } : {}) } : {}),
      };
    });
    openNewRotation(subjects);
  }, [habitMeta, openNewRotation]);

  // Today's links: each habit follows the nearest of today's habits up its chain (or 기상 후), so a habit of another
  // day (출근 / 쉬는 날, 요일) in the middle of a chain does not cut the rest of it out of the routine (chain.ts).
  const todayLinks = useMemo(() => shownLinks(habits.map((habit) => habit.id), habitMeta), [habits, habitMeta]);
  const todayAllLinks = useMemo(() => shownLinks(todayAllHabits.map((habit) => habit.id), habitMeta), [todayAllHabits, habitMeta]);

  const runnerItems = useMemo<RoutineRunnerItem[]>(() => {
    if (!anchor && remainingRun) {
      return remainingRun.map(item => ({ ...item, logs: details.get(item.habit.id)?.logs ?? item.logs }));
    }
    if (!runnerGroup && !anchor) return [];
    // Incoming chain/wake runs always resolve against ALL of today's scheduled habits, independent of `kindFilter`.
    const pool = anchor ? todayAllHabits : habits;
    const baseLinks = anchor ? todayAllLinks : todayLinks;
    const byId = new Map(pool.map(h => [h.id, h]));
    // A chain run starts after `anchor`, which may itself be off today's list (checked in on a day it is not for).
    const links = anchor && anchor !== WAKE && !byId.has(anchor)
      ? shownLinks([...byId.keys(), anchor], habitMeta) : baseLinks;
    const group = groupedHabits.find(g => g.key === runnerGroup);
    // Include WAKE habits as roots of 아침 루틴 so starting 아침 루틴 never skips 기상 후 habits.
    const roots = anchor ? pool.filter(h => links[h.id]?.after === anchor)
      : (group?.items ?? []).filter(h => !links[h.id]?.after || links[h.id]?.after === WAKE);
    return routineSteps([...byId.keys()], roots.map(h => h.id), links).flatMap(step => {
      const habit = byId.get(step.id)!;
      const date = logicalToday(habit.timezone, prefs.dayStartHour).toString();
      if (habit.start_date > date) return [];
      return [{ habit, date, parent: step.parent, logs: details.get(habit.id)?.logs ?? NO_LOGS, meta: habitMeta[habit.id] }];
    });
  }, [anchor, remainingRun, runnerGroup, groupedHabits, habits, todayAllHabits, details, habitMeta, todayLinks, todayAllLinks, prefs.dayStartHour]);

  const activeRunKey = anchor ? `chain:${chainRun}` : remainingRun ? 'remaining' : runnerGroup ? `group:${runnerGroup}` : null;
  const runnerReadyToOpen = !!activeRunKey
    && runnerItems.length > 0
    && !runnerItems.some((item) => details.get(item.habit.id)?.logsPending);

  // Latch an opened runner session so focus-loss or background query refetches never unmount `RoutineRunnerBody`.
  if (!activeRunKey && latchedRunKey !== null) {
    setLatchedRunKey(null);
  } else if (activeRunKey && runnerReadyToOpen && latchedRunKey !== activeRunKey) {
    setLatchedRunKey(activeRunKey);
  }

  const runnerVisible = !!activeRunKey && (latchedRunKey === activeRunKey || runnerReadyToOpen);

  // Clear stale route params if a chain run target has nothing left to run once habits load.
  useEffect(() => {
    if (!isLoading && anchor && latchedRunKey !== activeRunKey && runnerItems.length === 0) {
      router.setParams({ after: undefined, chainRun: undefined });
    }
  }, [isLoading, anchor, latchedRunKey, activeRunKey, runnerItems.length]);

  // Groups with any open habit (and at least two items or a chain) can run as a routine from the header menu.
  const routineGroups = groupedHabits.filter(group => {
    if (!group.items.some(h => !isSettledToday(h))) return false;
    const roots = group.items.filter(h => !todayLinks[h.id]?.after || todayLinks[h.id]?.after === WAKE);
    return group.items.length >= 2 || roots.some(h => habits.some(child => todayLinks[child.id]?.after === h.id));
  });
  // The 기상 루틴 (habits chained after waking up) checks all of today's habits regardless of view filter.
  const wakeHabitIds = useMemo(() => {
    const roots = todayAllHabits.filter((habit) => todayAllLinks[habit.id]?.after === WAKE).map((habit) => habit.id);
    return new Set(routineSteps(todayAllHabits.map((habit) => habit.id), roots, todayAllLinks).map((step) => step.id));
  }, [todayAllHabits, todayAllLinks]);
  const hasWakeRoutine = todayAllHabits.some((habit) => wakeHabitIds.has(habit.id) && !isSettledToday(habit));
  const fromMenu = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  const orderedHabits = useMemo(() => groupedHabits.flatMap((group) => group.items), [groupedHabits]);

  useFocusEffect(useCallback(() => {
    if (!isFocused || !selecting) return undefined;
    return onBack(() => {
      setSelectedHabitIds(null);
      return true;
    });
  }, [isFocused, selecting]));
  useFocusEffect(useCallback(() => () => setSelectedHabitIds(null), []));

  const enterHabitSelection = useCallback(() => {
    haptic.tap();
    setRemainingDay(null);
    if (liveHabits.length === 0 && archived.length > 0) setShowArchived(true);
    setSelectedHabitIds(new Set());
  }, [liveHabits.length, archived.length]);

  const clearHabitSelection = useCallback(() => setSelectedHabitIds(null), []);
  const toggleHabitSelect = useCallback((habit: Habit) => {
    setSelectedHabitIds((prev) => toggleSelected(prev, habit.id));
  }, []);

  const visibleSelectableHabits = useMemo(
    () => remainingOnly ? remaining : (showArchived ? [...orderedHabits, ...resting, ...archived] : [...orderedHabits, ...resting]),
    [remainingOnly, remaining, showArchived, orderedHabits, resting, archived],
  );
  useAssistantSource(isFocused, {
    screen: 'habits', view: remainingOnly ? '오늘 남은 습관' : kindFilter, date: selectedDayKey ?? todayKey, habitIds: [...(selectedHabitIds ?? [])],
    habitRows: visibleSelectableHabits.slice(0, 80).map(habit => habit.id),
  });
  const selectedHabits = useMemo(() => {
    if (!selectedHabitIds) return [];
    const out: Habit[] = [];
    const seen = new Set<string>();
    for (const habit of [...orderedHabits, ...resting, ...archived, ...(data ?? [])]) {
      if (seen.has(habit.id)) continue;
      seen.add(habit.id);
      if (selectedHabitIds.has(habit.id)) out.push(habit);
    }
    return out;
  }, [selectedHabitIds, orderedHabits, resting, archived, data]);
  const allVisibleSelected = visibleSelectableHabits.length > 0
    && visibleSelectableHabits.every((habit) => selectedHabitIds?.has(habit.id));
  const toggleSelectAllHabits = useCallback(() => {
    haptic.tap();
    setSelectedHabitIds((prev) => toggleSelectAll(prev, visibleSelectableHabits.map((habit) => habit.id)));
  }, [visibleSelectableHabits]);

  const cursor = useListCursor(remainingOnly ? remaining : orderedHabits, habitId, {
    enabled: isFocused && !selecting,
    scrollRef,
    estimatedRowHeight: remainingOnly ? 76 : 132,
    headerOffset: 150,
  });

  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const addHabit = () => router.push('/habit/new');
  useAddShortcut(selecting ? undefined : addHabit, { enabled: !covered });

  const kbdMenuDate = kbdMenuHabit ? habitDateFor(kbdMenuHabit) : '';
  const kbdMenuLogs = kbdMenuHabit ? (details.get(kbdMenuHabit.id)?.logs ?? NO_LOGS) : NO_LOGS;
  const kbdMenuTodayLog = kbdMenuHabit ? logsByDate(kbdMenuLogs).get(kbdMenuDate) : undefined;

  useKeyHandler(
    (event) => {
      if (event.editing || event.modal) return false;
      if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) {
        cursor.move(1);
        return true;
      }
      if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) {
        cursor.move(-1);
        return true;
      }
      if (matchesCombo(event, 'home')) {
        cursor.moveFirst();
        return true;
      }
      if (matchesCombo(event, 'shift+g') || matchesCombo(event, 'end')) {
        cursor.moveLast();
        return true;
      }
      if (matchesCombo(event, 'o')) {
        if (!event.repeat) router.push('/habit/overview');
        return true;
      }
      if (matchesCombo(event, 'g')) {
        if (!event.repeat) router.push('/routines');
        return true;
      }
      if (matchesCombo(event, 'r')) {
        if (!event.repeat) {
          void refresh();
          say('새로고침 중입니다.');
        }
        return true;
      }
      if (matchesCombo(event, 'v')) {
        if (!event.repeat && (liveHabits.length > 0 || archived.length > 0)) {
          enterHabitSelection();
        }
        return true;
      }

      const habit = cursor.focusedItem;
      if (habit) {
        const priority = prefs.singleKeyShortcuts && priorityShortcut(event);
        if (priority) {
          if (event.repeat) return true;
          const previous = habitMeta[habit.id]?.priority;
          haptic.tap();
          setHabitMeta(habit.id, { priority });
          showToast(`우선순위를 ‘${priorityLabel(priority)}’으로 바꿨습니다.`, {
            actionLabel: '실행 취소', onAction: () => setHabitMeta(habit.id, { priority: previous }),
          });
          return true;
        }
        if (matchesCombo(event, 'space') || matchesCombo(event, 'x')) {
          if (!event.repeat) {
            const date = habitDateFor(habit);
            const latest = requireHabitDay(habit, date);
            if (!latest) return true;
            const { todayLog, todayCount, progress } = latest;
            const isMultiDaily = habit.cadence === 'daily' && habit.target_count > 1;
            if (isMultiDaily && progress >= habit.target_count) {
              haptic.tap();
              setKbdMenuHabit(habit);
              return true;
            }
            const prevStatus = todayLog?.status ?? null;
            const prevCount = todayLog?.count ?? 0;
            const next = nextCheckIn(habit, todayCount, progress);
            if (next.reaches) haptic.success();
            else haptic.light();
            habitActions.setLog({ habitId: habit.id, date, status: next.status, count: next.count });
            showHabitUndoToast(checkInMessage(habit, progress, next.count), () => {
              habitActions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
            });
          }
          return true;
        }
        if (matchesCombo(event, 'enter')) {
          if (!event.repeat) router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
          return true;
        }
        if (matchesCombo(event, 'f')) {
          if (!event.repeat) {
            haptic.tap();
            router.navigate({
              pathname: '/focus',
              params: { habitId: habit.id, title: habit.name, autostart: '1', at: String(Date.now()) },
            });
          }
          return true;
        }
        if (matchesCombo(event, 'm')) {
          if (!event.repeat) {
            haptic.tap();
            setKbdMenuHabit(habit);
          }
          return true;
        }
        if (matchesCombo(event, 'escape')) {
          if (!event.repeat) cursor.clear();
          return true;
        }
      }

      return false;
    },
    {
      priority: KEY_PRIORITY.screen,
      enabled: isFocused && !selecting && !kbdMenuHabit && !runnerVisible && !activeRotationRun && !rotationSheetOpen && !menuOpen && !dayKindsOpen,
    },
  );

  const quickUnarchive = (habit: Habit) => {
    haptic.success();
    const liveIds = new Set(liveHabits.map((item) => item.id));
    relinkUnarchivedHabit(habit.id, liveIds);
    habitActions.unarchive(habit.id);
    showToast(`‘${habit.name}’ 보관을 해제했습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        haptic.light();
        habitActions.archive(habit.id);
      },
    });
  };

  return (
    <Screen>
      <Header
        title={HABITS_LABEL}
        accessory={(
          <DayKindChip
            compact={compact}
            kind={dayKind}
            dayLabel="오늘"
            onToggle={toggleDayKind}
            onLongPress={() => {
              haptic.medium();
              setDayKindsOpen(true);
            }}
          />
        )}
        right={(
          <View style={styles.headerActions}>
            <AssistantButton />
            {!selecting ? (
              <Pressable accessibilityRole="button" accessibilityLabel="습관 추가" onPress={addHabit}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 44, minWidth: 40, justifyContent: 'center', paddingHorizontal: 6, opacity: pressed ? 0.6 : 1 })}>
                <Icon name="plus" size={16} color={colors.accentText} />
                {width / Math.max(1, fontScale) >= 405 ? <Txt variant="smallStrong" tone="accent">새 습관</Txt> : null}
              </Pressable>
            ) : null}
            {placed.length > 1 ? (
              <IconButton
                name="sliders"
                label="습관 순서"
                onPress={() => router.push({ pathname: '/habit-order', params: { kind: kindFilter } })}
                color={colors.textMuted}
              />
            ) : null}
            <IconButton
              name="more-horizontal"
              label="습관 메뉴"
              onPress={() => setMenuOpen(true)}
              color={selecting ? colors.accentText : colors.textMuted}
            />
            {showGear ? <IconButton name="settings" label="설정" onPress={() => router.push('/settings')} color={colors.textMuted} /> : null}
          </View>
        )} />
      {switcher}
      {isFocused && !selecting ? <RunningRoutineBar /> : null}
      {isLoading ? <Loading /> : (
        <SortScrollContext.Provider value={sortScroll}>
          <ScrollView
            ref={scrollRef}
            scrollEventThrottle={16}
            scrollEnabled={scrollEnabled}
            onScroll={onScroll}
            onScrollBeginDrag={onScrollBeginDrag}
            onLayout={onLayout}
            onContentSizeChange={onContentSizeChange}
            contentContainerStyle={{ padding: CARD_INSET, paddingTop: space.xs, paddingBottom: selecting ? 230 : FAB_CLEARANCE, gap: space.md, flexGrow: 1 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} enabled={scrollEnabled} tintColor={colors.accent} colors={[colors.accent]} />}>
            <HabitHistoryRetry details={details} />
            {dayKinds.length > 0 ? (
              <View style={styles.kindFilter} accessibilityRole="tablist">
                <Chip
                  label="전체"
                  selected={kindFilter === 'all'}
                  accessibilityLabel="모든 습관 보기"
                  onPress={() => {
                    haptic.tap();
                    setRemainingDay(null);
                    setKindFilter('all');
                  }} />
                {dayKinds.map((opt) => (
                  <Chip
                    key={opt.id}
                    label={opt.label}
                    selected={kindFilter === opt.id}
                    accessibilityLabel={`${opt.label} 습관 보기`}
                    onPress={() => {
                      haptic.tap();
                      setRemainingDay(null);
                      setKindFilter(opt.id);
                    }} />
                ))}
                <Chip
                  icon="plus"
                  label="유형 관리"
                  selected={false}
                  accessibilityLabel="하루 유형 추가 및 관리"
                  onPress={() => {
                    haptic.tap();
                    setDayKindManageOpen(true);
                  }} />
              </View>
            ) : null}
            {previewFilterKind ? (
              <View style={[styles.previewBanner, { backgroundColor: colors.surfaceMuted }]}>
                <Txt variant="small" tone="muted" style={styles.previewBannerText}>
                  {`오늘은 '${todayKindLabel}'이에요 · '${filterKindLabel}' 습관을 보고 있어요`}
                </Txt>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`오늘을 ${filterKindLabel} 유형으로 바꾸기`}
                  hitSlop={8}
                  onPress={() => {
                    haptic.tap();
                    applyDayKindWithUndo(todayKey, previewFilterKind, '오늘');
                  }}
                  style={({ pressed }) => [styles.previewBannerAction, pressed && { opacity: 0.65 }]}>
                  <Txt variant="smallStrong" tone="accent">오늘도 바꾸기</Txt>
                </Pressable>
              </View>
            ) : null}
            {!selecting ? (
              <PasteBanner accept="habits" flush locationLabel={pasteLoc} onPaste={() => pasteHabits()} />
            ) : null}
          {kept.length ? (
            <>
              <Card style={styles.weekStrip}>
                <View style={styles.weekHead}>
                  <Pressable accessibilityRole="button"
                    accessibilityLabel={`이번 주 달성률 ${missingHistory ? '–' : `${weeklyPct}%`}, 한눈에 보기`}
                    hitSlop={TITLE_HIT_SLOP}
                    onPress={() => { haptic.tap(); router.push('/habit/overview'); }}
                    style={({ pressed }) => [styles.weekTitle, pressed && { opacity: 0.6 }]}>
                    <Txt variant="section">이번 주 달성률</Txt>
                    <Txt variant="bodyStrong" tone={missingHistory ? 'muted' : 'accent'} tabular>{missingHistory ? '–' : `${weeklyPct}%`}</Txt>
                    <Icon name="chevron-right" size={16} color={colors.textMuted} />
                  </Pressable>
                  {!selecting && !previewFilterKind && (remainingOnly || (!logsPending && !missingHistory && remaining.length > 0)) ? (
                    <Chip
                      icon={remainingOnly ? 'x' : 'filter'}
                      selected={remainingOnly}
                      label={remainingOnly ? '전체 보기' : `오늘 남은 ${remaining.length}개`}
                      accessibilityLabel={remainingOnly ? '남은 습관 필터 해제' : `오늘 남은 습관 ${remaining.length}개만 보기`}
                      onPress={() => {
                        setRemainingDay(remainingOnly ? null : todayKey);
                        setSelectedDayKey(null);
                      }} />
                  ) : null}
                </View>
                {!missingHistory ? <View style={styles.weekBars}>
                  {weeklySummary.map((bar) => {
                    const isToday = bar.date.equals(nowDay);
                    const isSelected = selectedBar?.key === bar.key;
                    const full = bar.eligible > 0 && bar.met === bar.eligible;
                    const height = bar.future ? 4 : bar.met > 0 ? Math.max(10, Math.round(bar.ratio * 38)) : 4;
                    return (
                      <Pressable
                        key={bar.key}
                        disabled={bar.future}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected, disabled: bar.future }}
                        accessibilityLabel={`${bar.date.month}월 ${bar.date.day}일 (${weekdayName(bar.date)}) ${bar.met}/${bar.eligible}개 달성`}
                        hitSlop={4}
                        onPress={() => {
                          haptic.tap();
                          setSelectedDayKey((current) => (current === bar.key ? null : bar.key));
                        }}
                        style={({ pressed }) => [
                          styles.barCol,
                          isSelected && { backgroundColor: colors.accentSoft, borderRadius: radius.sm },
                          pressed && !bar.future && { opacity: 0.7 },
                        ]}>
                        <Txt variant="caption" tabular numberOfLines={1} adjustsFontSizeToFit
                          tone={isSelected || isToday ? 'accent' : 'muted'}>{bar.future || !bar.eligible ? '–' : `${bar.met}/${bar.eligible}`}</Txt>
                        <View style={[styles.barTrack, { backgroundColor: colors.surfaceMuted }]}>
                          <View
                            style={[
                              styles.barFill,
                              {
                                height,
                                backgroundColor: bar.future
                                  ? colors.surfaceMuted
                                  : full ? colors.accent : bar.met > 0 ? colors.accentRamp[1] : colors.surfaceMuted,
                              },
                            ]} />
                        </View>
                        <Txt
                          variant="caption"
                          tone={isSelected || isToday ? 'accent' : 'faint'}
                          style={{ fontWeight: isToday || isSelected ? '700' : '500' }}>
                          {isToday ? '오늘' : weekdayName(bar.date)}
                        </Txt>
                      </Pressable>
                    );
                  })}
                </View> : null}

                {selectedBar && !missingHistory ? (
                  <View style={{ gap: space.sm, paddingTop: space.xs }}>
                    <Divider />
                    <View style={styles.selectedDayHead}>
                      <Txt variant="smallStrong" tabular style={{ flex: 1 }}>
                        {selectedBar.date.month}월 {selectedBar.date.day}일 {weekdayName(selectedBar.date)}요일
                      </Txt>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="선택한 요일 닫기"
                        hitSlop={8}
                        onPress={() => setSelectedDayKey(null)}>
                        <Icon name="x" size={14} color={colors.textFaint} />
                      </Pressable>
                    </View>
                    {selectedBar.eligibleHabits.length ? (
                      <View style={styles.dayChips}>
                        {selectedBar.eligibleHabits.map(({ habit, met }) => (
                          <Chip
                            key={habit.id}
                            icon={met ? 'check' : undefined}
                            label={habit.name}
                            selected={met}
                            onPress={() => {
                              const latest = requireHabitDay(habit, selectedBar.key);
                              if (!latest) return;
                              const log = latest.todayLog;
                              const met = dayMet(habit, log);
                              const prevStatus = log?.status ?? null;
                              const prevCount = log?.count ?? 0;
                              const weekly = habit.cadence === 'weekly';
                              habitActions.setLog({
                                habitId: habit.id,
                                date: selectedBar.key,
                                status: met ? null : 'completed',
                                count: met ? 0 : weekly ? 1 : habit.target_count,
                              });
                              showHabitUndoToast(
                                `${selectedBar.date.month}월 ${selectedBar.date.day}일 ‘${habit.name}’ 기록을 ${met ? '지웠습니다.' : '남겼습니다.'}`,
                                () => {
                                  habitActions.setLog({ habitId: habit.id, date: selectedBar.key, status: prevStatus, count: prevCount });
                                },
                              );
                            }}
                          />
                        ))}
                      </View>
                    ) : (
                      <Txt variant="small" tone="faint">기록 없음</Txt>
                    )}
                  </View>
                ) : null}
              </Card>

              {remainingOnly && !missingHistory ? (
                logsPending ? <Loading /> : remaining.length ? (
                  <SectionCard flush title="오늘 남은 습관" count={remaining.length}
                    action={<Chip icon="play" label="차례로 시작" onPress={runRemaining} disabled={logsPending}
                      accessibilityLabel={`남은 습관 ${remaining.length}개 차례로 시작`} />}>
                    {remaining.map((habit, index) => (
                      <Fragment key={habit.id}>
                        {index ? <Divider inset={space.lg} /> : null}
                        <HabitCard part="header" noStrip habit={habit} missing={details.get(habit.id)?.logsMissing} logs={details.get(habit.id)?.logs ?? NO_LOGS}
                          stats={details.get(habit.id)?.stats} meta={habitMeta[habit.id]} date={habitDateFor(habit)}
                          focused={cursor.focusedId === habit.id} sharedName={sharedNames.has(habit.id)}
                          parentName={habitNameById.get(habitMeta[habit.id]?.after ?? '')} planningRole={planningRoleOf(habit.id)} />
                        <HabitSteps habit={habit} date={habitDateFor(habit)} cap={4} header />
                      </Fragment>
                    ))}
                  </SectionCard>
                ) : (
                  <Card style={styles.quietEmpty}>
                    <Icon name="check-circle" size={18} color={colors.accentText} />
                    <Txt variant="bodyStrong" style={{ flex: 1 }}>오늘 남은 습관 없음</Txt>
                  </Card>
                )
              ) : habits.length ? (
                selecting ? groupedHabits.map((group) => {
                  const groupIds = new Set(group.items.map((habit) => habit.id));
                  return (
                    <SectionCard
                      key={group.key}
                      flush
                      title={hasTimeGroups ? group.label : undefined}
                      titleTone="faint">
                      {group.entries.map((entry, index) => {
                        const habit = entry.habit;
                        const info = habitMeta[habit.id];
                        const directParentId = entry.parent ?? (info?.after && info.after !== WAKE ? info.after : undefined);
                        const indented = !!entry.parent && groupIds.has(entry.parent);
                        return (
                          <HabitCard
                            key={habit.id} habit={habit} missing={details.get(habit.id)?.logsMissing} logs={details.get(habit.id)?.logs ?? NO_LOGS} stats={details.get(habit.id)?.stats}
                            meta={info} date={habitDateFor(habit)} focused={cursor.focusedId === habit.id}
                            isLast={index === group.entries.length - 1} sharedName={sharedNames.has(habit.id)}
                            parentName={directParentId ? habitNameById.get(directParentId) : undefined}
                            indented={indented}
                            selectable
                            selected={selectedHabitIds?.has(habit.id)}
                            onToggleSelect={toggleHabitSelect} />
                        );
                      })}
                    </SectionCard>
                  );
                }) : (
                  <SectionCard flush>
                    <SortableList
                      items={dragRows}
                      keyOf={dragRowKey}
                      canDragItem={isDraggableHabitRow}
                      onReorder={handleHabitDragReorder}
                      renderItem={(row, index) => {
                        if (row.kind === 'header') {
                          return (
                            <HabitGroupHeaderRow
                              group={row.group}
                              count={dragGroupMeta.counts[row.group]}
                              isFirst={index === 0}
                              showPaste={clipboard?.kind === 'habits'}
                              canRunRoutine={groupHasOpenHabits(row.group)}
                              onPaste={pasteHabits}
                              onRunRoutine={(group) => setRunnerGroup(group)}
                            />
                          );
                        }
                        const { entry } = row;
                        const habit = entry.habit;
                        const info = habitMeta[habit.id];
                        const groupIds = dragGroupMeta.ids[entry.group];
                        const directParentId = entry.parent ?? (info?.after && info.after !== WAKE ? info.after : undefined);
                        const indented = !!entry.parent && groupIds.has(entry.parent);
                        return (
                          <HabitCard
                            part="header"
                            habit={habit}
                            missing={details.get(habit.id)?.logsMissing} logs={details.get(habit.id)?.logs ?? NO_LOGS}
                            stats={details.get(habit.id)?.stats}
                            meta={info}
                            date={habitDateFor(habit)}
                            focused={cursor.focusedId === habit.id}
                            sharedName={sharedNames.has(habit.id)}
                            parentName={directParentId ? habitNameById.get(directParentId) : undefined}
                            indented={indented}
                            planningRole={planningRoleOf(habit.id)}
                          />
                        );
                      }}
                      renderDetail={(row, index) => {
                        if (row.kind === 'header') return null;
                        const { entry } = row;
                        const habit = entry.habit;
                        const nextRow = dragRows[index + 1];
                        const isLastInGroupOrList = !nextRow || nextRow.kind === 'header';
                        return (
                          <>
                          <HabitSteps habit={habit} date={habitDateFor(habit)} cap={4} indented={!!entry.parent} header />
                          <HabitCard
                            part="weekStrip"
                            habit={habit}
                            missing={details.get(habit.id)?.logsMissing} logs={details.get(habit.id)?.logs ?? NO_LOGS}
                            stats={details.get(habit.id)?.stats}
                            meta={habitMeta[habit.id]}
                            date={habitDateFor(habit)}
                            focused={cursor.focusedId === habit.id}
                            isLast={isLastInGroupOrList}
                          />
                          </>
                        );
                      }}
                    />
                  </SectionCard>
                )
              ) : (
                <Card style={styles.quietEmpty}>
                  <Icon
                    name={!dayKind || dayKind === 'work' ? 'calendar' : dayKindIcon(dayKind, dayTypeState.custom, dayTypeState.hiddenBuiltins)}
                    size={16}
                    color={colors.textFaint}
                  />
                  <Txt variant="small" tone="muted" style={{ flex: 1 }}>
                    오늘 예정된 습관 없음
                  </Txt>
                </Card>
              )}
            </>
          ) : liveHabits.length === 0 ? (
            <EmptyState
              title="습관 없음"
              action={<Button label="습관 갤러리" kind="ghost" onPress={() => router.push('/routines')} />} />
          ) : (
            <EmptyState
              title={(() => {
                const active = kindFilter === 'all' ? dayKind : kindFilter;
                return active ? `${dayKindLabel(active, dayTypeState.custom, dayTypeState.hiddenBuiltins)} 습관 없음` : '습관 없음';
              })()}
              action={<Button label="전체 보기" kind="ghost" onPress={() => setKindFilter('all')} />} />
          )}
          {!selecting && !remainingOnly && savedRotations.length > 0 ? (
            <SectionCard
              flush
              title="번갈아 뽀모도로"
              titleTone="faint"
              count={savedRotations.length}
              action={(
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="번갈아 뽀모도로 추가"
                  hitSlop={8}
                  onPress={() => {
                    haptic.tap();
                    openNewRotation();
                  }}
                  style={({ pressed }) => [styles.runGroupBtn, pressed && { backgroundColor: colors.surfaceMuted }]}>
                  <Icon name="plus" size={13} color={colors.accentText} />
                  <Txt variant="smallStrong" tone="accent">추가</Txt>
                </Pressable>
              )}>
              {savedRotations.map((group, index) => {
                const progress = getGroupProgress(pomodoroProgress, todayKey, group);
                const progressSummary = formatGroupProgressSummary(progress);
                const breakdown = formatGroupItemBreakdown(group, progress);
                const actionLabel = progress.isPartial ? '이어서' : '시작';
                return (
                  <View
                    key={group.id}
                    style={[
                      styles.rotationRow,
                      {
                        borderBottomColor: colors.border,
                        borderBottomWidth: index === savedRotations.length - 1 ? 0 : StyleSheet.hairlineWidth,
                      },
                    ]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${group.name} 편집, ${progressSummary || rotationSummaryLabel(group)}`}
                      onPress={() => openEditRotation(group)}
                      style={({ pressed }) => [styles.rotationMain, pressed && { opacity: 0.7 }]}>
                      <View style={[styles.rotationIconWrap, { backgroundColor: colors.accentSoft }]}>
                        <Icon name="repeat" size={16} color={colors.accentText} />
                      </View>
                      <View style={styles.rotationText}>
                        <Txt variant="bodyStrong" numberOfLines={1}>{group.name}</Txt>
                        <Txt variant="meta" tone="muted" numberOfLines={1}>{rotationSummaryLabel(group)}</Txt>
                        {progressSummary ? (
                          <Txt
                            variant="meta"
                            tone={progress.isPartial ? 'accent' : 'muted'}
                            tabular
                            numberOfLines={1}>
                            {breakdown ? `${progressSummary} (${breakdown})` : progressSummary}
                          </Txt>
                        ) : null}
                      </View>
                    </Pressable>
                    <View style={styles.rotationActions}>
                      {progress.completedSlots > 0 ? (
                        <IconButton
                          name="rotate-ccw"
                          label={`${group.name} 오늘 세트 초기화`}
                          size={15}
                          color={colors.textFaint}
                          onPress={() => {
                            haptic.tap();
                            resetGroupToday(group, todayKey);
                          }}
                          style={styles.rotationEditBtn}
                        />
                      ) : null}
                      <IconButton
                        name="sliders"
                        label={`${group.name} 편집`}
                        size={16}
                        color={colors.textMuted}
                        onPress={() => openEditRotation(group)}
                        style={styles.rotationEditBtn}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${group.name} ${actionLabel}`}
                        hitSlop={6}
                        onPress={() => launchRotation(group)}
                        style={({ pressed }) => [
                          styles.rotationPlayBtn,
                          {
                            borderColor: colors.accent,
                            backgroundColor: pressed ? colors.accentSoft : colors.surface,
                          },
                        ]}>
                        <Icon name="play" size={12} color={colors.accentText} />
                        <Txt variant="metaStrong" tone="accent">{actionLabel}</Txt>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </SectionCard>
          ) : null}
          {!remainingOnly && resting.length ? (
            <SectionCard flush title={restingTitle} titleTone="faint" count={resting.length}>
              {selecting ? (
                <View>
                  {resting.map((habit) => {
                    const isSelected = !!selectedHabitIds?.has(habit.id);
                    const detail = [
                      sharedNames.has(habit.id) ? startDateLabel(habit.start_date, Number(todayKey.slice(0, 4))) : '',
                      weekdaysLabel(habitMeta[habit.id]?.weekdays, prefs.startOfWeek),
                    ].filter(Boolean).join(' · ') || undefined;
                    return (
                      <Pressable
                        key={habit.id}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: isSelected }}
                        accessibilityLabel={taskA11yLabel(detail ? `${habit.name}, ${detail}` : habit.name, habitPriority(habitMeta[habit.id]))}
                        onPress={() => {
                          haptic.tap();
                          toggleHabitSelect(habit);
                        }}
                        style={({ pressed }) => [
                          styles.selectableRow,
                          {
                            backgroundColor: isSelected
                              ? colors.accentSoft
                              : pressed
                                ? colors.surfaceMuted
                                : 'transparent',
                          },
                        ]}>
                        <SelectBox selected={isSelected} size={22} />
                        <Txt variant="body" numberOfLines={1} style={styles.selectableLabel}><PriorityMark priority={habitPriority(habitMeta[habit.id])} />{habit.name}</Txt>
                        {detail ? (
                          <Txt variant="small" tone="muted" numberOfLines={1} style={styles.selectableDetail}>{detail}</Txt>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <View style={styles.cardRows}>
                  {resting.map((habit) => {
                    const habitDays = habitMeta[habit.id]?.days;
                    const habitDaysCount = habitDaysList(habitDays).length;
                    const rowIcon = offByWeekday(habit)
                      ? 'calendar'
                      : habitDaysCount > 0
                        ? habitDaysIcon(habitDays, dayTypeState.custom, dayTypeState.hiddenBuiltins)
                        : 'calendar';
                    const dayTag = !offByWeekday(habit) && habitDaysCount > 0 && (habitDaysCount > 1 || dayTypeState.custom.length > 0 || (dayTypeState.hiddenBuiltins?.length ?? 0) > 0)
                      ? habitDaysShortLabel(habitDays, dayTypeState.custom, dayTypeState.hiddenBuiltins)
                      : '';
                    return (
                      <Row
                        key={habit.id}
                        icon={rowIcon}
                        label={habit.name}
                        labelPrefix={<PriorityMark priority={habitPriority(habitMeta[habit.id])} />}
                        labelA11y={taskA11yLabel(habit.name, habitPriority(habitMeta[habit.id]))}
                        detail={[
                          dayTag,
                          sharedNames.has(habit.id) ? startDateLabel(habit.start_date, Number(todayKey.slice(0, 4))) : '',
                          weekdaysLabel(habitMeta[habit.id]?.weekdays, prefs.startOfWeek),
                        ].filter(Boolean).join(' · ') || undefined}
                        trailing={<Icon name="chevron-right" size={16} color={colors.textFaint} />}
                        onPress={() => router.push({ pathname: '/habit/[id]', params: { id: habit.id } })} />
                    );
                  })}
                </View>
              )}
            </SectionCard>
          ) : null}
          {!remainingOnly && archived.length ? (
            <SectionCard
              flush
              folded={!showArchived}
              header={(
                <Pressable
                  accessibilityRole="button" accessibilityLabel={`보관한 습관 ${archived.length}개 ${showArchived ? '접기' : '펼치기'}`}
                  accessibilityState={{ expanded: showArchived }}
                  onPress={() => setShowArchived((open) => !open)}
                  style={({ pressed }) => [styles.foldHead, { opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name="archive" size={14} color={colors.textMuted} />
                  <Txt variant="smallStrong" tone="muted" tabular>보관 {archived.length}</Txt>
                  <Icon name={showArchived ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textFaint} />
                </Pressable>
              )}>
              {showArchived ? (
                selecting ? (
                  <View>
                    {archived.map((habit) => {
                      const isSelected = !!selectedHabitIds?.has(habit.id);
                      const detail = (habit.cadence === 'daily' ? '매일 ' : '매주 ') + habit.target_count + '회';
                      return (
                        <Pressable
                          key={habit.id}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: isSelected }}
                          accessibilityLabel={taskA11yLabel(`${habit.name}, ${detail}`, habitPriority(habitMeta[habit.id]))}
                          onPress={() => {
                            haptic.tap();
                            toggleHabitSelect(habit);
                          }}
                          style={({ pressed }) => [
                            styles.selectableRow,
                            {
                              backgroundColor: isSelected
                                ? colors.accentSoft
                                : pressed
                                  ? colors.surfaceMuted
                                  : 'transparent',
                            },
                          ]}>
                          <SelectBox selected={isSelected} size={22} />
                          <Txt variant="body" numberOfLines={1} style={styles.selectableLabel}><PriorityMark priority={habitPriority(habitMeta[habit.id])} />{habit.name}</Txt>
                          <Txt variant="small" tone="muted" numberOfLines={1} style={styles.selectableDetail}>{detail}</Txt>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  <View style={styles.cardRows}>
                    {archived.map((habit) => (
                      <Row
                        key={habit.id} icon="archive" label={habit.name}
                        labelPrefix={<PriorityMark priority={habitPriority(habitMeta[habit.id])} />}
                        labelA11y={taskA11yLabel(habit.name, habitPriority(habitMeta[habit.id]))}
                        detail={(habit.cadence === 'daily' ? '매일 ' : '매주 ') + habit.target_count + '회'}
                        trailing={(
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${habit.name} 보관 해제`}
                            hitSlop={6}
                            onPress={() => quickUnarchive(habit)}
                            style={({ pressed }) => [
                              styles.unarchiveBtn,
                              {
                                borderColor: colors.border,
                                backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
                              },
                            ]}>
                            <Icon name="rotate-ccw" size={12} color={colors.accentText} />
                            <Txt variant="metaStrong" tone="accent">보관 해제</Txt>
                          </Pressable>
                        )}
                        onPress={() => router.push({ pathname: '/habit/[id]', params: { id: habit.id } })} />
                    ))}
                  </View>
                )
              ) : null}
            </SectionCard>
          ) : null}
          </ScrollView>
        </SortScrollContext.Provider>
      )}

      {isFocused && selecting ? (
        <HabitBatchBar
          selected={selectedHabits}
          allHabits={data ?? []}
          totalCount={visibleSelectableHabits.length}
          allSelected={allVisibleSelected}
          onSelectAll={toggleSelectAllHabits}
          onCancel={clearHabitSelection}
          onCreateRotation={handleCreateRotationFromSelection}
        />
      ) : null}

      <HabitAdjustSheet
        visible={!covered && !!kbdMenuHabit}
        onClose={() => setKbdMenuHabit(null)}
        habit={kbdMenuHabit}
        date={kbdMenuDate}
        todayLog={kbdMenuTodayLog}
      />

      <DayKindPickerSheet
        visible={dayKindPickerOpen}
        isoDate={todayKey}
        dayLabel="오늘"
        onClose={closeDayKindPicker}
        onOpenCalendar={() => setDayKindsOpen(true)}
        onOpenManage={() => setDayKindManageOpen(true)}
      />
      <DayKindCalendarSheet visible={dayKindsOpen} onClose={() => setDayKindsOpen(false)} initial={nowDay} />
      <DayKindManageSheet visible={dayKindManageOpen} onClose={() => setDayKindManageOpen(false)} />

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        {menuOpen ? (
          <>
            {clipboard?.kind === 'habits' ? (
              <Row
                icon="clipboard"
                label={`${clipboardSummaryLabel(clipboard)} 붙여넣기`}
                detail={pasteLoc || undefined}
                onPress={() => fromMenu(() => pasteHabits())}
              />
            ) : null}
            {selecting || liveHabits.length > 0 || archived.length > 0 ? (
              <Row
                icon="check-square"
                label={selecting ? '선택 취소' : '여러 개 선택'}
                onPress={() => fromMenu(() => {
                  if (selecting) {
                    haptic.tap();
                    clearHabitSelection();
                  } else {
                    enterHabitSelection();
                  }
                })}
              />
            ) : null}
            <Row icon="grid" label="한눈에 보기" onPress={() => fromMenu(() => router.push('/habit/overview'))} />
            <Row icon="star" label="습관 갤러리" onPress={() => fromMenu(() => router.push('/routines'))} />
            {dayKinds.length === 0 ? (
              <Row icon="calendar" label="하루 유형 관리" onPress={() => fromMenu(() => setDayKindManageOpen(true))} />
            ) : null}
            {placed.length > 1 ? (
              <Row
                icon="sliders"
                label="순서 바꾸기"
                onPress={() => fromMenu(() => router.push({ pathname: '/habit-order', params: { kind: kindFilter } }))}
              />
            ) : null}
            {/* The header has no room for its 설정 gear on the narrowest screens; keep it reachable here. */}
            {compact ? <Row icon="settings" label="설정" onPress={() => fromMenu(() => router.push('/settings'))} /> : null}
            <Divider />
            <Txt variant="eyebrow" tone="muted" style={styles.menuHead}>루틴 실행</Txt>
            <Row
              leading={<Icon name="repeat" size={20} color={colors.accentText} />}
              label="번갈아 뽀모도로 만들기"
              detail="습관·과목 교차 집중"
              onPress={() => fromMenu(() => {
                haptic.tap();
                openNewRotation();
              })}
            />
            {hasWakeRoutine ? (
              <Row
                leading={<Icon name="sunrise" size={20} color={colors.accentText} />}
                label="기상 루틴"
                onPress={() => fromMenu(() => {
                  haptic.tap();
                  router.navigate({ pathname: '/habits', params: { after: WAKE, chainRun: String(Date.now()) } });
                })} />
            ) : null}
            {routineGroups.map((group) => (
              <Row
                key={group.key}
                leading={<Icon name="play" size={20} color={colors.accentText} />}
                label={ROUTINE_TITLES[group.key]}
                onPress={() => fromMenu(() => {
                  haptic.tap();
                  setRunnerGroup(group.key);
                })} />
            ))}
          </>
        ) : null}
      </Sheet>

      {rotationSheetOpen ? (
        <RotationSheet
          visible
          onClose={closeRotationSheet}
          initialGroup={editingRotation}
          initialSubjects={rotationSeedSubjects}
          onStart={launchRotation}
        />
      ) : null}

      {runnerVisible ? (
        <RoutineRunner
          covered={covered}
          key={activeRunKey ?? 'idle'}
          group={anchor ? (anchor === WAKE ? 'morning' : habitTimeGroup(anchor, (id) => habitMeta[id], new Set((data ?? []).map((habit) => habit.id)))) : remainingRun ? 'anytime' : runnerGroup}
          visible
          title={anchor === WAKE ? '기상 후 루틴' : anchor ? '이어지는 루틴' : remainingRun ? '오늘 남은 습관' : runnerGroup ? ROUTINE_TITLES[runnerGroup] : '오늘의 루틴'}
          items={runnerItems}
          onClose={() => {
            closeRun(chainRun);
            setRemainingRun(null);
            setRunnerGroup(null);
            setLatchedRunKey(null);
            if (after || chainRun) router.setParams({ after: undefined, chainRun: undefined });
          }}
        />
      ) : null}

      {activeRotationRun ? (
        <RoutineRunner
          covered={covered}
          key={`rotation:${activeRotationRun.id}`}
          visible
          rotation={activeRotationRun}
          onClose={() => setActiveRotationRun(null)}
        />
      ) : null}
    </Screen>
  );
});

const TITLE_HIT_SLOP = { top: 12, bottom: 12, left: 8, right: 8 } as const;

const styles = StyleSheet.create({
  visible: { flex: 1 },
  covered: { ...StyleSheet.absoluteFill, opacity: 0 },
  kindFilter: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  previewBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
  },
  previewBannerText: { flex: 1, minWidth: 0 },
  previewBannerAction: { flexShrink: 0, paddingVertical: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  groupHeader: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.lg,
  },
  groupCountBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  groupPasteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 28,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  runGroupBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28,
    paddingHorizontal: 8, borderRadius: radius.pill,
  },
  rotationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    minHeight: 58,
  },
  rotationMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  rotationIconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rotationText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rotationActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  rotationEditBtn: {
    width: 34,
    height: 34,
  },
  rotationPlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  menuHead: { paddingTop: space.md, paddingBottom: space.xs },
  cardRows: { paddingHorizontal: space.lg },
  selectableRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.lg,
  },
  selectableLabel: { flex: 1, minWidth: 0 },
  selectableDetail: { flexShrink: 1, maxWidth: '45%', textAlign: 'right' },
  foldHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, minHeight: 40 },
  quietEmpty: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  unarchiveBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 10,
    borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth,
  },
  weekStrip: { gap: space.sm, paddingVertical: space.md },
  weekHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  weekTitle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  weekBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  barCol: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4 },
  barTrack: { height: 38, justifyContent: 'flex-end', width: 18, borderRadius: 6, alignItems: 'center' },
  barFill: { width: 18, borderRadius: 6 },
  selectedDayHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dayChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
