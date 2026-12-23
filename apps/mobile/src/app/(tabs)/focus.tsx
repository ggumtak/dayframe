import { MeditationPanel, ModePicker, useMeditationTab } from '@/features/meditation/Meditation';
import { useTaskKinds } from '@/features/tasks/useTaskKinds';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler, Keyboard, Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, type TextStyle, TextInput,
  useWindowDimensions, View,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { Checkbox } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import {
  Button, Card, Chip, Divider, Header, Icon, IconButton, ProgressBar, Row, Screen, SectionCard, Segmented, SelectBox, Sheet, Txt,
} from '@/components/ui';
import { useDeleteFocus, useFocusSessions } from '@/data/focus';
import { periodProgress, requireHabitDay, useHabitActions, useHabitLogs, useHabits } from '@/data/habits';
import { HabitHistoryRetry } from '@/features/habits/HabitHistoryRetry';
import { bySchedule, useSubtaskProgress, useTaskIndex } from '@/data/tasks';
import { BreakIdeasCard, BreakIdeasSheet } from '@/features/breakIdeas/BreakIdeas';
import { resolveHabitFocusLaunch, resolveTaskFocusLaunch } from '@/features/focus/focusLaunch';
import { FocusBreakdown, useFocusRecordName } from '@/features/focus/FocusBreakdown';
import { FocusStarter } from '@/features/focus/FocusStarter';
import { focusBreakdown } from '@/features/focus/breakdown';
import { MinuteControl } from '@/features/focus/MinuteControl';
import { MIN_RECORD_SECONDS } from '@/features/focus/model';
import {
  clampInt, FOCUS_LIMITS, type FocusMode, setFocusPrefs, useFocusPrefs, weeklyFocusStats,
} from '@/features/focus/prefs';
import { PracticeRow } from '@/features/growth/GrowthBridge';
import { taskPomos } from '@/features/tasks/taskPomo';
import { pomoCopy } from '@/features/tasks/taskPomoCopy';
import { computeFocusClock, useFocusClock, useFocusStatus } from '@/features/focus/runtime';
import { focusSetCount } from '@/features/focus/setCount';
import { SET_COUNTS } from '@/features/focus/setCountModel';
import { checkInLabel, checkInMessage, nextCheckIn } from '@/features/habits/checkIn';
import { dayMet, logsByDate } from '@/features/habits/goal';
import { showHabitUndoToast } from '@/features/habits/HabitCard';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { KEY_PRIORITY, matchesCombo, useAddShortcut, useKeyHandler, useListCursor, useScreenContext, useScreenFocused, viewStep } from '@/features/keyboard';
import { QuickAddHeaderButton, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { getHabitProgressToday, habitPlannedTotalSets } from '@/features/routineRun/pomodoroProgress';
import { RoutineBar } from '@/features/routineRun/RoutineBar';
import type { TimeFormat } from '@/features/settings/prefs';
import { FOCUS_GOAL_OPTIONS } from '@/features/settings/labels';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceSheet, ToggleRow } from '@/features/settings/SettingsKit';
import { toggleSelectAll, toggleSelected } from '@/features/tasks/batchUndo';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import {
  dueBucket, formatDuration, formatDurationMinutes, formatMinutes, formatTime, logicalDateForInstant, logicalToday, Temporal,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import { sayDone } from '@/lib/say';
import type { FocusSession, Habit, Task } from '@/lib/shared';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

const SIZE = 248;
const STROKE = 7;
const DIAL_CENTER = SIZE / 2;
const TICK_RADIUS = DIAL_CENTER - 17;
const TICK_SPACING = 2 * Math.PI * TICK_RADIUS / 60;
const DIAL_RADIUS = (SIZE - STROKE) / 2;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS;
const HABIT_RING_SIZE = 32;
const HABIT_RING_STROKE = 2.6;
const HABIT_RING_THIN = 1.5;
const FOCUS_MODES: readonly FocusMode[] = ['pomodoro', 'timer', 'stopwatch'];
const EMPTY_TASKS: Task[] = [];
const EMPTY_HABITS: Habit[] = [];
const EMPTY_PICKER_ITEMS: PickerItem[] = [];

type PickerItem =
  | { key: string; kind: 'task'; task: Task }
  | { key: string; kind: 'habit'; habit: Habit };

const pickerItemKey = (item: PickerItem) => item.key;

const pomoPresets = [
  { label: '15분', focus: 15, rest: 3, longRest: 10 },
  { label: '25분', focus: 25, rest: 5, longRest: 15 },
  { label: '30분', focus: 30, rest: 5, longRest: 15 },
  { label: '50분', focus: 50, rest: 10, longRest: 30 },
] as const;

const timerPresets = [10, 15, 25, 30, 45, 60, 90] as const;
const isPomoPreset = (preset: typeof pomoPresets[number], minutes: number, prefs: { shortBreakMinutes: number; longBreakMinutes: number }) =>
  minutes === preset.focus && prefs.shortBreakMinutes === preset.rest && prefs.longBreakMinutes === preset.longRest;
const roundChoices = [2, 3, 4, 6] as const;

const sessionSeconds = (session: FocusSession) =>
  (session.ended_at ? (new Date(session.ended_at).getTime() - new Date(session.started_at).getTime()) / 1000 : 0);
/** Stopped within a minute of starting: kept out of the lists so an accidental tap leaves no trace. */
const isFalseStart = (session: FocusSession) => session.status === 'cancelled' && sessionSeconds(session) < MIN_RECORD_SECONDS;

function formatSessionTimeRange(
  startedAt: string,
  endedAt: string | null,
  timeZone: string,
  timeFormat: TimeFormat,
): string {
  const start = Temporal.Instant.from(startedAt).toZonedDateTimeISO(timeZone);
  const startStr = formatTime(start.hour * 60 + start.minute, timeFormat);
  const datePrefix = `${start.month}월 ${start.day}일 `;
  if (!endedAt) return datePrefix + startStr;
  const end = Temporal.Instant.from(endedAt).toZonedDateTimeISO(timeZone);
  const endMins = end.hour * 60 + end.minute;
  const samePeriod12h = timeFormat === '12h' && (start.hour < 12) === (end.hour < 12);
  const endStr = samePeriod12h
    ? `${end.hour % 12 === 0 ? 12 : end.hour % 12}:${String(end.minute).padStart(2, '0')}`
    : formatTime(endMins, timeFormat);
  return `${datePrefix}${startStr}–${endStr}`;
}

/** Leaf 1-second dial so the surrounding 1,600-line Focus screen does not re-render every second. */
const FocusTimerDial = memo(function FocusTimerDial({
  canConfigure,
  onOpenConfig,
  running,
  isPaused,
  isRunningStopwatch,
  onBreak,
  isLongBreak,
  targetName,
}: {
  canConfigure: boolean;
  onOpenConfig: () => void;
  running: boolean;
  isPaused: boolean;
  isRunningStopwatch: boolean;
  onBreak: boolean;
  isLongBreak: boolean;
  targetName: string | undefined;
}) {
  const { colors } = useTheme();
  const { shown, ratio } = useFocusClock();
  const ringColor = isPaused ? colors.accentRamp[1] : colors.accent;
  const showProgress = ratio > 0.002;
  const tipAngle = ratio * 2 * Math.PI - Math.PI / 2;
  const tipX = SIZE / 2 + DIAL_RADIUS * Math.cos(tipAngle);
  const tipY = SIZE / 2 + DIAL_RADIUS * Math.sin(tipAngle);

  return (
    <Pressable
      disabled={!canConfigure}
      accessibilityRole={canConfigure ? 'button' : 'timer'}
      accessibilityHint={canConfigure ? '시간 설정 열기' : undefined}
      accessibilityLabel={running || onBreak
        ? `${onBreak ? '휴식' : isRunningStopwatch ? '스톱워치' : '집중'} ${formatDuration(shown)}`
        : `타이머 ${formatDuration(shown)}`}
      onPress={() => {
        if (!canConfigure) return;
        haptic.tap();
        onOpenConfig();
      }}
      style={({ pressed }) => ({
        width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center', marginTop: space.xs,
        opacity: canConfigure && pressed ? 0.75 : 1,
      })}>
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={DIAL_CENTER} cy={DIAL_CENTER} r={DIAL_RADIUS} stroke={colors.border} strokeWidth={STROKE} fill={colors.surface} />
        <Circle cx={DIAL_CENTER} cy={DIAL_CENTER} r={TICK_RADIUS} stroke={colors.border} strokeWidth={4}
          strokeDasharray={`1.5 ${TICK_SPACING - 1.5}`} fill="none" />
        <Circle cx={DIAL_CENTER} cy={DIAL_CENTER} r={TICK_RADIUS} stroke={colors.control} strokeWidth={8}
          strokeDasharray={`2 ${TICK_SPACING * 5 - 2}`} fill="none" />
        {!showProgress ? <Circle cx={DIAL_CENTER} cy={STROKE / 2 + 1} r={STROKE / 2 + 1} fill={colors.accent} /> : null}
        {showProgress ? (
          <Circle
            cx={SIZE / 2} cy={SIZE / 2} r={DIAL_RADIUS} stroke={ringColor} strokeWidth={STROKE} fill="none" strokeLinecap="round"
            strokeDasharray={`${DIAL_CIRCUMFERENCE * ratio} ${DIAL_CIRCUMFERENCE}`} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
        ) : null}
        {(running || onBreak) && showProgress ? (
          <Circle cx={tipX} cy={tipY} r={STROKE * 0.65} fill={ringColor} stroke={colors.surface} strokeWidth={2.5} />
        ) : null}
      </Svg>
      {running || onBreak ? (
        <Txt variant="eyebrow" tone={isPaused || onBreak ? 'default' : 'muted'} style={{ marginBottom: 6 }}>
          {isPaused ? '일시정지'
            : running ? (isRunningStopwatch ? '측정 중' : '집중 중')
              : isLongBreak ? '긴 휴식' : '휴식'}
        </Txt>
      ) : null}
      <Txt
        variant="display" numberOfLines={1} adjustsFontSizeToFit tabular
        maxFontSizeMultiplier={1.1}
        style={{ fontSize: shown >= 3600 ? 38 : 54, lineHeight: 64, letterSpacing: -1, maxWidth: SIZE - 60 }}>
        {formatDuration(shown)}
      </Txt>
      {targetName ? (
        <Txt variant="small" tone="muted" numberOfLines={1} style={{ maxWidth: SIZE - 92, marginTop: 4 }}>{targetName}</Txt>
      ) : canConfigure ? (
        <View style={styles.dialEdit}>
          <Icon name="edit-2" size={12} color={colors.accentText} />
          <Txt variant="metaStrong" tone="accent">시간 설정</Txt>
        </View>
      ) : null}
    </Pressable>
  );
});

/** Leaf -5m/+5m chip bar isolated so `remaining > 300` updates never re-render the parent Focus screen. */
const FocusAdjustChips = memo(function FocusAdjustChips({
  onShorten,
  onExtend,
}: {
  onShorten: () => void;
  onExtend: () => void;
}) {
  const { remaining, plannedSeconds } = useFocusClock();
  const canShorten = remaining > 300 && plannedSeconds - 300 >= MIN_RECORD_SECONDS;
  return (
    <View style={styles.quickChipRow}>
      {canShorten ? (
        <Chip
          label="-5분"
          accessibilityLabel="집중 시간 5분 줄이기"
          onPress={onShorten} />
      ) : null}
      <Chip
        label="+5분"
        accessibilityLabel="집중 시간 5분 연장"
        onPress={onExtend} />
    </View>
  );
});

function ConfirmCompleteFocusSheet({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const { netSeconds, plannedSeconds } = useFocusClock();
  return (
    <ConfirmSheet
      visible
      title="집중을 지금 완료할까요?"
      message={netSeconds < MIN_RECORD_SECONDS
        ? '1분 미만 집중은 기록되지 않고 종료됩니다.'
        : `목표 ${formatMinutes(plannedSeconds)} 중 ${formatMinutes(netSeconds)}만 지났습니다.`}
      confirmLabel="완료"
      cancelLabel="계속 집중"
      confirmKind="primary"
      icon="check"
      onConfirm={onConfirm}
      onClose={onClose} />
  );
}

function ConfirmCancelFocusSheet({ onSaveComplete, onDiscard, onClose }: {
  onSaveComplete: () => void; onDiscard: () => void; onClose: () => void;
}) {
  const { netSeconds } = useFocusClock();
  return (
    <Sheet visible onClose={onClose} title="집중 취소">
      <View style={{ gap: space.sm }}>
        <Txt tone="muted" style={{ marginBottom: space.sm }}>
          {`${formatMinutes(netSeconds)} 기록이 저장되지 않습니다.`}
        </Txt>
        <Button label="저장 후 완료" icon="check" onPress={onSaveComplete} />
        <Button label="기록 삭제" kind="danger" icon="trash-2" onPress={onDiscard} />
        <Button label="계속 집중" kind="secondary" onPress={onClose} />
      </View>
    </Sheet>
  );
}

/** One dot per 뽀모도로 set, filled up to the last finished one. */
function SetDots({ done, total }: { done: number; total: number }) {
  const { colors } = useTheme();
  return (
    <View style={styles.dotsWrap}>
      {Array.from({ length: total }, (_, index) => (
        <View key={index} style={[styles.roundDot, { backgroundColor: index < done ? colors.accent : colors.border }]} />
      ))}
    </View>
  );
}

/** Linked Habit card mirroring the linked Task card: round habit ring for quick check-in and progress bar. */
const LinkedHabitCard = memo(function LinkedHabitCard({ habit, dayStartHour }: { habit: Habit; dayStartHour: number }) {
  const { colors } = useTheme();
  const { data: logs, isError, isPaused } = useHabitLogs(habit.id);
  const habitActions = useHabitActions();
  const { startOfWeek } = usePersonalPrefs();
  const date = logicalToday(habit.timezone, dayStartHour).toString();
  const resolvedLogs = logs ?? [];
  const byDate = logsByDate(resolvedLogs);
  const todayLog = byDate.get(date);
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const progress = periodProgress(habit, resolvedLogs, date, startOfWeek);
  const done = dayMet(habit, todayLog);
  const weekly = habit.cadence === 'weekly';
  const weeklyGoalMet = weekly && progress >= habit.target_count;
  const targetCount = Math.max(1, habit.target_count);
  const ratio = Math.min(1, progress / targetCount);

  const ringR = (HABIT_RING_SIZE - HABIT_RING_STROKE) / 2;
  const thinR = (HABIT_RING_SIZE - HABIT_RING_THIN) / 2;
  const ringCirc = 2 * Math.PI * ringR;

  const progressText = weekly
    ? `이번 주 ${progress}/${habit.target_count}회${weeklyGoalMet ? ' · 목표 달성' : ''}`
    : habit.target_count > 1
      ? `오늘 ${todayCount}/${habit.target_count}회${done ? ' · 목표 달성' : ''}`
      : (done ? '오늘 완료' : '오늘 기록 전');

  const handleCheckIn = () => {
    const latest = requireHabitDay(habit, date);
    if (!latest) return;
    const { todayLog, todayCount, progress } = latest;
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    const next = nextCheckIn(habit, todayCount, progress);
    if (next.reaches) haptic.success();
    else haptic.light();
    habitActions.setLog({ habitId: habit.id, date, status: next.status, count: next.count });
    showHabitUndoToast(checkInMessage(habit, progress, next.count), () => {
      habitActions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
    });
  };

  return (
    <Card style={{ alignSelf: 'stretch', gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
          accessibilityLabel={checkInLabel(habit, done, weeklyGoalMet)}
          hitSlop={8}
          onPress={handleCheckIn}
          style={({ pressed }) => [styles.habitRingBtn, pressed && { opacity: 0.7 }]}>
          <Svg width={HABIT_RING_SIZE} height={HABIT_RING_SIZE} style={StyleSheet.absoluteFill}>
            {done || ratio === 0 ? (
              <Circle
                cx={HABIT_RING_SIZE / 2}
                cy={HABIT_RING_SIZE / 2}
                r={thinR}
                stroke={done ? colors.accent : colors.control}
                strokeWidth={HABIT_RING_THIN}
                fill="none"
              />
            ) : (
              <>
                <Circle
                  cx={HABIT_RING_SIZE / 2}
                  cy={HABIT_RING_SIZE / 2}
                  r={ringR}
                  stroke={colors.border}
                  strokeWidth={HABIT_RING_STROKE}
                  fill="none"
                />
                <Circle
                  cx={HABIT_RING_SIZE / 2}
                  cy={HABIT_RING_SIZE / 2}
                  r={ringR}
                  stroke={colors.accent}
                  strokeWidth={HABIT_RING_STROKE}
                  fill="none"
                  strokeLinecap="round"
                  strokeDasharray={`${ringCirc * ratio} ${ringCirc}`}
                  transform={`rotate(-90 ${HABIT_RING_SIZE / 2} ${HABIT_RING_SIZE / 2})`}
                />
              </>
            )}
          </Svg>
          <Icon
            name={done ? 'check' : 'plus'}
            size={done ? 16 : 14}
            color={done ? colors.accent : colors.textMuted}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={habit.name + ' 자세히 보기'}
          onPress={() => router.push({ pathname: '/habit/[id]', params: { id: habit.id } })}
          style={({ pressed }) => [{ flex: 1, gap: 2 }, pressed && { opacity: 0.7 }]}>
          <Txt variant="bodyStrong" numberOfLines={1}>{habit.name}</Txt>
          <Txt variant="caption" tone={done || weeklyGoalMet ? 'accent' : 'muted'} tabular>
            {logs ? progressText : '–'}
          </Txt>
        </Pressable>
        <Icon name="chevron-right" size={16} color={colors.textFaint} />
      </View>
      {logs && habit.target_count > 1 ? <ProgressBar value={ratio} height={3} /> : null}
      {isError || (isPaused && !logs) ? <HabitHistoryRetry details={new Map([[habit.id, { logsFailed: true }]])} /> : null}
    </Card>
  );
});

export default function Focus() {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const isFocused = useScreenFocused();
  useScreenContext('focus', isFocused);
  const params = useLocalSearchParams<{ taskId?: string; habitId?: string; duration?: string; autostart?: string; at?: string }>();
  const { data: sessions } = useFocusSessions();
  const { data: habits } = useHabits();
  const { tasks: allTasks, byId, children } = useTaskIndex();
  const { focusable } = useTaskKinds();
  const tasks = useMemo(() => allTasks.filter(t => focusable.has(t.id)),
    [allTasks, focusable]);
  const { completedChildren } = useSubtaskProgress();
  const deleteFocus = useDeleteFocus();
  const flow = useTaskFlow();
  const savedPrefs = useFocusPrefs();
  const setCount = focusSetCount.useValue();
  const personalPrefs = usePersonalPrefs();

  const status = useFocusStatus();
  const {
    running, isPaused, isRunningStopwatch, rest, onBreak, target, activeTarget, durationOverride, effectiveMinutes,
    day, timeZone, todayStats, pomodoroRoundsToday, targetName, pickTargetPending, clearPickTargetPending, nameOf,
    setTarget, setDurationOverride, targetMode, setTargetMode, start, startFor, togglePause, extendFiveMin, shortenFiveMin, extendBreak, stop,
    endRest, plan, skipPlan, runningSet, countedSets,
  } = status;
  const prefs = targetMode ? { ...savedPrefs, mode: targetMode } : savedPrefs;
  const pickMode = (mode: FocusMode) => {
    if (target) setTargetMode(target.id, null);
    setFocusPrefs({ mode });
  };

  const meditation = useMeditationTab();
  const meditating = !running && !onBreak && (!!meditation.live || meditation.selected);
  useAssistantSource(isFocused, { screen: 'focus', view: meditating ? 'meditation' : running ? status.activeMode : prefs.mode,
    taskIds: activeTarget?.kind === 'task' ? [activeTarget.id] : [], habitIds: activeTarget?.kind === 'habit' ? [activeTarget.id] : [] });
  const [picking, setPicking] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [configuring, setConfiguring] = useState(false);
  const [choosingGoal, setChoosingGoal] = useState(false);
  const [editingBreakIdeas, setEditingBreakIdeas] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Closes the ⋯ menu, then does what its row says. */
  const fromMenu = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const [confirmCancelSessionId, setConfirmCancelSessionId] = useState<string | null>(null);
  const [confirmCompleteSessionId, setConfirmCompleteSessionId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [inspectedBarDate, setInspectedBarDate] = useState<string | null>(null);
  const [historyRange, setHistoryRange] = useState<'week' | 'month'>('week');
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [pickedRecord, setPickedRecord] = useState<FocusSession | null>(null);
  const [confirmRecordDelete, setConfirmRecordDelete] = useState<FocusSession | null>(null);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string> | null>(null);
  const [confirmBatchRecordDelete, setConfirmBatchRecordDelete] = useState(false);
  const selectingRecords = selectedRecordIds !== null;

  useFocusEffect(useCallback(() => {
    if (!selectingRecords) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedRecordIds(null);
      return true;
    });
    return () => back.remove();
  }, [selectingRecords]));
  useFocusEffect(useCallback(() => () => setSelectedRecordIds(null), []));
  /**
   * The linked task just checked off here: it stays on screen as done, with 다른 할 일 연결, instead of the tab
   * jumping away.
   */
  const [doneLink, setDoneLink] = useState<{ task: Task } | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const pickerScrollRef = useRef<ScrollViewInstance>(null);
  useTabScrollTop('focus', scrollRef);
  const confirmCancel = !!running && confirmCancelSessionId === running.id;
  const confirmComplete = !!running && confirmCompleteSessionId === running.id;

  const pickerOpen = picking || (isFocused && pickTargetPending);
  const openConfig = useCallback(() => setConfiguring(true), []);
  const configSheetMaxHeight = Math.max(240, Math.round(windowHeight * 0.64));
  const pickerListMaxHeight = Math.max(200, Math.round(windowHeight * 0.48));

  // Arriving from a task or habit attaches it (honoring configured timer duration or Pomodoro settings & remaining sets).
  const link = [
    params.taskId ? 'task:' + params.taskId : params.habitId ? 'habit:' + params.habitId : '',
    params.duration ?? '',
    params.autostart ?? '',
    params.at ?? '',
  ].join('@');
  const appliedLinkRef = useRef('@@@');
  useEffect(() => {
    if (link === appliedLinkRef.current) return;
    appliedLinkRef.current = link;
    if (!params.taskId && !params.habitId && !params.duration && !params.autostart) return;
    const autoStart = params.autostart === '1' || params.autostart === 'true';
    const paramMins = params.duration ? Number(params.duration) : null;
    const validParamMins = paramMins !== null && Number.isFinite(paramMins) && paramMins > 0 ? paramMins : null;

    if (params.habitId) {
      const habit = habits?.find((item) => item.id === params.habitId);
      const info = getHabitMetaMap()[params.habitId];
      const todayDate = logicalToday(habit?.timezone ?? timeZone, personalPrefs.dayStartHour).toString();
      const totalSets = habitPlannedTotalSets(info?.pomodoro);
      const completed = getHabitProgressToday(todayDate, params.habitId, totalSets)?.completedSets ?? 0;
      const launch = resolveHabitFocusLaunch(info, completed);
      const fallbackLaunch = launch.minutes === null && validParamMins !== null
        ? { mode: 'timer' as FocusMode, minutes: validParamMins }
        : { mode: launch.mode, minutes: launch.minutes };
      startFor({
        habitId: params.habitId,
        title: habit?.name,
        mode: fallbackLaunch.mode,
        minutes: fallbackLaunch.minutes,
        shortBreakMinutes: launch.shortBreakMinutes,
        targetRounds: launch.remainingSets,
        totalRounds: launch.totalSets,
        autoStart,
      });
      if (autoStart && launch.resumedFromSets > 0 && launch.remainingSets !== null && launch.totalSets !== null) {
        const label = habit?.name ? `‘${habit.name}’ ` : '';
        showToast(`${label}남은 ${launch.remainingSets}세트 이어서 집중해요 (${launch.resumedFromSets}/${launch.totalSets}세트 완료).`, { why: 'blocked' });
      }
      return;
    }

    const linkedTaskObj = params.taskId ? byId.get(params.taskId) : undefined;
    const taskLaunch = resolveTaskFocusLaunch({ duration_minutes: validParamMins ?? linkedTaskObj?.duration_minutes ?? null },
      validParamMins === null && !!params.taskId && !!taskPomos.get()[params.taskId]);
    startFor({
      taskId: params.taskId ?? null,
      title: linkedTaskObj?.title,
      mode: taskLaunch.mode,
      minutes: taskLaunch.minutes,
      autoStart,
    });
  }, [byId, habits, link, params.taskId, params.habitId, params.duration, params.autostart, personalPrefs.dayStartHour, startFor, timeZone]);

  const weekly = useMemo(
    () => weeklyFocusStats(sessions ?? [], day, timeZone, personalPrefs.dayStartHour),
    [sessions, day, timeZone, personalPrefs.dayStartHour],
  );

  const weekFirst = useMemo(() => day.subtract({ days: 6 }), [day]);
  const monthFirst = useMemo(() => day.with({ day: 1 }), [day]);
  const month = useMemo(() => (historyOpen && historyRange === 'month'
    ? focusBreakdown(sessions ?? [], monthFirst, day, timeZone, personalPrefs.dayStartHour, () => '') : null),
  [historyOpen, historyRange, sessions, monthFirst, day, timeZone, personalPrefs.dayStartHour]);
  const nameFor = useFocusRecordName(historyOpen, Temporal.PlainDate.compare(weekFirst, monthFirst) < 0 ? weekFirst : monthFirst,
    personalPrefs.dayStartHour, nameOf);

  const requestCancel = () => {
    if (!running) return;
    const { netSeconds: currentNet } = computeFocusClock(status, Date.now());
    if (currentNet >= MIN_RECORD_SECONDS) {
      haptic.warning();
      setConfirmCancelSessionId(running.id);
    } else {
      stop('cancelled');
    }
  };

  const requestComplete = () => {
    if (!running) return;
    // Safety guard when < 50% elapsed on timed sessions so users never accidentally end a round early.
    const { elapsed: currentElapsed, plannedSeconds: currentPlanned } = computeFocusClock(status, Date.now());
    if (!isRunningStopwatch && currentPlanned > 0 && currentElapsed < currentPlanned * 0.5) {
      haptic.tap();
      setConfirmCompleteSessionId(running.id);
      return;
    }
    stop('completed');
  };

  const closeConfiguring = () => {
    Keyboard.dismiss();
    setConfiguring(false);
  };

  const normalizedQuery = pickerOpen ? pickerQuery.trim().toLowerCase() : '';
  const candidates = useMemo(() => {
    if (!pickerOpen) return EMPTY_TASKS;
    const todayTasks = tasks
      .filter((task) => ['overdue', 'today'].includes(dueBucket(task, personalPrefs.dayStartHour)))
      .sort(bySchedule);
    if (!normalizedQuery) return todayTasks.slice(0, 12);
    return todayTasks.filter((task) =>
      task.title.toLowerCase().includes(normalizedQuery)
      || (task.notes ? task.notes.toLowerCase().includes(normalizedQuery) : false));
  }, [pickerOpen, tasks, normalizedQuery, personalPrefs.dayStartHour]);

  const otherTasks = useMemo(() => {
    if (!pickerOpen) return EMPTY_TASKS;
    const shownIds = new Set(candidates.map((task) => task.id));
    const pool = tasks.filter((task) => !shownIds.has(task.id) && (normalizedQuery ? true : !task.parent_task_id)).sort(bySchedule);
    if (!normalizedQuery) return pool.slice(0, 12);
    return pool.filter((task) =>
      task.title.toLowerCase().includes(normalizedQuery)
      || (task.notes ? task.notes.toLowerCase().includes(normalizedQuery) : false));
  }, [pickerOpen, tasks, candidates, normalizedQuery]);

  const activeHabits = useMemo(() => {
    if (!pickerOpen) return EMPTY_HABITS;
    const list = (habits ?? []).filter((habit) => !habit.archived_at);
    if (!normalizedQuery) return list;
    return list.filter((habit) => habit.name.toLowerCase().includes(normalizedQuery));
  }, [pickerOpen, habits, normalizedQuery]);

  const pickerItems = useMemo<PickerItem[]>(() => {
    if (!pickerOpen) return EMPTY_PICKER_ITEMS;
    return [
      ...candidates.map((task): PickerItem => ({ key: 'task:' + task.id, kind: 'task', task })),
      ...otherTasks.map((task): PickerItem => ({ key: 'task:' + task.id, kind: 'task', task })),
      ...activeHabits.map((habit): PickerItem => ({ key: 'habit:' + habit.id, kind: 'habit', habit })),
    ];
  }, [pickerOpen, candidates, otherTasks, activeHabits]);

  const pickerCursor = useListCursor(pickerItems, pickerItemKey, {
    enabled: isFocused && pickerOpen,
    scrollRef: pickerScrollRef,
    estimatedRowHeight: 52,
    headerOffset: 24,
  });

  const closePicking = () => {
    pickerCursor.clear();
    setPickerQuery('');
    setPicking(false);
    if (pickTargetPending) clearPickTargetPending();
  };

  const selectPickerItem = (item: PickerItem) => {
    haptic.tap();
    if (item.kind === 'task') {
      setTarget({ kind: 'task', id: item.task.id });
      if (!running) {
        const launch = resolveTaskFocusLaunch(item.task, !!taskPomos.get()[item.task.id]);
        setTargetMode(item.task.id, launch.mode ?? null);
        setDurationOverride(launch.minutes);
      }
    } else {
      setTarget({ kind: 'habit', id: item.habit.id });
      if (!running) {
        const info = getHabitMetaMap()[item.habit.id];
        const todayDate = logicalToday(item.habit.timezone, personalPrefs.dayStartHour).toString();
        const totalSets = habitPlannedTotalSets(info?.pomodoro);
        const completed = getHabitProgressToday(todayDate, item.habit.id, totalSets)?.completedSets ?? 0;
        const launch = resolveHabitFocusLaunch(info, completed);
        setTargetMode(item.habit.id, launch.mode ?? null);
        setDurationOverride(launch.minutes);
      }
    }
    closePicking();
  };

  // A focus record is deleted on the server for good, so it is confirmed first rather than offered an undo.
  const deleteRecord = (record: FocusSession) => {
    deleteFocus.mutate(record.id);
    sayDone('집중 기록을 삭제했습니다.');
  };

  const linkedTaskId = activeTarget?.kind === 'task' ? activeTarget.id : null;
  const linkedHabitId = activeTarget?.kind === 'habit' ? activeTarget.id : null;
  const linkedTask = linkedTaskId ? byId.get(linkedTaskId) : undefined;
  const linkedHabit = linkedHabitId ? habits?.find((habit) => habit.id === linkedHabitId && !habit.archived_at) : undefined;
  const linkedOpenSubs = linkedTask ? (children.get(linkedTask.id) ?? []) : [];
  const linkedDoneSubs = linkedTask ? (completedChildren.get(linkedTask.id) ?? []) : [];
  const linkedTotalSubs = linkedOpenSubs.length + linkedDoneSubs.length;

  // Still open with the same due time: reopened (here, from the toast, or elsewhere), so no longer shown as done.
  const doneOpen = doneLink ? byId.get(doneLink.task.id) : undefined;
  const doneReopened = !!doneOpen && doneOpen.due_at === doneLink?.task.due_at;
  // Linking something else, or a session for something else, ends the done state.
  const linkedOther = !!doneLink && !!activeTarget && (activeTarget.kind !== 'task' || activeTarget.id !== doneLink.task.id);
  const showDone = !!doneLink && !linkedTask && !linkedOther && !doneReopened;

  /** Back to linked and ready to start (or reattached to the active session), when completion is undone. */
  const relink = (task: Task) => {
    setDoneLink(null);
    setTarget({ kind: 'task', id: task.id });
  };

  const completeLinked = (task: Task) => {
    if (onBreak && rest?.taskId === task.id) endRest();
    flow.complete(task, { onUndo: () => relink(task) });
    // A running session prompts the user via the smart completion sheet in runtime.tsx.
    if (!running && target?.kind === 'task' && target.id === task.id) setTarget(null);
    setDoneLink({ task });
  };

  const reopenLinked = (task: Task) => {
    flow.uncomplete(task, task.due_at);
    relink(task);
  };

  const rounds = plan ? plan.rounds : countedSets ? countedSets.total : prefs.roundsBeforeLongBreak;
  const shortBreakMinutes = plan ? plan.rest : prefs.shortBreakMinutes;
  const completedInCycle = plan ? plan.done : countedSets ? countedSets.total - countedSets.left : onBreak && rest?.long
    ? rounds
    : pomodoroRoundsToday % rounds;

  const allRecent = useMemo(
    () => (sessions ?? []).filter((session) => session.status !== 'running' && !isFalseStart(session)),
    [sessions],
  );
  const filteredRecent = useMemo(() => {
    if (!inspectedBarDate) return allRecent;
    return allRecent.filter((session) =>
      logicalDateForInstant(session.started_at, timeZone, personalPrefs.dayStartHour)?.toString() === inspectedBarDate,
    );
  }, [allRecent, inspectedBarDate, timeZone, personalPrefs.dayStartHour]);
  const recent = useMemo(
    () => (showAllRecent ? filteredRecent.slice(0, 30) : filteredRecent.slice(0, 5)),
    [filteredRecent, showAllRecent],
  );
  const recentRows = useMemo(
    () => (historyOpen ? recent.map((session) => ({
      session,
      seconds: sessionSeconds(session),
      rangeText: formatSessionTimeRange(session.started_at, session.ended_at, timeZone, personalPrefs.timeFormat),
    })) : []),
    [historyOpen, recent, timeZone, personalPrefs.timeFormat],
  );
  const selectedRecords = useMemo(
    () => (selectingRecords ? recent.filter((session) => selectedRecordIds.has(session.id)) : []),
    [selectingRecords, recent, selectedRecordIds],
  );
  const allRecentSelected = selectingRecords && recent.length > 0 && selectedRecords.length === recent.length;

  const enterRecordSelection = useCallback(() => {
    haptic.tap();
    setHistoryOpen(true);
    if (filteredRecent.length === 0) setInspectedBarDate(null);
    setSelectedRecordIds(new Set());
  }, [filteredRecent.length]);
  const clearRecordSelection = useCallback(() => {
    setSelectedRecordIds(null);
    setConfirmBatchRecordDelete(false);
  }, []);
  const toggleRecordSelect = useCallback((id: string) => {
    haptic.tap();
    setSelectedRecordIds((prev) => toggleSelected(prev, id));
  }, []);
  const toggleSelectAllRecords = useCallback(() => {
    haptic.tap();
    setSelectedRecordIds((prev) => toggleSelectAll(prev, recent.map((session) => session.id)));
  }, [recent]);
  const deleteSelectedRecords = () => {
    if (!selectedRecords.length) return;
    haptic.warning();
    const targets = [...selectedRecords];
    for (const record of targets) {
      deleteFocus.mutate(record.id);
    }
    setSelectedRecordIds(null);
    sayDone(targets.length === 1 ? '집중 기록을 삭제했습니다.' : `집중 기록 ${targets.length}개를 삭제했습니다.`);
  };
  const inspectedBar = inspectedBarDate ? weekly.days.find((bar) => bar.date === inspectedBarDate) ?? null : null;
  const inspectedDay = useMemo(() => (inspectedBarDate ? Temporal.PlainDate.from(inspectedBarDate) : null), [inspectedBarDate]);
  const canConfigure = !running && !onBreak && !plan && prefs.mode !== 'stopwatch';

  const goalMinutes = personalPrefs.focusDailyGoalMinutes;
  const todayMinutes = Math.round(todayStats.seconds / 60);
  const reachedGoal = todayStats.seconds >= goalMinutes * 60;
  const chartMax = Math.max(weekly.maxMinutes, goalMinutes > 0 ? goalMinutes : 1);
  const goalLineBottom = goalMinutes > 0 ? Math.min(62, Math.max(4, Math.round((goalMinutes / chartMax) * 64))) : null;

  const historySummary = todayStats.count > 0
    ? `오늘 ${formatMinutes(todayStats.seconds)} · ${todayStats.count}회`
    : weekly.totalCount > 0
      ? `최근 7일 ${formatMinutes(weekly.totalSeconds)}`
      : undefined;

  const { open: openQuickAdd } = useQuickAdd();
  useAddShortcut(() => openQuickAdd(), { typing: 'any' });
  useKeyHandler(
    (event) => {
      if (event.editing || event.modal) return false;
      if (matchesCombo(event, 'space') || matchesCombo(event, 'enter')) {
        if (!event.repeat) {
          if (running) togglePause();
          else start();
        }
        return true;
      }
      const step = running ? 0 : viewStep(event);
      if (step) {
        if (!event.repeat) {
          const nextMode = FOCUS_MODES[(FOCUS_MODES.indexOf(plan ? 'pomodoro' : prefs.mode) + step + FOCUS_MODES.length) % FOCUS_MODES.length];
          if (nextMode !== 'pomodoro' && onBreak) endRest();
          skipPlan();
          pickMode(nextMode);
          haptic.tap();
        }
        return true;
      }
      if (matchesCombo(event, '+') || matchesCombo(event, '=') || matchesCombo(event, 'arrowup')) {
        if (running && !isRunningStopwatch) {
          if (!event.repeat) extendFiveMin();
          return true;
        }
        if (!running && !plan && prefs.mode !== 'stopwatch') {
          setDurationOverride(null);
          if (prefs.mode === 'pomodoro') {
            setFocusPrefs({
              focusMinutes: clampInt(prefs.focusMinutes + 5, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, prefs.focusMinutes),
            });
          } else {
            setFocusPrefs({
              timerMinutes: clampInt(prefs.timerMinutes + 5, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, prefs.timerMinutes),
            });
          }
          haptic.tap();
          return true;
        }
      }
      if (matchesCombo(event, '-') || matchesCombo(event, 'arrowdown')) {
        if (running && !isRunningStopwatch) {
          const { remaining: currentRemaining, plannedSeconds: currentPlanned } = computeFocusClock(status, Date.now());
          if (currentRemaining > 300 && currentPlanned - 300 >= MIN_RECORD_SECONDS) {
            if (!event.repeat) shortenFiveMin();
            return true;
          }
        }
        if (!running && !plan && prefs.mode !== 'stopwatch') {
          setDurationOverride(null);
          if (prefs.mode === 'pomodoro') {
            setFocusPrefs({
              focusMinutes: clampInt(prefs.focusMinutes - 5, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, prefs.focusMinutes),
            });
          } else {
            setFocusPrefs({
              timerMinutes: clampInt(prefs.timerMinutes - 5, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, prefs.timerMinutes),
            });
          }
          haptic.tap();
          return true;
        }
      }
      if (matchesCombo(event, 'x') || matchesCombo(event, 'c')) {
        if (running) {
          if (!event.repeat) requestComplete();
          return true;
        }
      }
      if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        if (running) {
          if (!event.repeat) requestCancel();
          return true;
        }
      }
      if (matchesCombo(event, 'p') || matchesCombo(event, 'l')) {
        if (!event.repeat) {
          haptic.tap();
          setPicking(true);
        }
        return true;
      }
      if (matchesCombo(event, 't') || matchesCombo(event, 'o')) {
        if (canConfigure) {
          if (!event.repeat) {
            haptic.tap();
            setConfiguring(true);
          }
          return true;
        }
      }
      if (matchesCombo(event, 'escape')) {
        if (onBreak) {
          if (!event.repeat) {
            haptic.tap();
            endRest();
          }
          return true;
        }
      }
      return false;
    },
    {
      priority: KEY_PRIORITY.screen,
      enabled: isFocused && !meditating && !choosingGoal && !configuring && !pickerOpen && !pickedRecord && !confirmCancel && !confirmComplete && !confirmRecordDelete && !confirmBatchRecordDelete && !menuOpen,
    },
  );

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) clearRecordSelection();
        return true;
      }
      if (matchesCombo(event, 'mod+a')) {
        if (!event.repeat) toggleSelectAllRecords();
        return true;
      }
      return false;
    },
    {
      priority: KEY_PRIORITY.screen + 10,
      enabled: isFocused && selectingRecords && !configuring && !pickerOpen && !pickedRecord && !confirmCancel && !confirmComplete && !confirmRecordDelete && !confirmBatchRecordDelete && !menuOpen,
    },
  );

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) closePicking();
        return true;
      }
      if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) {
        pickerCursor.move(1);
        return true;
      }
      if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) {
        pickerCursor.move(-1);
        return true;
      }
      if (matchesCombo(event, 'home')) {
        pickerCursor.moveFirst();
        return true;
      }
      if (matchesCombo(event, 'shift+g') || matchesCombo(event, 'end')) {
        pickerCursor.moveLast();
        return true;
      }
      if (matchesCombo(event, 'enter') || matchesCombo(event, 'space')) {
        if (!event.repeat && pickerCursor.focusedItem) {
          haptic.tap();
          selectPickerItem(pickerCursor.focusedItem);
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && pickerOpen },
  );

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'mod+enter') || (!event.editing && matchesCombo(event, 'enter'))) {
        if (!event.repeat) {
          haptic.tap();
          closeConfiguring();
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && configuring },
  );

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) setPickedRecord(null);
        return true;
      }
      if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        if (!event.repeat && pickedRecord) {
          haptic.warning();
          setConfirmRecordDelete(pickedRecord);
          setPickedRecord(null);
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && !!pickedRecord },
  );

  // A short window (a landscape tablet) puts the dial and its controls side by side so both stay above the fold.
  const { short: sideBySide } = useLayout();
  const modePicker = !running && !meditation.live ? (
    <ModePicker value={meditating ? 'meditation' : plan ? 'pomodoro' : prefs.mode} onBreak={onBreak} pick={mode => {
      if (mode !== 'pomodoro' && onBreak) endRest();
      meditation.select(mode === 'meditation');
      if (mode === 'meditation') return;
      skipPlan();
      pickMode(mode);
    }} />
  ) : null;

  /** One of the length chips is this length already, so it is lit and needs no line of its own. */
  const lengthOnChip = prefs.mode === 'pomodoro'
    ? pomoPresets.some((preset) => isPomoPreset(preset, effectiveMinutes, prefs))
    : timerPresets.some((preset) => preset === effectiveMinutes);

  // With no count chosen nothing ends after these sets: they are the ones up to the long break, so the line says that.
  const toLongBreak = !plan && !countedSets && !onBreak ? `긴 휴식까지 ${rounds - completedInCycle}세트` : null;
  const roundDots = (
    <View
      accessible style={styles.roundRow}
      accessibilityLabel={`${toLongBreak ?? `${rounds}세트 중 ${completedInCycle}세트 완료`}, 휴식 ${shortBreakMinutes}분`}>
      <SetDots done={completedInCycle} total={rounds} />
      <Txt variant="caption" tone="muted" tabular>
        {onBreak
          ? `${completedInCycle}/${rounds}`
          : `${toLongBreak ?? `${completedInCycle}/${rounds}세트 완료`} · 집중 ${effectiveMinutes}분 · 휴식 ${shortBreakMinutes}분`}
      </Txt>
    </View>
  );

  const renderPickerTask = (task: Task) => {
    const isFocusedRow = pickerCursor.isFocused('task:' + task.id);
    const isSelected = activeTarget?.kind === 'task' && activeTarget.id === task.id;
    const pomo = taskPomos.get()[task.id];
    const length = pomo ? pomoCopy.short(pomo) : task.duration_minutes ? `${task.duration_minutes}분` : null;
    return (
      <Pressable
        key={task.id}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`${task.title}${length ? `, ${length}` : ''}`}
        onPress={() => selectPickerItem({ key: 'task:' + task.id, kind: 'task', task })}
        style={({ pressed }) => [
          styles.pickerRow,
          (isFocusedRow || isSelected) && { backgroundColor: colors.accentSoft },
          pressed && !isSelected && { backgroundColor: colors.surfaceMuted },
        ]}>
        <Icon name="check-square" size={18} color={isSelected ? colors.accentText : colors.textMuted} />
        <Text numberOfLines={1} style={[type.body as TextStyle, styles.pickerLabel, { color: isSelected ? colors.accentText : colors.text }]}>
          <PriorityMark priority={task.priority} />
          {task.title}
        </Text>
        {length ? (
          <Txt variant="small" tone={isSelected ? 'accent' : 'muted'} tabular>{length}</Txt>
        ) : null}
        {isSelected ? <Icon name="check" size={16} color={colors.accentText} /> : null}
      </Pressable>
    );
  };

  const historyHeader = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`집중 기록 ${historySummary ? historySummary + ', ' : ''}${historyOpen ? '접기' : '펼치기'}`}
      accessibilityState={{ expanded: historyOpen }}
      onPress={() => {
        haptic.tap();
        setHistoryOpen((open) => {
          if (open) setSelectedRecordIds(null);
          return !open;
        });
      }}
      style={({ pressed }) => [styles.historyHeader, pressed && { opacity: 0.7 }]}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header">집중 기록</Txt>
      <View style={{ flex: 1 }} />
      {historySummary ? (
        <Txt variant="small" tone="muted" tabular numberOfLines={1}>{historySummary}</Txt>
      ) : null}
      <Icon name={historyOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />
    </Pressable>
  );

  return (
    <Screen>
      <Header
        title="집중"
        right={(
          <View style={styles.headerActions}>
            <AssistantButton />
            <QuickAddHeaderButton />
            {!meditating && <IconButton
              name="more-horizontal"
              label="더 보기"
              onPress={() => { haptic.tap(); setMenuOpen(true); }}
              color={selectingRecords ? colors.accentText : colors.textMuted}
            />}
            <IconButton name="settings" label="설정" onPress={() => router.push('/settings')} color={colors.textMuted} />
          </View>
        )} />
      <ScrollView ref={scrollRef} contentContainerStyle={{ padding: space.lg, paddingTop: space.xs, paddingBottom: space.xl, gap: space.md, alignItems: 'center' }}>
        {running || meditation.live ? null : <View style={{ alignSelf: 'stretch', marginHorizontal: -space.lg, marginTop: -space.sm }}><RoutineBar wake={false} /></View>}
        {goalMinutes > 0 ? (
          <Pressable accessibilityRole="button" accessibilityHint="하루 집중 목표 변경"
            accessibilityLabel={`오늘 집중 ${todayMinutes}분, 목표 ${goalMinutes}분${reachedGoal ? ', 목표 달성' : ''}`}
            onPress={() => { haptic.tap(); setChoosingGoal(true); }}
            style={({ pressed }) => [styles.goalStrip, { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && { opacity: 0.7 }]}>
            <View style={styles.goalHeading}>
              <Icon name={reachedGoal ? 'check-circle' : 'target'} size={16} color={colors.accentText} />
              <Txt variant="smallStrong" style={{ flex: 1 }} numberOfLines={1}>{reachedGoal ? '목표 달성' : '오늘 집중'}</Txt>
              <Txt variant="smallStrong" tone="accent" tabular>{formatMinutes(todayStats.seconds)}</Txt>
              <Txt variant="small" tone="muted" tabular>/ {formatDurationMinutes(goalMinutes)}</Txt>
              <Icon name="chevron-down" size={14} color={colors.textMuted} />
            </View>
            <ProgressBar value={todayStats.seconds / (goalMinutes * 60)} height={5} />
          </Pressable>
        ) : null}

        {meditating ? <>
          {modePicker}
          <MeditationPanel key={meditation.live?.id ?? 'idle'} tasks={tasks} habits={habits ?? []} date={day.toString()} />
        </> : <>
        <View style={sideBySide ? styles.dialRow : styles.dialStack}>
          {sideBySide ? null : modePicker}
          <FocusTimerDial
            canConfigure={canConfigure}
            onOpenConfig={openConfig}
            running={!!running}
            isPaused={isPaused}
            isRunningStopwatch={isRunningStopwatch}
            onBreak={onBreak}
            isLongBreak={rest?.long === true}
            targetName={targetName}
          />

          <View style={sideBySide ? styles.controlsSide : styles.dialStack}>
            {sideBySide ? modePicker : null}
            {running ? (
              <View style={{ alignSelf: 'stretch', gap: space.md, alignItems: 'center' }}>
                <View style={styles.targetChipRow}>
                  <Chip
                    icon={linkedHabit ? 'repeat' : 'link'}
                    label={targetName ?? '할 일·습관 연결'}
                    accessibilityLabel={targetName ? `${targetName}, 집중 대상 변경` : '할 일이나 습관 연결'}
                    tone={activeTarget ? 'set' : undefined}
                    onPress={() => setPicking(true)}
                    style={{ flexShrink: 1 }} />
                  {activeTarget ? <Chip icon="x" label="해제" onPress={() => setTarget(null)} /> : null}
                </View>

                {runningSet ? (
                  <View accessible style={styles.roundRow} accessibilityLabel={pomoCopy.set(runningSet.current, runningSet.total)}>
                    <SetDots done={runningSet.current - 1} total={runningSet.total} />
                    <Txt variant="caption" tone="muted" tabular>{pomoCopy.set(runningSet.current, runningSet.total)}</Txt>
                  </View>
                ) : null}

                {!isRunningStopwatch ? (
                  <FocusAdjustChips onShorten={shortenFiveMin} onExtend={extendFiveMin} />
                ) : null}

                <View style={{ alignSelf: 'stretch', gap: space.sm }}>
                  <Button
                    label={isPaused ? '이어하기' : '일시정지'}
                    icon={isPaused ? 'play' : 'pause'}
                    onPress={togglePause} />
                  <View style={{ flexDirection: 'row', gap: space.sm }}>
                    <Button label="취소" kind="ghost" icon="x" onPress={requestCancel} style={{ flex: 1 }} />
                    <Button
                      label={isRunningStopwatch ? '기록 완료' : '완료'}
                      kind="secondary"
                      icon="check"
                      onPress={requestComplete}
                      style={{ flex: 1 }} />
                  </View>
                </View>
              </View>
            ) : onBreak && rest ? (
              <View style={{ alignSelf: 'stretch', gap: space.md, alignItems: 'center' }}>
                {roundDots}
                <View style={styles.quickChipRow}>
                  <Chip label="+1분" accessibilityLabel="휴식 1분 연장" onPress={() => extendBreak(1)} />
                  <Chip label="+5분" accessibilityLabel="휴식 5분 연장" onPress={() => extendBreak(5)} />
                  <Chip icon="skip-forward" label="휴식 건너뛰기" onPress={endRest} />
                </View>
                <View style={styles.targetChipRow}>
                  <Chip
                    icon={linkedHabit ? 'repeat' : 'link'}
                    label={targetName ?? '할 일·습관 연결'}
                    accessibilityLabel={targetName ?? '할 일이나 습관 연결'}
                    tone={target ? 'set' : undefined}
                    onPress={() => setPicking(true)}
                    style={{ flexShrink: 1 }} />
                  {target ? <Chip icon="x" label="해제" onPress={() => setTarget(null)} /> : null}
                </View>
                <View style={{ alignSelf: 'stretch' }}>
                  <Button label="집중 시작" icon="play" onPress={() => start()} />
                </View>
              </View>
            ) : (
              <>
                {plan ? (
                  <View style={{ alignSelf: 'stretch', gap: space.sm, alignItems: 'center' }}>
                    {roundDots}
                    <Txt variant="caption" tone="muted">{pomoCopy.note}</Txt>
                    <Chip icon="sliders" label={pomoCopy.skip} onPress={skipPlan} />
                  </View>
                ) : prefs.mode === 'pomodoro' ? (
                  <View style={{ alignSelf: 'stretch', gap: space.sm, alignItems: 'center' }}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRail} contentContainerStyle={{ gap: 6 }}>
                      {pomoPresets.map((preset) => {
                        const selected = isPomoPreset(preset, effectiveMinutes, prefs);
                        return (
                          <Chip
                            key={preset.label} label={preset.label} selected={selected}
                            onPress={() => {
                              setDurationOverride(null);
                              setFocusPrefs({ focusMinutes: preset.focus, shortBreakMinutes: preset.rest, longBreakMinutes: preset.longRest });
                            }} />
                        );
                      })}
                      <Chip icon="sliders" label="직접" accessibilityLabel="직접 설정" onPress={() => setConfiguring(true)} />
                    </ScrollView>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRail} contentContainerStyle={{ gap: 6 }}
                      accessibilityRole="radiogroup" accessibilityLabel="집중 세트 수">
                      {[null, ...SET_COUNTS].map((count) => (
                        <Chip
                          key={count ?? 0} radio label={count ? `${count}세트` : '계속 반복'} selected={setCount === count}
                          onPress={() => focusSetCount.set(count)} />
                      ))}
                    </ScrollView>
                    {roundDots}
                  </View>
                ) : prefs.mode === 'timer' ? (
                  <View style={{ alignSelf: 'stretch', gap: space.sm, alignItems: 'center' }}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRail} contentContainerStyle={{ gap: 6 }}>
                      {timerPresets.map((preset) => (
                        <Chip
                          key={preset} label={`${preset}분`} selected={effectiveMinutes === preset}
                          onPress={() => {
                            setDurationOverride(null);
                            setFocusPrefs({ timerMinutes: preset });
                          }} />
                      ))}
                      <Chip icon="sliders" label="직접" accessibilityLabel="직접 설정" onPress={() => setConfiguring(true)} />
                    </ScrollView>
                  </View>
                ) : null}

                {durationOverride !== null && prefs.mode !== 'stopwatch' && !lengthOnChip ? (
                  <View style={styles.overrideNote}>
                    <Txt variant="caption" tone="muted" tabular>
                      {durationOverride}분 임시 적용
                    </Txt>
                    <Pressable hitSlop={8} onPress={() => {
                      haptic.tap();
                      setDurationOverride(null);
                      if (target) setTargetMode(target.id, null);
                    }}>
                      <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>초기화</Txt>
                    </Pressable>
                  </View>
                ) : null}

                <View style={styles.targetChipRow}>
                  <Chip
                    icon={linkedHabit ? 'repeat' : 'link'}
                    label={targetName ?? '할 일·습관 연결'}
                    accessibilityLabel={targetName ?? '할 일이나 습관 연결'}
                    tone={target ? 'set' : undefined}
                    onPress={() => setPicking(true)}
                    style={{ flexShrink: 1 }} />
                  {target ? <Chip icon="x" label="해제" onPress={() => setTarget(null)} /> : null}
                </View>
                <View style={{ alignSelf: 'stretch' }}>
                  <Button label="집중 시작" icon="play" onPress={() => start()} />
                </View>
              </>
            )}
          </View>
        </View>

        {onBreak && rest ? (
          <BreakIdeasCard
            key={rest.nextSessionId ?? rest.endsAt}
            restEndsAt={rest.endsAt}
            breakKey={rest.nextSessionId ?? rest.endsAt} />
        ) : null}

        {linkedTask ? (
          <Card style={{ alignSelf: 'stretch', gap: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Checkbox
                checked={false} size={20} priority={linkedTask.priority}
                onPress={() => completeLinked(linkedTask)} label={linkedTask.title + ' 완료'} />
              <Pressable accessibilityRole="button" accessibilityLabel={linkedTask.title + ' 자세히 보기'}
                onPress={() => router.push({ pathname: '/task/[id]', params: { id: linkedTask.id } })}
                style={{ flex: 1 }}>
                <Txt variant="bodyStrong" numberOfLines={1}>{linkedTask.title}</Txt>
                {linkedTotalSubs > 0 ? (
                  <Txt variant="caption" tone="muted" tabular>
                    {linkedDoneSubs.length}/{linkedTotalSubs}
                  </Txt>
                ) : null}
              </Pressable>
            </View>
            {linkedTotalSubs > 0 ? (
              <View style={{ gap: 2 }}>
                {linkedOpenSubs.map((sub) => (
                  <View key={sub.id} style={styles.focusSubRow}>
                    <Checkbox
                      checked={false} size={18} priority={sub.priority}
                      onPress={() => flow.complete(sub)} label={sub.title + ' 완료'} />
                    <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{sub.title}</Txt>
                  </View>
                ))}
                {linkedDoneSubs.map((sub) => (
                  <View key={sub.id} style={styles.focusSubRow}>
                    <Checkbox
                      checked done size={18} priority={sub.priority}
                      onPress={() => flow.reopen(sub)} label={sub.title + ' 완료 취소'} />
                    <Text numberOfLines={1} style={[type.small as TextStyle, { color: colors.textFaint, textDecorationLine: 'line-through', flex: 1 }]}>
                      {sub.title}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </Card>
        ) : linkedHabit ? (
          <LinkedHabitCard habit={linkedHabit} dayStartHour={personalPrefs.dayStartHour} />
        ) : showDone && doneLink ? (
          <Card style={{ alignSelf: 'stretch', gap: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Checkbox
                checked done size={20} priority={doneLink.task.priority}
                onPress={() => reopenLinked(doneLink.task)} label={doneLink.task.title + ' 완료 취소'} />
              <Text numberOfLines={1} style={[type.body as TextStyle, { flex: 1, color: colors.textFaint, textDecorationLine: 'line-through' }]}>
                {doneLink.task.title}
              </Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
              <Chip icon="link" label="다른 할 일 연결" onPress={() => setPicking(true)} />
            </View>
          </Card>
        ) : null}

        <PracticeRow day={status.day.toString()} target={activeTarget} focusId={running?.id
          ?? (!activeTarget && sessions?.[0]?.status === 'completed' ? sessions[0].id : undefined)} />

        {isFocused && sessions && habits && !running && !onBreak && !activeTarget && !showDone && !selectingRecords ? (
          <FocusStarter tasks={tasks} habits={habits} onLink={(kind, id) => {
            const task = kind === 'task' ? byId.get(id) : undefined;
            const habit = kind === 'habit' ? habits.find(item => item.id === id) : undefined;
            if (task) selectPickerItem({ key: 'task:' + id, kind: 'task', task });
            else if (habit) selectPickerItem({ key: 'habit:' + id, kind: 'habit', habit });
          }} />
        ) : null}

        </>}

        {weekly.totalCount > 0 || allRecent.length > 0 ? (
          <SectionCard flush style={{ alignSelf: 'stretch' }} folded={!historyOpen} header={historyHeader}>
            {historyOpen ? (
              <View style={styles.historyBody}>
                <Segmented
                  value={historyRange} options={[{ value: 'week', label: '최근 7일' }, { value: 'month', label: '이번 달' }]}
                  onChange={(range) => {
                    setHistoryRange(range);
                    setInspectedBarDate(null);
                  }} />
                {month ? (
                  <View style={styles.monthTotal} accessible>
                    <Txt variant="heading" tabular>{formatMinutes(month.seconds)}</Txt>
                    <Txt variant="small" tone="muted" tabular>{`${day.month}월 · ${month.count}회`}</Txt>
                  </View>
                ) : weekly.totalCount > 0 ? (
                  <View style={styles.chartSection}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.sm }}>
                      <Txt variant="smallStrong" tone={inspectedBar ? 'accent' : 'muted'} tabular numberOfLines={1}>
                        {inspectedBar
                          ? (() => {
                            const d = Temporal.PlainDate.from(inspectedBar.date);
                            return `${d.month}월 ${d.day}일 (${inspectedBar.weekday}) · ${inspectedBar.minutes}분${inspectedBar.count > 0 ? ` (${inspectedBar.count}회)` : ''}`;
                          })()
                          : formatMinutes(weekly.totalSeconds)}
                      </Txt>
                    </View>
                    <View style={styles.chartWrap}>
                      {goalLineBottom !== null ? (
                        <View
                          pointerEvents="none"
                          style={[
                            styles.goalHairline,
                            { bottom: 20 + goalLineBottom, borderTopColor: colors.control },
                          ]} />
                      ) : null}
                      <View style={styles.chart} accessibilityLabel={`최근 7일 집중 ${formatMinutes(weekly.totalSeconds)}`}>
                        {weekly.days.map((bar) => {
                          const height = bar.minutes > 0 ? Math.max(8, Math.round((bar.minutes / chartMax) * 64)) : 4;
                          const inspected = inspectedBarDate ? bar.date === inspectedBarDate : bar.isToday;
                          const showValue = inspectedBarDate ? inspected : (bar.isToday && bar.minutes > 0);
                          return (
                            <Pressable
                              key={bar.date}
                              accessibilityRole="button"
                              accessibilityLabel={`${bar.weekday}요일 ${bar.minutes}분`}
                              accessibilityState={{ selected: inspectedBarDate === bar.date }}
                              onPress={() => {
                                haptic.tap();
                                setShowAllRecent(false);
                                setInspectedBarDate((prev) => (prev === bar.date ? null : bar.date));
                              }}
                              style={({ pressed }) => [styles.barCol, pressed && { opacity: 0.7 }]}>
                              <Txt variant="caption" tone={inspected ? 'accent' : 'faint'} tabular numberOfLines={1} style={{ height: 14 }}>
                                {showValue ? `${bar.minutes}분` : ''}
                              </Txt>
                              <View style={styles.barTrack}>
                                <View
                                  style={[
                                    styles.barFill,
                                    {
                                      height,
                                      backgroundColor: bar.minutes === 0
                                        ? colors.surfaceMuted
                                        : inspected ? colors.accent : colors.accentRamp[1],
                                    },
                                  ]} />
                              </View>
                              <Txt
                                variant="caption"
                                tone={inspected ? 'accent' : bar.isToday ? 'default' : 'muted'}
                                style={{ fontWeight: inspected || bar.isToday ? '700' : '500' }}>
                                {bar.weekday}
                              </Txt>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  </View>
                ) : null}

                <FocusBreakdown
                  key={historyRange} sessions={sessions ?? []} dayStartHour={personalPrefs.dayStartHour} nameFor={nameFor}
                  first={inspectedDay ?? (month ? monthFirst : weekFirst)} last={inspectedDay ?? day} />

                {allRecent.length > 0 ? <Divider /> : null}

                {allRecent.length > 0 ? (
                  <View style={styles.recentSection}>
                    <View style={styles.recentHeader}>
                      <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={1}>
                        {inspectedBar
                          ? `${Temporal.PlainDate.from(inspectedBar.date).month}월 ${Temporal.PlainDate.from(inspectedBar.date).day}일 (${inspectedBar.weekday}) 기록`
                          : '최근 기록'}
                      </Txt>
                      <View style={styles.recentHeaderActions}>
                        {inspectedBar ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="날짜 필터 해제"
                            hitSlop={8}
                            onPress={() => {
                              haptic.tap();
                              setInspectedBarDate(null);
                            }}>
                            <Txt variant="caption" tone="accent" style={styles.strongText}>전체 보기</Txt>
                          </Pressable>
                        ) : null}
                        {recent.length > 0 || selectingRecords ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={selectingRecords ? '선택 취소' : '집중 기록 여러 개 선택'}
                            hitSlop={8}
                            onPress={() => {
                              haptic.tap();
                              if (selectingRecords) clearRecordSelection();
                              else setSelectedRecordIds(new Set());
                            }}
                            style={({ pressed }) => [styles.recentTextBtn, pressed && { opacity: 0.6 }]}>
                            <Txt variant="caption" tone={selectingRecords ? 'accent' : 'faint'} style={styles.strongText}>
                              {selectingRecords ? '취소' : '선택'}
                            </Txt>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                    {selectingRecords ? (
                      <View style={[styles.selectBar, { backgroundColor: colors.surfaceMuted }]}>
                        <Txt variant="caption" tone="muted" tabular style={styles.strongText}>
                          {selectedRecords.length}개 선택됨
                        </Txt>
                        <View style={{ flex: 1 }} />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={allRecentSelected ? '선택 해제' : '전체 선택'}
                          hitSlop={8}
                          onPress={toggleSelectAllRecords}
                          style={({ pressed }) => [styles.recentTextBtn, pressed && { opacity: 0.6 }]}>
                          <Txt variant="caption" tone="muted" style={styles.strongText}>
                            {allRecentSelected ? '선택 해제' : '전체 선택'}
                          </Txt>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`선택한 집중 기록 ${selectedRecords.length}개 삭제`}
                          disabled={selectedRecords.length === 0}
                          hitSlop={8}
                          onPress={() => {
                            haptic.warning();
                            setConfirmBatchRecordDelete(true);
                          }}
                          style={({ pressed }) => [
                            styles.deletePill,
                            {
                              backgroundColor: colors.dangerSoft,
                              opacity: selectedRecords.length === 0 ? 0.45 : pressed ? 0.7 : 1,
                            },
                          ]}>
                          <Txt variant="caption" tone="danger" style={styles.strongText} tabular>
                            {selectedRecords.length > 0 ? `${selectedRecords.length}개 삭제` : '삭제'}
                          </Txt>
                        </Pressable>
                      </View>
                    ) : null}
                    {recentRows.length > 0 ? (
                      recentRows.map(({ session, seconds, rangeText }) => {
                        const isSelected = selectingRecords && selectedRecordIds.has(session.id);
                        return (
                          <Pressable
                            key={session.id}
                            accessibilityRole={selectingRecords ? 'checkbox' : 'button'}
                            accessibilityState={selectingRecords ? { checked: isSelected } : undefined}
                            accessibilityLabel={selectingRecords
                              ? nameFor(session)
                              : nameFor(session) + ' 기록 보기'}
                            onPress={() => {
                              if (selectingRecords) {
                                toggleRecordSelect(session.id);
                              } else {
                                setPickedRecord(session);
                              }
                            }}
                            style={({ pressed }) => [
                              styles.recentRow,
                              selectingRecords && styles.recentRowSelectable,
                              isSelected && { backgroundColor: colors.accentSoft },
                              pressed && !isSelected && { opacity: 0.6 },
                            ]}>
                            {selectingRecords ? (
                              <SelectBox selected={isSelected} size={20} />
                            ) : (
                              <Icon
                                name={session.status === 'completed' ? 'check-circle' : 'x-circle'} size={18}
                                color={session.status === 'completed' ? colors.textMuted : colors.textFaint} />
                            )}
                            <View style={{ flex: 1 }}>
                              <Txt numberOfLines={1}>{nameFor(session)}</Txt>
                              <Txt variant="small" tone="muted" tabular>{rangeText}</Txt>
                            </View>
                            <Txt variant="smallStrong" tone={session.status === 'completed' ? 'default' : 'faint'} tabular>
                              {formatMinutes(seconds)}
                            </Txt>
                          </Pressable>
                        );
                      })
                    ) : (
                      <Txt variant="small" tone="muted" style={{ paddingVertical: space.sm }}>
                        이 날의 집중 기록이 없습니다.
                      </Txt>
                    )}
                    {filteredRecent.length > 5 ? (
                      <Button
                        label={showAllRecent ? '접기' : `더 보기 (${Math.min(filteredRecent.length, 30) - 5}개 더)`}
                        kind="ghost"
                        onPress={() => setShowAllRecent((v) => !v)}
                        style={{ minHeight: 40 }} />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </SectionCard>
        ) : null}
      </ScrollView>

      {editingBreakIdeas ? (
        <BreakIdeasSheet visible onClose={() => setEditingBreakIdeas(false)} />
      ) : null}

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        {menuOpen ? (
          <>
            {selectingRecords || allRecent.length > 0 ? (
              <Row
                icon="check-square"
                label={selectingRecords ? '선택 취소' : '기록 여러 개 선택'}
                onPress={fromMenu(() => {
                  if (selectingRecords) {
                    haptic.tap();
                    clearRecordSelection();
                  } else {
                    enterRecordSelection();
                  }
                })} />
            ) : null}
            {canConfigure ? (
              <Row
                icon="clock" label="타이머 시간"
                detail={prefs.mode === 'pomodoro' ? `${prefs.focusMinutes}분 · 휴식 ${prefs.shortBreakMinutes}분` : `${prefs.timerMinutes}분`}
                onPress={fromMenu(() => setConfiguring(true))} />
            ) : null}
            {Platform.OS === 'android' ? (
              <Row icon="shield" label="집중 차단" onPress={fromMenu(() => router.push('/focus-block'))} />
            ) : null}
            <Row icon="target" label="하루 집중 목표" detail={goalMinutes ? formatDurationMinutes(goalMinutes) : '끄기'}
              onPress={fromMenu(() => setChoosingGoal(true))} />
            <Row icon="coffee" label="쉬는 시간에 할 것" onPress={fromMenu(() => setEditingBreakIdeas(true))} />
            <Row icon="sliders" label="집중 설정" onPress={fromMenu(() => router.push('/settings/focus'))} />
          </>
        ) : null}
      </Sheet>

      <ChoiceSheet visible={choosingGoal} onClose={() => setChoosingGoal(false)} label="하루 집중 목표"
        options={FOCUS_GOAL_OPTIONS} value={goalMinutes}
        onChange={(focusDailyGoalMinutes) => setPersonalPrefs({ focusDailyGoalMinutes })} />

      <Sheet visible={configuring} onClose={closeConfiguring} title={prefs.mode === 'pomodoro' ? '뽀모도로 설정' : '타이머 설정'}>
        {configuring ? (
          <>
            <ScrollView
              style={{ maxHeight: configSheetMaxHeight }}
              contentContainerStyle={{ gap: space.md, paddingBottom: space.xs }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {prefs.mode === 'pomodoro' ? (
                <>
                  <MinuteControl
                    label="집중 시간" value={prefs.focusMinutes} min={FOCUS_LIMITS.focus.min} max={FOCUS_LIMITS.focus.max} step={5}
                    onChange={(focusMinutes) => {
                      setDurationOverride(null);
                      setFocusPrefs({ focusMinutes });
                    }} />
                  <MinuteControl
                    label="짧은 휴식" value={prefs.shortBreakMinutes} min={FOCUS_LIMITS.shortBreak.min} max={FOCUS_LIMITS.shortBreak.max} step={1}
                    onChange={(shortBreakMinutes) => setFocusPrefs({ shortBreakMinutes })} />
                  <MinuteControl
                    label="긴 휴식" value={prefs.longBreakMinutes} min={FOCUS_LIMITS.longBreak.min} max={FOCUS_LIMITS.longBreak.max} step={5}
                    onChange={(longBreakMinutes) => setFocusPrefs({ longBreakMinutes })} />
                  <View style={{ gap: space.sm }}>
                    <Txt variant="bodyStrong">긴 휴식 주기</Txt>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {roundChoices.map((count) => (
                        <Chip
                          key={count} label={`${count}세트`} selected={prefs.roundsBeforeLongBreak === count}
                          onPress={() => setFocusPrefs({ roundsBeforeLongBreak: count })} />
                      ))}
                    </View>
                  </View>
                  <Divider />
                  <ToggleRow
                    label="휴식 후 자동 시작"
                    description="휴식이 끝나면 다음 집중을 바로 시작해요."
                    value={prefs.autoNextFocus}
                    onValueChange={(autoNextFocus) => setFocusPrefs({ autoNextFocus })} />
                </>
              ) : (
                <>
                  <MinuteControl
                    label="타이머 시간" value={prefs.timerMinutes} min={FOCUS_LIMITS.focus.min} max={FOCUS_LIMITS.focus.max} step={5}
                    onChange={(timerMinutes) => {
                      setDurationOverride(null);
                      setFocusPrefs({ timerMinutes });
                    }} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {[5, 10, 15, 25, 30, 45, 60, 90, 120].map((preset) => (
                      <Chip
                        key={preset} label={preset >= 60 && preset % 60 === 0 ? `${preset / 60}시간` : `${preset}분`}
                        selected={prefs.timerMinutes === preset}
                        onPress={() => {
                          setDurationOverride(null);
                          setFocusPrefs({ timerMinutes: preset });
                        }} />
                    ))}
                  </View>
                </>
              )}
            </ScrollView>
            <Button label="완료" onPress={closeConfiguring} style={{ marginTop: space.md }} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={pickerOpen} onClose={closePicking} title="집중 대상">
        {pickerOpen ? (
          <>
            <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
              <Icon name="search" size={16} color={colors.textFaint} />
              <TextInput
                value={pickerQuery}
                onChangeText={setPickerQuery}
                placeholder="할 일·습관 검색"
                placeholderTextColor={colors.textFaint}
                accessibilityLabel="집중 대상 검색"
                returnKeyType="search"
                style={[type.body as TextStyle, { flex: 1, color: colors.text, paddingVertical: 0 }]}
              />
              {pickerQuery ? (
                <IconButton
                  name="x" label="검색어 지우기" size={16} color={colors.textMuted}
                  onPress={() => setPickerQuery('')} style={{ width: 28, height: 28 }} />
              ) : null}
            </View>
            <ScrollView ref={pickerScrollRef} keyboardShouldPersistTaps="handled" style={{ maxHeight: pickerListMaxHeight }}>
              {activeTarget && !normalizedQuery ? (
                <Row
                  icon="x"
                  label="대상 연결 해제"
                  onPress={() => {
                    haptic.tap();
                    setTarget(null);
                    closePicking();
                  }} />
              ) : null}
              {candidates.length ? <Txt variant="section" tone="muted">오늘 할 일</Txt> : null}
              {candidates.map(renderPickerTask)}
              {otherTasks.length ? <Txt variant="section" tone="muted" style={{ marginTop: space.md }}>다른 할 일</Txt> : null}
              {otherTasks.map(renderPickerTask)}
              {activeHabits.length ? <Txt variant="section" tone="muted" style={{ marginTop: space.md }}>습관</Txt> : null}
              {activeHabits.map((habit) => {
                const isFocusedRow = pickerCursor.isFocused('habit:' + habit.id);
                const isSelected = activeTarget?.kind === 'habit' && activeTarget.id === habit.id;
                return (
                  <Pressable
                    key={habit.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={habit.name}
                    onPress={() => selectPickerItem({ key: 'habit:' + habit.id, kind: 'habit', habit })}
                    style={({ pressed }) => [
                      styles.pickerRow,
                      (isFocusedRow || isSelected) && { backgroundColor: colors.accentSoft },
                      pressed && !isSelected && { backgroundColor: colors.surfaceMuted },
                    ]}>
                    <Icon name="repeat" size={18} color={isSelected ? colors.accentText : colors.textMuted} />
                    <Text numberOfLines={1} style={[type.body as TextStyle, styles.pickerLabel, { color: isSelected ? colors.accentText : colors.text }]}>
                      {habit.name}
                    </Text>
                    {isSelected ? <Icon name="check" size={16} color={colors.accentText} /> : null}
                  </Pressable>
                );
              })}
              {!candidates.length && !otherTasks.length && !activeHabits.length ? (
                <Txt tone="muted" style={{ paddingVertical: space.lg }}>
                  {normalizedQuery ? '검색 결과 없음' : '항목 없음'}
                </Txt>
              ) : null}
            </ScrollView>
          </>
        ) : null}
      </Sheet>

      {confirmComplete ? (
        <ConfirmCompleteFocusSheet
          onConfirm={() => stop('completed')}
          onClose={() => setConfirmCompleteSessionId(null)} />
      ) : null}

      {confirmCancel ? (
        <ConfirmCancelFocusSheet
          onSaveComplete={() => {
            setConfirmCancelSessionId(null);
            stop('completed');
          }}
          onDiscard={() => {
            setConfirmCancelSessionId(null);
            stop('cancelled');
          }}
          onClose={() => setConfirmCancelSessionId(null)} />
      ) : null}

      <Sheet visible={!!pickedRecord} onClose={() => setPickedRecord(null)} title="집중 기록">
        {pickedRecord ? (() => {
          const seconds = sessionSeconds(pickedRecord);
          const completed = pickedRecord.status === 'completed';
          const rangeText = formatSessionTimeRange(pickedRecord.started_at, pickedRecord.ended_at, timeZone, personalPrefs.timeFormat);
          return (
            <View style={{ gap: space.sm }}>
              <View style={styles.recordHead}>
                <Txt variant="bodyStrong" style={{ flex: 1 }}>{nameFor(pickedRecord)}</Txt>
                <View style={[styles.statusBadge, { backgroundColor: completed ? colors.accentSoft : colors.surfaceMuted }]}>
                  <Icon name={completed ? 'check-circle' : 'x-circle'} size={13} color={completed ? colors.accentText : colors.textMuted} />
                  <Txt variant="caption" tone={completed ? 'accent' : 'muted'} style={{ fontWeight: '700' }}>
                    {completed ? '완료됨' : '중단됨'}
                  </Txt>
                </View>
              </View>
              <Txt tone="muted" tabular style={{ marginBottom: space.md }}>
                {`${rangeText} · ${formatMinutes(seconds)}`}
              </Txt>
              <Button
                label="이 기록 삭제" kind="danger" icon="trash-2"
                onPress={() => {
                  setConfirmRecordDelete(pickedRecord);
                  setPickedRecord(null);
                }} />
              <Button label="닫기" kind="secondary" onPress={() => setPickedRecord(null)} />
            </View>
          );
        })() : null}
      </Sheet>

      <ConfirmSheet
        visible={!!confirmRecordDelete && !pickedRecord}
        title={confirmRecordDelete?.status === 'completed' ? '집중 기록을 삭제할까요?' : '중단된 기록을 삭제할까요?'}
        message={confirmRecordDelete?.status === 'completed'
          ? '집중 합계에서도 빠지며 되돌릴 수 없습니다.'
          : '삭제한 중단 기록은 되돌릴 수 없습니다.'}
        onConfirm={() => { if (confirmRecordDelete) deleteRecord(confirmRecordDelete); }}
        onClose={() => setConfirmRecordDelete(null)} />

      <ConfirmSheet
        visible={confirmBatchRecordDelete}
        title={selectedRecords.length === 1 ? '집중 기록을 삭제할까요?' : `선택한 집중 기록 ${selectedRecords.length}개를 삭제할까요?`}
        message="집중 합계에서도 빠지며 되돌릴 수 없습니다."
        onConfirm={deleteSelectedRecords}
        onClose={() => setConfirmBatchRecordDelete(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  goalStrip: {
    alignSelf: 'stretch', gap: space.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card,
    paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  goalHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dialEdit: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  // The dial, then its controls, each as wide as the column: the phone layout.
  dialStack: { alignSelf: 'stretch', alignItems: 'center', gap: space.md },
  dialRow: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: space.xl },
  controlsSide: { flex: 1, alignItems: 'center', gap: space.lg },
  targetChipRow: { flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center', maxWidth: '100%' },
  quickChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center', justifyContent: 'center' },
  roundRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  dotsWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  roundDot: { width: 6, height: 6, borderRadius: 3 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  overrideNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  focusSubRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6,
  },
  habitRingBtn: {
    width: HABIT_RING_SIZE,
    height: HABIT_RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.lg,
    minHeight: 38,
  },
  historyBody: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.md,
  },
  monthTotal: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: space.sm },
  // Centred while it fits, and no wider than the screen, so its first chip is never cut off.
  chipRail: { maxWidth: '100%' },
  chartSection: { gap: space.md },
  chartWrap: { position: 'relative' },
  goalHairline: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    opacity: 0.65,
  },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 102 },
  barCol: { flex: 1, alignItems: 'center', gap: 4 },
  barTrack: { height: 64, justifyContent: 'flex-end', width: '100%', alignItems: 'center' },
  barFill: { width: 22, borderRadius: 6 },
  recentSection: { gap: space.xs },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginBottom: space.xs,
  },
  recentHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 0 },
  recentTextBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  strongText: { fontWeight: '700' },
  selectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    marginBottom: space.xs,
  },
  deletePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  recentRowSelectable: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
  },
  recordHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    height: 40,
    marginBottom: space.md,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
  },
  pickerLabel: { flex: 1, minWidth: 0 },
});
