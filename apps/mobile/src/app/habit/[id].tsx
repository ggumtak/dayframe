import { confirmCopy } from '@/components/confirmCopy';
import { stepCopy } from '@/features/habitSteps/copy';
import { HabitSteps } from '@/features/habitSteps/HabitSteps';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, type ScrollViewInstance, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { type DayMark, MonthCalendar } from '@/components/MonthCalendar';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import {
  Button, Card, Divider, EmptyState, Header, Icon, IconButton, Loading, Row, safeBack, Screen, SectionCard, Sheet, Txt,
} from '@/components/ui';
import { requireHabitDay, useHabitActions, useHabitDetails, useHabitLogs, useHabits, useHabitStats } from '@/data/habits';
import { HabitHistoryRetry } from '@/features/habits/HabitHistoryRetry';
import { copyHabitsToClipboard } from '@/features/clipboard/itemClipboard';
import { useDayTypeFreezes } from '@/features/dayType/useDayTypeFreezes';
import { checkInLabel, checkInMessage, habitDateLabel, nextCheckIn } from '@/features/habits/checkIn';
import { habitLook, startDateLabel } from '@/features/habits/display';
import { dayMet, dayTarget, logsByDate, periodProgress } from '@/features/habits/goal';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { HabitWeek, showHabitUndoToast } from '@/features/habits/HabitCard';
import { changeHabitGoal } from '@/features/habits/habitGoalChange';
import { type HabitLook, HabitLookPicker, QuoteField } from '@/features/habits/HabitLookPicker';
import {
  GoalFields, goalLabel, HabitSettingFolds, type HabitSettingPart, SettingFold, SettingLine, useHabitSettingWords,
} from '@/features/habits/HabitForm';
import { getHabitMetaMap, relinkUnarchivedHabit, setHabitMeta, useHabitMetaMap } from '@/features/habits/habitMeta';
import { Heatmap } from '@/features/habits/Heatmap';
import { habitPriority } from '@/features/habits/priority';
import { mergeQuotes } from '@/features/sync/bothTexts';
import { priorityShortcut, taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { maxDayCount } from '@/features/habits/todayList';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { useReminderOverrides } from '@/features/reminders/overrides';
import { saveHabitReminder } from '@/features/reminders/ReminderChips';
import { PracticeRow } from '@/features/growth/GrowthBridge';
import { useFocusPrefs } from '@/features/focus/prefs';
import type { LongBreakRule } from '@/features/routineRun/plan';
import { HabitAppRows } from '@/features/appLink/AppLink';
import { routineRunsAvailable, startSingleRoutineRun } from '@/features/routineRun/run';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { onBack } from '@/lib/back';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, logicalToday, type PlainDate, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import type { HabitCadence, HabitLog, HabitLogStatus, Priority } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { CARD_INSET, priorityTone, radius, space, type, useTheme } from '@/theme';

const RING_SIZE = 64;
const RING_STROKE = 4;
const RING_THIN = 1.5;

/** One compact stat column inside the top summary card. */
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statCell} accessible accessibilityLabel={`${label} ${value}`}>
      <Txt variant="heading" tabular>{value}</Txt>
      <Txt variant="meta" tone="faint">{label}</Txt>
    </View>
  );
}

/** Compact today check-in ring right inside the detail summary card. */
function DetailCheckInRing({
  priority,
  progress,
  target,
  done,
  label,
  onPress,
  onLongPress,
}: {
  priority: Priority;
  progress: number;
  target: number;
  done: boolean;
  label: string;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors } = useTheme();
  const tone = priorityTone(colors, priority);
  const r = (RING_SIZE - RING_STROKE) / 2;
  const thinR = (RING_SIZE - RING_THIN) / 2;
  const circ = 2 * Math.PI * r;
  const ratio = Math.min(1, progress / target);
  const half = RING_SIZE / 2;
  return (
    <Pressable
      accessibilityRole="checkbox"
      aria-checked={done || (progress > 0 ? 'mixed' : false)}
      accessibilityLabel={label}
      accessibilityHint="길게 누르면 기록을 조절하거나 건너뛸 수 있어요."
      hitSlop={6}
      delayLongPress={350}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.ringBtn, pressed && { opacity: 0.72 }]}>
      <Svg width={RING_SIZE} height={RING_SIZE} style={StyleSheet.absoluteFill}>
        {done || ratio === 0 ? (
          <Circle cx={half} cy={half} r={thinR} stroke={done ? tone.fill : tone.mark} strokeWidth={RING_THIN} fill={priority === 4 ? 'none' : done ? tone.fill : tone.soft} />
        ) : (
          <>
            <Circle cx={half} cy={half} r={r} stroke={colors.border} strokeWidth={RING_STROKE} fill={priority === 4 ? 'none' : tone.soft} />
            <Circle
              cx={half} cy={half} r={r} stroke={tone.fill} strokeWidth={RING_STROKE} fill="none" strokeLinecap="round"
              strokeDasharray={`${circ * ratio} ${circ}`} transform={`rotate(-90 ${half} ${half})`} />
          </>
        )}
      </Svg>
      {done ? (
        <Icon name="check" size={28} color={priority === 4 ? colors.accent : colors.onAccent} />
      ) : (
        <Icon name="plus" size={24} color={colors.textMuted} />
      )}
    </Pressable>
  );
}

/** One of two equal quiet buttons. It also holds the other's label, unseen, so both are as wide and go on two lines together. */
function Half({ label, beside, onPress }: { label: string; beside: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.half, { backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
      <Txt variant="bodyStrong" style={{ textAlign: 'center' }}>{label}</Txt>
      <View style={styles.beside}><Txt variant="bodyStrong">{beside}</Txt></View>
    </Pressable>
  );
}

const NO_LOGS: HabitLog[] = [];

export default function HabitDetail() {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const prefs = usePersonalPrefs();
  const isFocused = useScreenFocused();
  useScreenContext('habit-detail', isFocused);
  const { id, part } = useLocalSearchParams<{ id: string; part?: 'goal' | HabitSettingPart }>();
  const { data: habits, isLoading } = useHabits();
  useAssistantSource(isFocused, { screen: 'habitDetail', habitIds: [id], view: '습관 상세 · 제목과 아이콘 / 목표 / 반복 / 알림 / 기록' });
  const { data: logs } = useHabitLogs(id);
  const { data: stats } = useHabitStats(id);
  const habitMeta = useHabitMetaMap();
  const reminderOverrides = useReminderOverrides();
  const actions = useHabitActions();
  const habit = habits?.find((item) => item.id === id);
  // The page is today's record and what came before; 습관 설정 lies over it. A link can open it on one of its parts.
  // An archived habit has no such parts; what a link has to show there is 보관 해제, on the record.
  const [chosen, setSettingUp] = useState<boolean | null>(null);
  const settingUp = chosen ?? (!!part && !habit?.archived_at);
  const [name, setName] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  // The look being edited in the sheet; null while the sheet is closed.
  const [editing, setEditing] = useState<(HabitLook & { quote: string; from: string }) | null>(null);
  const [daySheetDate, setDaySheetDate] = useState<PlainDate | null>(null);
  const [shownMonth, setShownMonth] = useState<Temporal.PlainYearMonth | null>(null);
  const goalKey = habit ? `${habit.id}:${habit.cadence}:${habit.target_count}` : '';
  const [syncedGoalKey, setSyncedGoalKey] = useState(goalKey);
  const [draftCadence, setDraftCadence] = useState<HabitCadence>(habit?.cadence ?? 'daily');
  const [draftTarget, setDraftTarget] = useState<number>(habit?.target_count ?? 1);
  const [savingGoal, setSavingGoal] = useState(false);
  const mountedRef = useRef(true);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  if (habit && goalKey !== syncedGoalKey) {
    setSyncedGoalKey(goalKey);
    setDraftCadence(habit.cadence);
    setDraftTarget(habit.target_count);
    setSavingGoal(false);
  }

  const linked = chosen === null && (part === 'days' || part === 'run');
  const openSettings = (open: boolean) => {
    setSettingUp(open);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const leave = () => {
    if (settingUp && !linked) openSettings(false);
    else safeBack();
  };
  useEffect(() => (settingUp && !linked && isFocused ? onBack(() => {
    setSettingUp(false);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    return true;
  }) : undefined), [settingUp, linked, isFocused]);
  const settingWords = useHabitSettingWords(habitMeta[id] ?? {}, id);

  const zoneDay = useLogicalTodayKey(prefs.dayStartHour, habit?.timezone);
  const day = useMemo(
    () => (habit ? Temporal.PlainDate.from(zoneDay) : null),
    [habit, zoneDay],
  );
  const fallbackTodayIso = logicalToday(deviceTimeZone(), prefs.dayStartHour).toString();
  const singleHabitList = useMemo(() => (habit && !habit.archived_at ? [habit] : []), [habit]);
  const singleDetails = useHabitDetails(singleHabitList);
  useDayTypeFreezes(singleHabitList, singleDetails, day ? day.toString() : fallbackTodayIso);

  const byDate = useMemo(() => logsByDate(logs ?? []), [logs]);
  const activeMonth = shownMonth ?? (day ? day.toPlainYearMonth() : null);

  // Unified 5-state DayMark map matching Heatmap & HabitCard ('done' | 'partial' | 'skipped' | 'frozen' | 'missed').
  const { marks, frozenLogs, skippedLogs } = useMemo(() => {
    const map = new Map<string, DayMark>();
    const frozen: string[] = [];
    const skipped: string[] = [];
    const perDayTarget = habit?.cadence === 'daily' ? habit.target_count : 1;
    for (const log of logs ?? []) {
      if (log.status === 'frozen') {
        frozen.push(log.log_date);
        map.set(log.log_date, 'frozen');
      } else if (log.status === 'skipped') {
        skipped.push(log.log_date);
        map.set(log.log_date, 'skipped');
      } else if (log.count > 0) {
        map.set(log.log_date, log.count >= perDayTarget ? 'done' : 'partial');
      }
    }
    if (habit && day && activeMonth) {
      const todayIso = day.toString();
      const first = activeMonth.toPlainDate({ day: 1 });
      for (let d = 0; d < activeMonth.daysInMonth; d += 1) {
        const iso = first.add({ days: d }).toString();
        if (iso < habit.start_date || iso >= todayIso) continue;
        if (!map.has(iso)) map.set(iso, 'missed');
      }
    }
    return { marks: map, frozenLogs: frozen, skippedLogs: skipped };
  }, [logs, habit, day, activeMonth]);

  const perDay = habit?.cadence === 'daily' ? habit.target_count : 1;
  const isMultiDaily = !!habit && habit.cadence === 'daily' && habit.target_count > 1;

  const monthPrefix = activeMonth ? activeMonth.toString() + '-' : '';
  const monthFrozen = useMemo(
    () => (monthPrefix ? frozenLogs.filter((d) => d.startsWith(monthPrefix)).sort() : []),
    [frozenLogs, monthPrefix],
  );
  const monthSkipped = useMemo(
    () => (monthPrefix ? skippedLogs.filter((d) => d.startsWith(monthPrefix)).sort() : []),
    [skippedLogs, monthPrefix],
  );

  const setDayStatus = (date: PlainDate, nextStatus: HabitLogStatus | null, nextCount: number, message: string) => {
    if (!habit) return;
    const key = date.toString();
    const latest = requireHabitDay(habit, key);
    if (!latest) return;
    const prev = latest.todayLog;
    const prevStatus = prev?.status ?? null;
    const prevCount = prev?.count ?? 0;
    const written = { habitId: habit.id, date: key, status: nextStatus, count: nextCount };
    actions.setLog(written);
    showHabitUndoToast(message, () => {
      actions.setLog({ habitId: habit.id, date: key, status: prevStatus, count: prevCount });
    });
  };

  const toggle = (date: PlainDate) => {
    if (!habit || !day) return;
    const key = date.toString();
    const existing = byDate.get(key);
    const isMet = existing?.status === 'completed' && existing.count >= perDay;
    const label = habitDateLabel(key, day.toString());
    if (isMet) haptic.light();
    else haptic.success();
    setDayStatus(
      date,
      isMet ? null : 'completed',
      isMet ? 0 : perDay,
      `${label} 기록을 ${isMet ? '취소했어요.' : '남겼어요.'}`,
    );
  };

  const handleDaySelect = (date: PlainDate) => {
    if (isMultiDaily) {
      haptic.tap();
      setDaySheetDate(date);
      return;
    }
    toggle(date);
  };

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

  const openFocus = () => {
    if (!habit) return;
    if (routineRunsAvailable()) {
      if (startSingleRoutineRun(habit.id, longBreakRule)) haptic.success();
      return;
    }
    haptic.tap();
    router.navigate({
      pathname: '/focus',
      params: { habitId: habit.id, title: habit.name, autostart: '1', at: String(Date.now()) },
    });
  };

  const saveLook = () => {
    if (!habit || !editing) return;
    // The 응원 문구 another device wrote while this sheet was open stays beside this one.
    const quote = mergeQuotes(editing.from.trim(), editing.quote.trim(), getHabitMetaMap()[habit.id]?.quote?.trim() ?? '');
    setHabitMeta(habit.id, { emoji: editing.emoji, color: editing.color, quote: quote || undefined });
    haptic.success();
    setEditing(null);
  };

  const rename = () => {
    if (!habit) return;
    const next = (name ?? '').trim();
    if (next && next !== habit.name) actions.rename(habit.id, next);
    setName(null);
  };

  const removeHabit = () => {
    if (!habit) return;
    setConfirm(false);
    actions.remove(habit.id);
    safeBack();
  };

  const handleCadenceChange = (nextCadence: HabitCadence) => {
    if (!habit || savingGoal) return;
    const nextMax = nextCadence === 'weekly' ? 7 : Math.max(20, habit.target_count);
    setDraftCadence(nextCadence);
    setDraftTarget((current) => Math.max(1, Math.min(current, nextMax)));
  };

  const resetGoalDraft = () => {
    if (!habit || savingGoal) return;
    setDraftCadence(habit.cadence);
    setDraftTarget(habit.target_count);
  };

  const applyGoal = async () => {
    if (!habit || savingGoal) return;
    const targetHabit = habit;
    const nextCadence = draftCadence;
    const nextTarget = draftTarget;
    setSavingGoal(true);
    try {
      const result = await changeHabitGoal(targetHabit, { cadence: nextCadence, target_count: nextTarget });
      if (result.migrated) {
        haptic.success();
        sayDone(`‘${targetHabit.name}’ 목표를 ${nextCadence === 'daily' ? '매일' : '매주'} ${nextTarget}회로 바꿨어요.`);
        if (mountedRef.current) {
          router.replace({ pathname: '/habit/[id]', params: { id: result.id, part: 'goal' } });
        }
      } else if (mountedRef.current) {
        setDraftCadence(targetHabit.cadence);
        setDraftTarget(targetHabit.target_count);
        setSavingGoal(false);
      }
    } catch {
      haptic.warning();
      showToast(stepCopy.migration, { tone: 'error' });
      if (mountedRef.current) setSavingGoal(false);
    }
  };

  useKeyHandler(
    (event) => {
      if (event.editing || event.modal || !habit || !day) return false;
      const nextPriority = prefs.singleKeyShortcuts && priorityShortcut(event);
      if (nextPriority && !habit.archived_at) {
        if (!event.repeat) setHabitMeta(habit.id, { priority: nextPriority });
        return true;
      }
      // Not from 습관 설정, where today's record is out of sight.
      if (!settingUp && (matchesCombo(event, 'space') || matchesCombo(event, 'x'))) {
        if (!event.repeat) toggle(day);
        return true;
      }
      if (matchesCombo(event, 'e')) {
        if (!event.repeat) {
          haptic.tap();
          setName(habit.name);
        }
        return true;
      }
      if (matchesCombo(event, 'f')) {
        if (!habit.archived_at) {
          if (!event.repeat) openFocus();
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'delete')) {
        if (!event.repeat) {
          haptic.tap();
          setConfirm(true);
        }
        return true;
      }
      if (matchesCombo(event, 'escape') || matchesCombo(event, 'backspace')) {
        if (!event.repeat) leave();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused && !!habit && !savingGoal && name === null && editing === null && !confirm && daySheetDate === null },
  );

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) setConfirm(false);
        return true;
      }
      if (matchesCombo(event, 'enter')) {
        if (!event.repeat) {
          haptic.warning();
          removeHabit();
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && !!habit && confirm },
  );

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'mod+enter')) {
        if (!event.repeat) {
          if (name !== null) {
            if (name.trim()) rename();
          } else if (editing !== null) {
            saveLook();
          }
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && !!habit && (name !== null || editing !== null) },
  );

  if (isLoading || (savingGoal && !habit)) return <Screen><Loading /></Screen>;
  if (!habit || !day) {
    return (
      <Screen>
        <EmptyState
          icon="alert-circle" title="이미 삭제된 습관이에요." message="습관 목록에서 다시 확인해 주세요."
          action={<Button label="돌아가기" kind="secondary" onPress={safeBack} />} />
      </Screen>
    );
  }

  const todayIso = day.toString();
  const unit = habit.cadence === 'weekly' ? '주' : '일';
  const rate = stats?.completion_rate;
  const totalCompleted = stats?.completed_periods ?? (logs ?? []).filter((item) => dayMet(habit, item)).length;

  const todayLog = byDate.get(todayIso);
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const todayDone = dayMet(habit, todayLog);
  const weekly = habit.cadence === 'weekly';
  const todayProgress = periodProgress(habit, logs ?? [], todayIso, prefs.startOfWeek);
  const weeklyGoalMet = weekly && todayProgress >= habit.target_count;

  const checkInToday = () => {
    const latest = requireHabitDay(habit, todayIso);
    if (!latest) return;
    const { todayLog, todayCount, progress: todayProgress } = latest;
    if (isMultiDaily && dayMet(habit, todayLog)) {
      haptic.tap();
      setDaySheetDate(day);
      return;
    }
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    const next = nextCheckIn(habit, todayCount, todayProgress);
    if (next.reaches) haptic.success();
    else haptic.light();
    const written = { habitId: habit.id, date: todayIso, status: next.status, count: next.count };
    actions.setLog(written);
    showHabitUndoToast(checkInMessage(habit, todayProgress, next.count), () => {
      actions.setLog({ habitId: habit.id, date: todayIso, status: prevStatus, count: prevCount });
    });
  };

  const todayStatusHeadline = !logs ? '–' : todayDone
    ? '오늘 완료'
    : todayLog?.status === 'skipped'
      ? '오늘 건너뜀'
      : todayLog?.status === 'frozen'
        ? '오늘 쉬어감'
        : isMultiDaily
          ? `오늘 ${todayCount}/${habit.target_count}회`
          : weekly
            ? `이번 주 ${todayProgress}/${habit.target_count}회${weeklyGoalMet ? ' 달성' : ''}`
            : '오늘 기록 전';

  const goal = goalLabel(habit.cadence, habit.target_count);

  const meta = habitMeta[habit.id];
  const priority = habitPriority(meta);
  const look = habitLook(habit.name, meta);
  const openLook = () => setEditing({ emoji: meta?.emoji, color: meta?.color, quote: meta?.quote ?? '', from: meta?.quote ?? '' });
  const daySheetLog = daySheetDate ? byDate.get(daySheetDate.toString()) : undefined;
  const daySheetCount = daySheetLog?.status === 'completed' ? daySheetLog.count : 0;
  const daySheetExcused = daySheetLog?.status === 'skipped' || daySheetLog?.status === 'frozen';
  const daySheetLabel = daySheetDate ? habitDateLabel(daySheetDate.toString(), todayIso) : '오늘';

  const bumpDaySheet = (delta: -1 | 1) => {
    if (!daySheetDate) return;
    const latest = requireHabitDay(habit, daySheetDate.toString());
    if (!latest) return;
    const daySheetCount = latest.todayCount;
    // Protect 'skipped'/'frozen' from being accidentally cleared by tapping `-` at 0.
    if (delta < 0 && daySheetCount <= 0) return;
    const maxCount = maxDayCount(habit.target_count);
    const nextCount = Math.max(0, Math.min(maxCount, daySheetCount + delta));
    if (nextCount === daySheetCount) return;
    const prefix = daySheetLabel === '오늘' ? '' : `${daySheetLabel} `;
    if (nextCount === 0) {
      haptic.light();
      setDayStatus(daySheetDate, null, 0, `${daySheetLabel} 기록을 취소했어요.`);
      return;
    }
    if (nextCount >= habit.target_count && daySheetCount < habit.target_count) haptic.success();
    else haptic.light();
    setDayStatus(
      daySheetDate,
      'completed',
      nextCount,
      nextCount >= habit.target_count
        ? `${prefix}${nextCount}/${habit.target_count}회 기록했어요.`
        : `${prefix}${nextCount}/${habit.target_count}회로 조절했어요.`,
    );
  };

  const goalMax = draftCadence === 'weekly' ? 7 : Math.max(20, habit.target_count);
  const goalDirty = draftCadence !== habit.cadence || draftTarget !== habit.target_count;

  return (
    <Screen>
      <Header
        right={<AssistantButton />}
        wrapTitle={fontScale > 1.3}
        {...settingUp ? {
          title: '습관 설정', subtitle: habit.name, wrapDate: true, left: <IconButton name="arrow-left" label="뒤로" onPress={leave} />,
        } : {
          title: habit.name,
          titlePrefix: <PriorityMark priority={priority} />,
          titleLabel: taskA11yLabel(`${habit.name}, 이름 바꾸기`, priority),
          onTitlePress: () => {
            haptic.tap();
            setName(habit.name);
          },
          left: (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <IconButton name="arrow-left" label="뒤로" onPress={safeBack} />
            <Pressable accessibilityRole="button" accessibilityLabel="아이콘과 응원 문구 바꾸기" onPress={openLook} hitSlop={4}>
              <HabitAvatar name={habit.name} emoji={look.emoji} size={40} />
            </Pressable>
          </View>
          ),
        }} />
      <ScreenKeyboardAvoid scroll={scrollRef}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{
            padding: CARD_INSET,
            paddingTop: space.xs,
            gap: space.md,
            paddingBottom: insets.bottom + space.xxl,
          }}
          keyboardShouldPersistTaps="handled">
          <HabitHistoryRetry details={singleDetails} />
          {/* 습관 설정 only hides the record: a step being written there is still there when one comes back. */}
          <View style={settingUp ? styles.hidden : styles.page}>
            {!habit.archived_at ? <PracticeRow day={todayIso} target={{ kind: 'habit', id: habit.id }} /> : null}
            <SectionCard flush>
              {habit.archived_at ? (
                <View style={styles.hero}>
                  {meta?.quote ? <Txt variant="small" tone="muted">“{meta.quote}”</Txt> : null}
                  <Button
                    label="보관 해제" icon="rotate-ccw"
                    onPress={() => {
                      haptic.success();
                      const targetId = habit.id;
                      const targetName = habit.name;
                      const liveIds = new Set((habits ?? []).filter((item) => !item.archived_at).map((item) => item.id));
                      relinkUnarchivedHabit(targetId, liveIds);
                      actions.unarchive(targetId);
                      showToast(`‘${targetName}’ 습관 보관을 해제했어요.`, {
                        actionLabel: '실행 취소',
                        onAction: () => {
                          haptic.light();
                          actions.archive(targetId);
                        },
                      });
                      safeBack();
                    }} />
                </View>
              ) : (
                <View style={styles.hero}>
                  <View style={styles.heroRow}>
                    <View style={styles.heroText}>
                      <Txt variant="heading" tone={todayDone ? 'accent' : 'default'} tabular>{todayStatusHeadline}</Txt>
                      {rate !== null && rate !== undefined ? (
                        <Txt variant="small" tone="muted" tabular>달성률 {Math.round(rate * 100)}%</Txt>
                      ) : null}
                      {meta?.quote ? <Txt variant="small" tone="muted">“{meta.quote}”</Txt> : null}
                    </View>
                    <DetailCheckInRing priority={priority}
                      progress={todayCount}
                      target={dayTarget(habit)}
                      done={todayDone}
                      label={taskA11yLabel(checkInLabel(habit, todayDone, weeklyGoalMet), priority)}
                      onPress={checkInToday}
                      onLongPress={() => {
                        haptic.medium();
                        setDaySheetDate(day);
                      }}
                    />
                  </View>
                  {singleDetails.get(habit.id)?.logsMissing ? null : (
                    <HabitWeek
                      habit={habit} logs={logs ?? NO_LOGS} day={day} weekdays={meta?.weekdays} startOfWeek={prefs.startOfWeek}
                      onAdjustDay={(date) => setDaySheetDate(Temporal.PlainDate.from(date))} />
                  )}
                  <View style={styles.pair}>
                    <Half label="집중 시작" beside="오늘 기록 바꾸기" onPress={openFocus} />
                    <Half label="오늘 기록 바꾸기" beside="집중 시작" onPress={() => {
                      haptic.tap();
                      setDaySheetDate(day);
                    }} />
                  </View>
                </View>
              )}
              <View style={styles.inset}><HabitAppRows habitId={habit.id} /></View>
              <Divider inset={space.lg} />
              <SettingLine
                title="습관 설정" value={habit.archived_at ? goal : `${goal} · ${settingWords.summary}`} onPress={() => openSettings(true)} />
            </SectionCard>

            <Card><HabitSteps habit={habit} date={todayIso} full /></Card>

            <SectionCard flush>
              <View style={styles.record}>
                <View style={styles.statsRow}>
                  <Stat label="현재 연속" value={(stats?.current_streak ?? 0) + unit} />
                  <Stat label="최장 연속" value={(stats?.longest_streak ?? 0) + unit} />
                  <Stat label="총 완료" value={totalCompleted + unit} />
                </View>
                <Heatmap habit={habit} logs={logs ?? []} today={day} />
              </View>
              <SettingFold title="지난 기록 바꾸기" value={startDateLabel(habit.start_date, day.year)}>
                <View style={{ gap: space.sm }}>
                  <MonthCalendar
                    initial={day}
                    today={day}
                    marks={marks}
                    min={Temporal.PlainDate.from(habit.start_date)}
                    max={day}
                    onSelect={handleDaySelect}
                    onLongPress={(date) => setDaySheetDate(date)}
                    onMonthChange={setShownMonth}
                  />
                  {monthFrozen.length > 0 || monthSkipped.length > 0 ? (
                    <View style={{ gap: space.xs, paddingTop: space.xs }}>
                      <Divider />
                      <View style={styles.statusSummary}>
                        {monthFrozen.map((iso) => {
                          const parsed = Temporal.PlainDate.from(iso);
                          return (
                            <Pressable
                              key={'f:' + iso}
                              accessibilityRole="button"
                              accessibilityLabel={`${parsed.month}월 ${parsed.day}일 쉬어감, 눌러서 바꾸기`}
                              onPress={() => {
                                haptic.tap();
                                setDaySheetDate(parsed);
                              }}
                              style={[styles.statusTag, { borderColor: colors.border }]}>
                              <Icon name="pause" size={11} color={colors.textFaint} />
                              <Txt variant="meta" tone="muted" tabular>{parsed.month}/{parsed.day} 쉬어감</Txt>
                            </Pressable>
                          );
                        })}
                        {monthSkipped.map((iso) => {
                          const parsed = Temporal.PlainDate.from(iso);
                          return (
                            <Pressable
                              key={'s:' + iso}
                              accessibilityRole="button"
                              accessibilityLabel={`${parsed.month}월 ${parsed.day}일 건너뜀, 눌러서 바꾸기`}
                              onPress={() => {
                                haptic.tap();
                                setDaySheetDate(parsed);
                              }}
                              style={[styles.statusTag, { borderColor: colors.border, borderStyle: 'dashed' }]}>
                              <Icon name="minus" size={11} color={colors.textFaint} />
                              <Txt variant="meta" tone="muted" tabular>{parsed.month}/{parsed.day} 건너뜀</Txt>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              </SettingFold>
            </SectionCard>
          </View>

          {settingUp ? (
            <>
              {habit.archived_at ? null : (
                <SectionCard flush>
                  <SettingFold title="목표" value={goalLabel(draftCadence, draftTarget)} first startOpen={part === 'goal'} held={goalDirty || savingGoal}>
                    <GoalFields
                      cadence={draftCadence} target={draftTarget} max={goalMax} disabled={savingGoal}
                      onCadence={handleCadenceChange} onTarget={setDraftTarget} />
                    {goalDirty ? (
                      <View style={styles.goalActions}>
                        <Button label="취소" kind="secondary" disabled={savingGoal} onPress={resetGoalDraft} style={{ flex: 1 }} />
                        <Button label="적용" loading={savingGoal} onPress={applyGoal} style={{ flex: 1 }} />
                      </View>
                    ) : null}
                  </SettingFold>
                  <HabitSettingFolds
                    id={habit.id} name={habit.name} meta={meta ?? {}} cadence={draftCadence} target={draftTarget}
                    reminder={reminderOverrides.habits[habit.id]} startOpen={linked ? part : undefined}
                    onChange={(patch) => setHabitMeta(habit.id, patch)}
                    onReminder={(time) => saveHabitReminder(habit.id, time)} />
                </SectionCard>
              )}

              <SectionCard flush>
                <View style={styles.inset}>
                  <Row icon="smile" label="아이콘과 응원 문구" onPress={openLook} />
                  <Row
                    icon="copy" label="습관 복사" detail="다른 시간대·날에 붙여넣기" detailBelow
                    onPress={() => copyHabitsToClipboard([habit], getHabitMetaMap(), (hid) => reminderOverrides.habits[hid] ?? null)}
                  />
                  {habit.archived_at ? null : (
                    <Row
                      icon="archive" label="보관"
                      onPress={() => {
                        haptic.light();
                        const archivedId = habit.id;
                        const archivedName = habit.name;
                        const unarchive = actions.archive(archivedId);
                        showToast(`‘${archivedName}’ 습관을 보관했어요.`, {
                          actionLabel: '실행 취소',
                          onAction: () => {
                            haptic.light();
                            unarchive();
                          },
                        });
                        safeBack();
                      }} />
                  )}
                  <Row icon="trash-2" label="삭제" tone="danger" onPress={() => setConfirm(true)} />
                </View>
              </SectionCard>
            </>
          ) : null}
        </ScrollView>
      </ScreenKeyboardAvoid>

      <Sheet
        visible={daySheetDate !== null}
        onClose={() => setDaySheetDate(null)}
        title={daySheetDate ? `${daySheetDate.month}월 ${daySheetDate.day}일 기록` : undefined}>
        {daySheetDate ? (
          <View>
            <HabitSteps habit={habit} date={daySheetDate.toString()} dated checksOnly />
            {isMultiDaily ? (
              <View style={{ gap: space.sm, paddingBottom: space.sm }}>
                <View style={[styles.stepperBox, { backgroundColor: colors.surfaceMuted }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="기록 1회 줄이기"
                    accessibilityState={{ disabled: daySheetCount <= 0 }}
                    disabled={daySheetCount <= 0}
                    hitSlop={6}
                    onPress={() => bumpDaySheet(-1)}
                    style={({ pressed }) => [
                      styles.stepperBtn,
                      {
                        backgroundColor: colors.surface,
                        opacity: daySheetCount <= 0 ? 0.35 : pressed ? 0.7 : 1,
                      },
                    ]}>
                    <Icon name="minus" size={20} color={daySheetCount <= 0 ? colors.textFaint : colors.text} />
                  </Pressable>
                  <View style={{ alignItems: 'center', flex: 1, gap: 2 }}>
                    <Txt variant="title" tabular>{daySheetCount} / {habit.target_count}</Txt>
                    {daySheetExcused ? (
                      <Txt variant="caption" tone="muted">
                        {daySheetLog?.status === 'skipped' ? '건너뜀' : '쉬어감'}
                      </Txt>
                    ) : null}
                  </View>
                  <IconButton
                    name="plus"
                    label="기록 1회 늘리기"
                    onPress={() => bumpDaySheet(1)}
                    color={colors.text}
                    style={{ backgroundColor: colors.surface }}
                  />
                </View>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <Button
                    label="목표 채우기"
                    kind="secondary"
                    icon="check"
                    disabled={daySheetCount >= habit.target_count}
                    onPress={() => {
                      haptic.success();
                      const target = daySheetDate;
                      const label = daySheetLabel;
                      setDaySheetDate(null);
                      setDayStatus(target, 'completed', habit.target_count, `${label} 목표(${habit.target_count}회)를 채웠어요.`);
                    }}
                    style={{ flex: 1, minHeight: 42 }}
                  />
                  <Button
                    label="기록 지우기"
                    kind="secondary"
                    icon="rotate-ccw"
                    disabled={!daySheetLog}
                    onPress={() => {
                      haptic.light();
                      const target = daySheetDate;
                      const label = daySheetLabel;
                      setDaySheetDate(null);
                      setDayStatus(target, null, 0, `${label} 기록을 지웠어요.`);
                    }}
                    style={{ flex: 1, minHeight: 42 }}
                  />
                </View>
                <Divider style={{ marginTop: space.xs }} />
              </View>
            ) : (
              <Row
                icon="check-circle"
                label="완료로 기록"
                trailing={daySheetLog?.status === 'completed' && daySheetLog.count >= perDay ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
                onPress={() => {
                  haptic.success();
                  const target = daySheetDate;
                  const label = daySheetLabel;
                  setDaySheetDate(null);
                  setDayStatus(target, 'completed', perDay, `${label} 완료로 기록했어요.`);
                }}
              />
            )}
            <Row
              icon="pause-circle"
              label="쉬어가기"
              detail="연속 기록·달성률 모두 유지" detailBelow
              trailing={daySheetLog?.status === 'frozen' ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
              onPress={() => {
                haptic.tap();
                const target = daySheetDate;
                const label = daySheetLabel;
                setDaySheetDate(null);
                setDayStatus(target, 'frozen', 0, `${label} 쉬어가기로 표시했어요.`);
              }}
            />
            <Row
              icon="skip-forward"
              label="건너뛰기"
              detail="달성률 제외 · 연속 기록은 초기화" detailBelow
              trailing={daySheetLog?.status === 'skipped' ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
              onPress={() => {
                haptic.tap();
                const target = daySheetDate;
                const label = daySheetLabel;
                setDaySheetDate(null);
                setDayStatus(target, 'skipped', 0, `${label} 건너뛰었어요.`);
              }}
            />
            {!isMultiDaily && daySheetLog ? (
              <Row
                icon="rotate-ccw"
                label="기록 취소"
                onPress={() => {
                  haptic.light();
                  const target = daySheetDate;
                  const label = daySheetLabel;
                  setDaySheetDate(null);
                  setDayStatus(target, null, 0, `${label} 기록을 취소했어요.`);
                }}
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={name !== null} onClose={() => setName(null)} title="습관 이름 바꾸기">
        <View style={{ gap: space.md }}>
          <TextInput
            value={name ?? ''} onChangeText={setName} autoFocus maxLength={120} returnKeyType="done" onSubmitEditing={rename}
            placeholder="습관 이름" placeholderTextColor={colors.textFaint} accessibilityLabel="새 이름"
            style={[type.body, { minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: space.md }]} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="취소" kind="secondary" onPress={() => setName(null)} style={{ flex: 1 }} />
            <Button label="저장" onPress={rename} disabled={!(name ?? '').trim()} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>

      <Sheet visible={editing !== null} onClose={() => setEditing(null)} title="아이콘과 응원 문구">
        {editing ? (
          <View style={{ gap: space.lg }}>
            <HabitLookPicker name={habit.name} look={editing} onChange={(look) => setEditing({ ...editing, ...look })} />
            <QuoteField value={editing.quote} onChange={(quote) => setEditing({ ...editing, quote })} />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label="취소" kind="secondary" onPress={() => setEditing(null)} style={{ flex: 1 }} />
              <Button label="저장" onPress={saveLook} style={{ flex: 1 }} />
            </View>
          </View>
        ) : null}
      </Sheet>

      <ConfirmSheet
        visible={confirm}
        title="습관을 삭제할까요?"
        message={confirmCopy.habitWarning}
        confirmLabel="삭제"
        confirmKind="danger"
        onConfirm={removeHabit}
        onClose={() => setConfirm(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.md },
  hidden: { display: 'none' },
  hero: { gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.md },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  half: {
    flexGrow: 1, minHeight: 52, paddingHorizontal: space.xs, paddingVertical: space.sm, borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center',
  },
  beside: { height: 0, overflow: 'hidden', opacity: 0 },
  inset: { paddingHorizontal: space.lg },
  record: { gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  heroText: { flex: 1, minWidth: 0, gap: 2 },
  ringBtn: { width: RING_SIZE, height: RING_SIZE, alignItems: 'center', justifyContent: 'center' },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  statCell: { flexGrow: 1, gap: 2 },
  statusSummary: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: space.xs },
  statusTag: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth,
  },
  stepperBox: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    borderRadius: radius.md, padding: space.sm,
  },
  stepperBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
  },
  goalActions: { flexDirection: 'row', gap: space.md },
});
