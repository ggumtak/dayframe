import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import {
  Button, Card, Chip, Divider, EmptyState, Header, Icon, IconButton, Loading, Row, Screen, SectionCard, Sheet, Txt,
} from '@/components/ui';
import { useHabitActions, useHabitDetails, useHabits } from '@/data/habits';
import { DayKindChip, useDayKindToggle } from '@/features/dayType/DayKindChip';
import { DayKindCalendarSheet } from '@/features/dayType/DayKindSettings';
import { DAY_KIND_LABEL, habitApplies } from '@/features/dayType/model';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useDayTypeFreezes } from '@/features/dayType/useDayTypeFreezes';
import { routineSteps, shownLinks, WAKE } from '@/features/habits/chain';
import { checkInMessage, nextCheckIn } from '@/features/habits/checkIn';
import { sharedNameIds, startDateLabel } from '@/features/habits/display';
import { logsByDate, periodProgress } from '@/features/habits/goal';
import { HabitAdjustSheet, HabitCard, showHabitUndoToast } from '@/features/habits/HabitCard';
import { HABIT_TIME_GROUPS, type HabitTimeOfDay, relinkUnarchivedHabit, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitGroups, habitTimeGroup, placeHabits } from '@/features/habits/layout';
import { RoutineRunner, type RoutineRunnerItem } from '@/features/habits/RoutineRunner';
import { habitDayStatus, type HabitKindFilter, habitsTabView, scheduledOn, weekdaysLabel } from '@/features/habits/schedule';
import { weekHabitSummary } from '@/features/habits/weekSummary';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { FAB_CLEARANCE } from '@/features/quick-add/QuickAdd';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, logicalToday, Temporal, weekdayName, weekStart } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLog } from '@/lib/shared';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

const NO_LOGS: HabitLog[] = [];
const habitId = (habit: Habit) => habit.id;

const ROUTINE_TITLES: Record<HabitTimeOfDay, string> = {
  morning: '아침 루틴',
  afternoon: '오후 루틴',
  evening: '저녁 루틴',
  anytime: '오늘의 루틴',
};

export default function Habits() {
  const { colors } = useTheme();
  const prefs = usePersonalPrefs();
  const isFocused = useScreenFocused();
  useScreenContext('habits', isFocused);
  const { data, isLoading, refetch } = useHabits();
  const habitActions = useHabitActions();
  const habitMeta = useHabitMetaMap();
  const [refreshing, setRefreshing] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [kbdMenuHabit, setKbdMenuHabit] = useState<Habit | null>(null);
  const [dayKindsOpen, setDayKindsOpen] = useState(false);
  const { after, chainRun } = useLocalSearchParams<{ after?: string; chainRun?: string }>();
  const [closedRun, closeRun] = useState<string>();
  const anchor = after && chainRun && chainRun !== closedRun ? after : undefined;
  const [runnerGroup, setRunnerGroup] = useState<HabitTimeOfDay | null>(null);
  const [latchedRunKey, setLatchedRunKey] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  useTabScrollTop('habits', scrollRef);
  // Re-renders the cards when the date rolls over, so a check-in always lands on the current day.
  useMinute();
  // 출근 / 쉬는 날 (set on 할 일, here, or in 설정): habits of the other kind of day are listed apart and stay out of
  // routines. 요일 지정 likewise: a habit set to other weekdays is listed apart today (schedule.ts).
  const todayKey = logicalToday(deviceTimeZone(), prefs.dayStartHour).toString();
  const [dayKind, toggleDayKind] = useDayKindToggle(todayKey, '오늘');
  // What to list: 전체, or the habits of one kind of day. Only a view: no day's kind changes.
  const [kindFilter, setKindFilter] = useState<HabitKindFilter>('all');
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
    () => habitsTabView(liveHabits, (habit) => habitMeta[habit.id], todayKey, dayKind, kindFilter),
    [liveHabits, habitMeta, dayKind, todayKey, kindFilter],
  );
  // Unfiltered today's habits so incoming 기상 루틴 / chain runs never break when `kindFilter` differs from `dayKind`.
  const todayAllHabits = useMemo(
    () => habitsTabView(liveHabits, (habit) => habitMeta[habit.id], todayKey, dayKind, 'all').main,
    [liveHabits, habitMeta, dayKind, todayKey],
  );
  // Off today only for its weekdays (not for 출근 / 쉬는 날): the section is then 오늘 아닌 습관.
  const offByWeekday = (habit: Habit) => habitApplies(habitMeta[habit.id]?.days, dayKind);
  const restingTitle = kindFilter !== 'all' || resting.some(offByWeekday) ? '오늘 아닌 습관'
    : dayKind === 'work' ? '쉬는 날 습관' : '출근하는 날 습관';
  // Today's habits and those listed apart in the active filter: the week strip counts each on the days it is for.
  const kept = useMemo(() => [...habits, ...resting], [habits, resting]);
  // Fetch logs/stats for all live habits once so filter switches don't churn queries and auto-freezes stay in sync.
  const details = useHabitDetails(liveHabits);
  useDayTypeFreezes(liveHabits, details, todayKey);
  const dayTypeState = dayTypes.useValue();
  const kindOf = useMemo(() => kindOfDate(dayTypeState), [dayTypeState]);

  const habitDateFor = (habit: Habit) => logicalToday(habit.timezone, prefs.dayStartHour).toString();

  // Done, skipped or rested today: nothing left to run (schedule.ts).
  const isSettledToday = (habit: Habit) => {
    const date = habitDateFor(habit);
    const logs = details.get(habit.id)?.logs ?? NO_LOGS;
    return habitDayStatus(habit, habitMeta[habit.id], logs.find((log) => log.log_date === date), date, dayKind) !== 'open';
  };

  // Weekly completion summary across all kept habits respecting user startOfWeek and dayStartHour.
  const nowDay = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);
  const { bars: weeklySummary, pct: weeklyPct } = useMemo(
    () => weekHabitSummary(
      kept, (habit) => details.get(habit.id)?.logs ?? NO_LOGS, weekStart(nowDay, prefs.startOfWeek), nowDay,
      (habit, date) => scheduledOn(habit, habitMeta[habit.id], date, kindOf(date)),
      prefs.startOfWeek,
    ),
    [kept, details, nowDay, prefs.startOfWeek, habitMeta, kindOf],
  );

  const selectedBar = useMemo(
    () => (selectedDayKey ? weeklySummary.find((bar) => bar.key === selectedDayKey && !bar.future) ?? null : null),
    [selectedDayKey, weeklySummary],
  );

  // A habit set to start after another is in that habit's group, right after it; never a row of its own elsewhere.
  const { groups: timeGroups, timed: hasTimeGroups } = useMemo(() => {
    const shown = new Set(habits.map((habit) => habit.id));
    return habitGroups(placed, (habit) => shown.has(habit.id));
  }, [placed, habits]);
  const groupedHabits = useMemo(() => {
    if (!hasTimeGroups) {
      const shown = new Set(habits.map((habit) => habit.id));
      return [{
        key: 'anytime' as HabitTimeOfDay,
        label: '',
        icon: 'clock' as const,
        items: habits,
        entries: placed.filter((entry) => shown.has(entry.habit.id)),
      }];
    }
    return timeGroups.map((group) => ({
      ...HABIT_TIME_GROUPS.find((item) => item.key === group.key)!,
      items: group.items,
      entries: group.entries,
    }));
  }, [habits, placed, timeGroups, hasTimeGroups]);

  // Today's links: each habit follows the nearest of today's habits up its chain (or 기상 후), so a habit of another
  // day (출근 / 쉬는 날, 요일) in the middle of a chain does not cut the rest of it out of the routine (chain.ts).
  const todayLinks = useMemo(() => shownLinks(habits.map((habit) => habit.id), habitMeta), [habits, habitMeta]);
  const todayAllLinks = useMemo(() => shownLinks(todayAllHabits.map((habit) => habit.id), habitMeta), [todayAllHabits, habitMeta]);

  const runnerItems = useMemo<RoutineRunnerItem[]>(() => {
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
  }, [anchor, runnerGroup, groupedHabits, habits, todayAllHabits, details, habitMeta, todayLinks, todayAllLinks, prefs.dayStartHour]);

  const activeRunKey = anchor ? `chain:${chainRun}` : runnerGroup ? `group:${runnerGroup}` : null;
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
  const cursor = useListCursor(orderedHabits, habitId, {
    enabled: isFocused,
    scrollRef,
    estimatedRowHeight: 132,
    headerOffset: 150,
  });

  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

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
      if (matchesCombo(event, 'n')) {
        if (!event.repeat) router.push('/habit/new');
        return true;
      }
      if (matchesCombo(event, 'r')) {
        if (!event.repeat) {
          void refresh();
          showToast('새로고침했습니다.');
        }
        return true;
      }

      const habit = cursor.focusedItem;
      if (habit) {
        if (matchesCombo(event, 'space') || matchesCombo(event, 'x')) {
          if (!event.repeat) {
            const date = habitDateFor(habit);
            const logs = details.get(habit.id)?.logs ?? NO_LOGS;
            const todayLog = logsByDate(logs).get(date);
            const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
            const progress = periodProgress(habit, logs, date, prefs.startOfWeek);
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
    { priority: KEY_PRIORITY.screen, enabled: isFocused && !kbdMenuHabit && !runnerVisible && !menuOpen && !dayKindsOpen },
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
        title="습관"
        accessory={(
          <DayKindChip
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
            {placed.length > 1 ? (
              <IconButton name="sliders" label="습관 순서" onPress={() => router.push('/habit-order')} color={colors.textMuted} />
            ) : null}
            <IconButton name="more-horizontal" label="습관 메뉴" onPress={() => setMenuOpen(true)} color={colors.textMuted} />
            <IconButton name="settings" label="설정" onPress={() => router.push('/settings')} color={colors.textMuted} />
          </View>
        )} />
      {isLoading ? <Loading /> : (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ padding: CARD_INSET, paddingTop: space.xs, paddingBottom: FAB_CLEARANCE, gap: space.md, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}>
          <View style={styles.kindFilter} accessibilityRole="tablist">
            {(['all', 'work', 'rest'] as const).map((option) => (
              <Chip
                key={option} label={option === 'all' ? '전체' : DAY_KIND_LABEL[option]} selected={kindFilter === option}
                accessibilityLabel={option === 'all' ? '모든 습관 보기' : DAY_KIND_LABEL[option] + ' 습관 보기'}
                onPress={() => {
                  haptic.tap();
                  setKindFilter(option);
                }} />
            ))}
          </View>
          {kept.length ? (
            <>
              <Card style={styles.weekStrip}>
                <View style={styles.weekHead}>
                  <Txt variant="eyebrow" tone="muted" accessibilityRole="header">이번 주</Txt>
                  <Txt variant="smallStrong" tone="muted" tabular>{weeklyPct}%</Txt>
                </View>
                <View style={styles.weekBars}>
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
                        <View style={styles.barTrack}>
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
                          tone={isSelected ? 'accent' : isToday ? 'default' : 'faint'}
                          style={{ fontWeight: isToday || isSelected ? '700' : '500' }}>
                          {weekdayName(bar.date)}
                        </Txt>
                      </Pressable>
                    );
                  })}
                </View>

                {selectedBar ? (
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
                        {selectedBar.eligibleHabits.map(({ habit, met, log }) => (
                          <Chip
                            key={habit.id}
                            icon={met ? 'check' : undefined}
                            label={habit.name}
                            selected={met}
                            onPress={() => {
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

              {habits.length ? groupedHabits.map((group) => {
                const groupIds = new Set(group.items.map((habit) => habit.id));
                const hasOpen = group.items.some((habit) => !isSettledToday(habit));
                const runAction = hasTimeGroups && hasOpen ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${group.label} 루틴 실행`}
                    hitSlop={8}
                    onPress={() => {
                      haptic.tap();
                      setRunnerGroup(group.key);
                    }}
                    style={({ pressed }) => [styles.runGroupBtn, pressed && { backgroundColor: colors.surfaceMuted }]}>
                    <Icon name="play" size={12} color={colors.accentText} />
                    <Txt variant="smallStrong" tone="accent">루틴</Txt>
                  </Pressable>
                ) : undefined;
                return (
                  <SectionCard
                    key={group.key}
                    flush
                    title={hasTimeGroups ? group.label : undefined}
                    titleTone="faint"
                    action={runAction}>
                    {group.entries.map((entry, index) => {
                      const habit = entry.habit;
                      const info = habitMeta[habit.id];
                      const directParentId = entry.parent ?? (info?.after && info.after !== WAKE ? info.after : undefined);
                      const indented = !!entry.parent && groupIds.has(entry.parent);
                      return (
                        <HabitCard
                          key={habit.id} habit={habit} logs={details.get(habit.id)?.logs ?? NO_LOGS} stats={details.get(habit.id)?.stats}
                          meta={info} date={habitDateFor(habit)} focused={cursor.focusedId === habit.id}
                          isLast={index === group.entries.length - 1} sharedName={sharedNames.has(habit.id)}
                          parentName={directParentId ? habitNameById.get(directParentId) : undefined}
                          indented={indented} />
                      );
                    })}
                  </SectionCard>
                );
              }) : (
                <Card style={styles.quietEmpty}>
                  <Icon name={dayKind === 'rest' ? 'coffee' : 'calendar'} size={16} color={colors.textFaint} />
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
              title={`${DAY_KIND_LABEL[kindFilter === 'all' ? dayKind : kindFilter]} 습관 없음`}
              action={<Button label="전체 보기" kind="ghost" onPress={() => setKindFilter('all')} />} />
          )}
          {resting.length ? (
            <SectionCard flush title={restingTitle} titleTone="faint" count={resting.length}>
              <View style={styles.cardRows}>
                {resting.map((habit) => (
                  <Row
                    key={habit.id} icon={offByWeekday(habit) ? 'calendar' : dayKind === 'work' ? 'coffee' : 'briefcase'} label={habit.name}
                    detail={[
                      sharedNames.has(habit.id) ? startDateLabel(habit.start_date, Number(todayKey.slice(0, 4))) : '',
                      weekdaysLabel(habitMeta[habit.id]?.weekdays, prefs.startOfWeek),
                    ].filter(Boolean).join(' · ') || undefined}
                    trailing={<Icon name="chevron-right" size={16} color={colors.textFaint} />}
                    onPress={() => router.push({ pathname: '/habit/[id]', params: { id: habit.id } })} />
                ))}
              </View>
            </SectionCard>
          ) : null}
          {archived.length ? (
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
                <View style={styles.cardRows}>
                  {archived.map((habit) => (
                    <Row
                      key={habit.id} icon="archive" label={habit.name}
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
              ) : null}
            </SectionCard>
          ) : null}
        </ScrollView>
      )}

      <HabitAdjustSheet
        visible={!!kbdMenuHabit}
        onClose={() => setKbdMenuHabit(null)}
        habit={kbdMenuHabit}
        date={kbdMenuDate}
        todayLog={kbdMenuTodayLog}
      />

      <DayKindCalendarSheet visible={dayKindsOpen} onClose={() => setDayKindsOpen(false)} initial={nowDay} />

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        <Row icon="grid" label="한눈에 보기" onPress={() => fromMenu(() => router.push('/habit/overview'))} />
        <Row icon="star" label="습관 갤러리" onPress={() => fromMenu(() => router.push('/routines'))} />
        {placed.length > 1 ? <Row icon="sliders" label="순서 바꾸기" onPress={() => fromMenu(() => router.push('/habit-order'))} /> : null}
        {hasWakeRoutine || routineGroups.length ? (
          <>
            <Divider />
            <Txt variant="eyebrow" tone="muted" style={styles.menuHead}>루틴 실행</Txt>
          </>
        ) : null}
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
      </Sheet>

      <RoutineRunner
        key={activeRunKey ?? 'idle'}
        group={anchor ? (anchor === WAKE ? 'morning' : habitTimeGroup(anchor, (id) => habitMeta[id], new Set((data ?? []).map((habit) => habit.id)))) : runnerGroup}
        visible={runnerVisible}
        title={anchor === WAKE ? '기상 후 루틴' : anchor ? '이어지는 루틴' : runnerGroup ? ROUTINE_TITLES[runnerGroup] : '오늘의 루틴'}
        items={runnerItems}
        onClose={() => {
          closeRun(chainRun);
          setRunnerGroup(null);
          setLatchedRunKey(null);
          if (after || chainRun) router.setParams({ after: undefined, chainRun: undefined });
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  kindFilter: { flexDirection: 'row', gap: 6 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  runGroupBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28,
    paddingHorizontal: 8, borderRadius: radius.pill,
  },
  menuHead: { paddingTop: space.md, paddingBottom: space.xs },
  cardRows: { paddingHorizontal: space.lg },
  foldHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, minHeight: 40 },
  quietEmpty: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  unarchiveBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 10,
    borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth,
  },
  weekStrip: { gap: space.sm, paddingVertical: space.md },
  weekHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  weekBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  barCol: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4 },
  barTrack: { height: 38, justifyContent: 'flex-end', width: '100%', alignItems: 'center' },
  barFill: { width: 18, borderRadius: 5 },
  selectedDayHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dayChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
