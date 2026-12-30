import { MeditationPanel, ModePicker, useMeditationTab } from '@/features/meditation/Meditation';
import { useTaskKinds } from '@/features/tasks/useTaskKinds';
import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentProps, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard, Platform, Pressable, ScrollView, type ScrollViewInstance, type StyleProp, StyleSheet, Text, type TextStyle, TextInput,
  useWindowDimensions, View, type ViewStyle,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { Checkbox } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { MenuLink, MenuTiles, useMenuStack, ValueBox } from '@/components/MenuParts';
import {
  Button, Chip, Divider, Header, Icon, IconButton, type IconName, Row, Screen, Sheet, Txt,
} from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { periodProgress, requireHabitDay, useHabitActions, useHabitLogs, useHabits } from '@/data/habits';
import { HabitHistoryRetry } from '@/features/habits/HabitHistoryRetry';
import { bySchedule, useSubtaskProgress, useTaskIndex } from '@/data/tasks';
import { BreakIdeasCard, BreakIdeasSheet } from '@/features/breakIdeas/BreakIdeas';
import { resolveHabitFocusLaunch, resolveTaskFocusLaunch } from '@/features/focus/focusLaunch';
import { FocusStarter } from '@/features/focus/FocusStarter';
import { MinuteControl } from '@/features/focus/MinuteControl';
import { MIN_RECORD_SECONDS } from '@/features/focus/model';
import {
  clampInt, FOCUS_LIMITS, type FocusMode, setFocusPrefs, useFocusPrefs,
} from '@/features/focus/prefs';
import { lengthPatch, POMO_PRESETS, pomoSummary, recentLengths } from '@/features/focus/recentLengths';
import { isMeditation } from '@/features/meditation/state';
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
import { AI_ROUTES } from '@/features/ai/routes';
import { KEY_PRIORITY, matchesCombo, useAddShortcut, useKeyHandler, useListCursor, useScreenContext, useScreenFocused, viewStep } from '@/features/keyboard';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { getHabitProgressToday, habitPlannedTotalSets } from '@/features/routineRun/pomodoroProgress';
import { RoutineBar } from '@/features/routineRun/RoutineBar';
import { FOCUS_GOAL_OPTIONS } from '@/features/settings/labels';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceSheet, ToggleRow } from '@/features/settings/SettingsKit';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import {
  dueBucket, formatDuration, formatDurationMinutes, formatMinutes, logicalToday,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import type { Habit, Task } from '@/lib/shared';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

const SIZE = 248;
/** On a short screen, so that 집중 시작 is there without scrolling. */
const SMALL_SIZE = 160;
const STROKE = 7;
const DIAL_CENTER = SIZE / 2;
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

/** As many as fit on one line. Any other length is set right above them. */
const timerPresets = [5, 10, 30, 60] as const;
const roundChoices = [2, 3, 4, 6] as const;

/** Leaf 1-second dial so the surrounding 1,600-line Focus screen does not re-render every second. */
const FocusTimerDial = memo(function FocusTimerDial({
  canConfigure,
  onOpenConfig,
  running,
  isPaused,
  isRunningStopwatch,
  onBreak,
  isLongBreak,
}: {
  canConfigure: boolean;
  onOpenConfig: () => void;
  running: boolean;
  isPaused: boolean;
  isRunningStopwatch: boolean;
  onBreak: boolean;
  isLongBreak: boolean;
}) {
  const { colors } = useTheme();
  const { shown, ratio } = useFocusClock();
  const small = useWindowDimensions().height < 700;
  const size = small ? SMALL_SIZE : SIZE;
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
        width: size, height: size, alignItems: 'center', justifyContent: 'center', marginTop: space.xs,
        opacity: canConfigure && pressed ? 0.75 : 1,
      })}>
      <Svg width={size} height={size} viewBox={`0 0 ${SIZE} ${SIZE}`} style={StyleSheet.absoluteFill}>
        <Circle cx={DIAL_CENTER} cy={DIAL_CENTER} r={DIAL_RADIUS} stroke={colors.border} strokeWidth={STROKE} fill={colors.surface} />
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
        <Txt variant="smallStrong" tone={isPaused || onBreak ? 'default' : 'muted'} style={{ marginBottom: 6 }}>
          {isPaused ? '일시정지'
            : running ? (isRunningStopwatch ? '측정 중' : '집중 중')
              : isLongBreak ? '긴 휴식' : '휴식'}
        </Txt>
      ) : null}
      <Txt
        variant="display" numberOfLines={1} adjustsFontSizeToFit tabular
        maxFontSizeMultiplier={1.1}
        style={{ fontSize: small || shown >= 3600 ? 38 : 54, lineHeight: small ? 46 : 64, letterSpacing: -1, maxWidth: size - 40 }}>
        {formatDuration(shown)}
      </Txt>
      {canConfigure ? <Txt variant="smallStrong" tone="accent">시간 설정</Txt> : null}
    </Pressable>
  );
});

/** ⋯ while a timed session runs: 5분 less when that much is left, and 5분 more while paused, when 취소 has its place. */
function AdjustRows({ paused, onShorten, onExtend }: { paused: boolean; onShorten: () => void; onExtend: () => void }) {
  const { remaining, plannedSeconds } = useFocusClock();
  const canShorten = remaining > 300 && plannedSeconds - 300 >= MIN_RECORD_SECONDS;
  return (
    <>
      {paused ? <Row icon="plus" label="5분 늘리기" labelA11y="집중 시간 5분 늘리기" onPress={onExtend} /> : null}
      {canShorten ? <Row icon="minus" label="5분 줄이기" labelA11y="집중 시간 5분 줄이기" onPress={onShorten} /> : null}
    </>
  );
}

/** Everything beside the one filled button: an outline, on nothing. */
function OutlineButton({ label, icon, onPress, style, accessibilityLabel }: {
  label: string; icon?: IconName; onPress: () => void; style?: StyleProp<ViewStyle>; accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Button label={label} accessibilityLabel={accessibilityLabel} kind="secondary" icon={icon} onPress={onPress}
      style={[styles.outline, { borderColor: colors.control }, style]} />
  );
}

/** The check box with 48 dp to touch, in the room of its drawing. The box inside stays the one a screen reader finds. */
function RoomyCheckbox(props: ComponentProps<typeof Checkbox>) {
  const side = (48 - (props.size ?? 20)) / 2;
  return (
    <Pressable accessible={false} tabIndex={-1} onPress={() => { (props.checked ? haptic.light : haptic.success)(); props.onPress(); }} style={[styles.roomy, { margin: -side }]}>
      <Checkbox {...props} />
    </Pressable>
  );
}

/** What this is for, on one line: a mark to check it off (if any), its name, and the sheet to choose another. */
function TargetRow({ mark, name, detail, done, label, onPress, children }: {
  mark?: ReactNode; name?: string; detail?: string; done?: boolean; label: string; onPress: () => void; children?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.targetRow, { borderColor: colors.border }]}>
      <View style={styles.targetLine}>
        {mark}
        <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { haptic.tap(); onPress(); }}
          style={({ pressed }) => [styles.targetName, pressed && { opacity: 0.7 }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant={name ? 'bodyStrong' : 'body'} numberOfLines={name ? 2 : undefined}
              style={done ? { color: colors.textFaint, textDecorationLine: 'line-through' } : undefined}>
              {name ?? '무엇에 집중할까요?'}
            </Txt>
            {name && detail ? <Txt variant="small" tone="muted" tabular>{detail}</Txt> : null}
          </View>
          {name ? null : <Txt variant="small" tone="muted">정하지 않음</Txt>}
          <Icon name="chevron-right" size={16} color={colors.textMuted} />
        </Pressable>
      </View>
      {children}
    </View>
  );
}

function ConfirmCompleteFocusSheet({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const { netSeconds, plannedSeconds } = useFocusClock();
  return (
    <ConfirmSheet
      visible
      title="집중을 지금 완료할까요?"
      message={netSeconds < MIN_RECORD_SECONDS
        ? '1분 미만 집중은 기록되지 않고 끝나요.'
        : `목표 ${formatMinutes(plannedSeconds)} 중 ${formatMinutes(netSeconds)}만 지났어요.`}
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
          {`${formatMinutes(netSeconds)} 집중했어요. ‘반영 없이 취소’를 누르면 집중 합계에 포함되지 않아요.`}
        </Txt>
        <Button label="저장 후 완료" icon="check" onPress={onSaveComplete} />
        <Button label="반영 없이 취소" kind="danger" icon="trash-2" onPress={onDiscard} />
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

/** The linked habit on the target line: its ring records one, its name opens the sheet. */
const LinkedHabitRow = memo(function LinkedHabitRow({ habit, dayStartHour, onPress }: { habit: Habit; dayStartHour: number; onPress: () => void }) {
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
    <TargetRow
      name={habit.name} detail={logs ? progressText : '–'} label={`${habit.name}, 집중할 일 바꾸기`} onPress={onPress}
      mark={(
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
      )}>
      {isError || (isPaused && !logs) ? <HabitHistoryRetry details={new Map([[habit.id, { logsFailed: true }]])} /> : null}
    </TargetRow>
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
  const flow = useTaskFlow();
  const savedPrefs = useFocusPrefs();
  const setCount = focusSetCount.useValue();
  const personalPrefs = usePersonalPrefs();

  const status = useFocusStatus();
  const {
    running, isPaused, isRunningStopwatch, rest, onBreak, target, activeTarget, durationOverride, effectiveMinutes,
    day, timeZone, todayStats, pomodoroRoundsToday, targetName, pickTargetPending, clearPickTargetPending,
    setTarget, setDurationOverride, targetMode, setTargetMode, start, startFor, togglePause, extendFiveMin, shortenFiveMin, extendBreak, stop, completeFromPill,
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
  const [configBox, setConfigBox] = useState<'sets' | 'rest' | null>(null);
  const stackConfig = useMenuStack();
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

  // A length chosen in the sheet is for the mode a start would use. Back on the owner's stopwatch there is none to choose.
  if (configuring && prefs.mode === 'stopwatch') setConfiguring(false);

  const pickerOpen = picking || (isFocused && pickTargetPending);
  const openConfig = useCallback(() => setConfiguring(true), []);
  const configSheetMaxHeight = Math.max(240, Math.round(windowHeight * 0.64));
  const menuMaxHeight = Math.max(200, Math.round(windowHeight * 0.7));
  /** The suggestion and the rows over the list to choose from. */
  const [pickerTop, setPickerTop] = useState(0);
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

  const pickLength = (minutes: number) => {
    // Pressed again it changes nothing, so breaks set by hand stay.
    if (minutes === effectiveMinutes && durationOverride === null) return;
    setDurationOverride(null);
    setFocusPrefs(lengthPatch(prefs.mode, minutes));
  };

  const closeConfiguring = () => {
    setConfigBox(null);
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
    headerOffset: 24 + pickerTop,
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

  const canConfigure = !running && !onBreak && !plan && prefs.mode !== 'stopwatch';

  const goalMinutes = personalPrefs.focusDailyGoalMinutes;
  const lengths = useMemo(() => recentLengths(sessions ?? [], isMeditation), [sessions]);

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
      enabled: isFocused && !meditating && !choosingGoal && !configuring && !pickerOpen && !confirmCancel && !confirmComplete && !menuOpen,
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

  // With no count chosen nothing ends after these sets: they are the ones up to the long break, so the line says that.
  const toLongBreak = !plan && !countedSets && !onBreak ? `긴 휴식까지 ${rounds - completedInCycle}세트` : null;
  const roundDots = (
    <View
      accessible style={styles.roundRow}
      accessibilityLabel={`${toLongBreak ?? `${rounds}세트 중 ${completedInCycle}세트 완료`}, 휴식 ${shortBreakMinutes}분`}>
      <SetDots done={completedInCycle} total={rounds} />
      <Txt variant="small" tone="muted" tabular>
        {onBreak
          ? `${completedInCycle}/${rounds}세트`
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

  const openPicker = () => setPicking(true);
  /** What the session is, or will be, for. Its own box is data; the name opens the sheet. */
  const targetRow = linkedTask ? (
    <TargetRow
      name={linkedTask.title} detail={linkedTotalSubs > 0 ? `${linkedDoneSubs.length}/${linkedTotalSubs}` : undefined}
      label={`${linkedTask.title}, 집중할 일 바꾸기`} onPress={openPicker}
      mark={(
        <RoomyCheckbox checked={false} size={24} priority={linkedTask.priority}
          onPress={() => completeLinked(linkedTask)} label={linkedTask.title + ' 완료'} />
      )} />
  ) : linkedHabit ? (
    <LinkedHabitRow habit={linkedHabit} dayStartHour={personalPrefs.dayStartHour} onPress={openPicker} />
  ) : showDone && doneLink ? (
    <TargetRow
      name={doneLink.task.title} done detail="다른 할 일 연결" label="다른 할 일 연결" onPress={openPicker}
      mark={(
        <RoomyCheckbox checked done size={24} priority={doneLink.task.priority}
          onPress={() => reopenLinked(doneLink.task)} label={doneLink.task.title + ' 완료 취소'} />
      )} />
  ) : (
    <TargetRow name={targetName} label={targetName ? `${targetName}, 집중할 일 바꾸기` : '무엇에 집중할까요?, 정하지 않음'} onPress={openPicker} />
  );
  const goalText = goalMinutes > 0 ? ` / ${formatDurationMinutes(goalMinutes)}` : '';
  const openRecords = () => router.push('/focus-records');

  return (
    <Screen>
      <Header
        title="집중"
        right={(
          <View style={styles.headerActions}>
            {running ? null : <AssistantButton />}
            {!meditating && <IconButton
              name="more-horizontal"
              label="더 보기"
              onPress={() => { haptic.tap(); setMenuOpen(true); }}
              color={colors.textMuted}
            />}
            {running ? null : <IconButton name="settings" label="설정" onPress={() => router.push('/settings')} color={colors.textMuted} />}
          </View>
        )} />
      <ScrollView ref={scrollRef} contentContainerStyle={styles.page}>
        {running || meditation.live ? null : <View style={styles.routineBar}><RoutineBar wake={false} /></View>}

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
          />

          <View style={sideBySide ? styles.controlsSide : styles.dialStack}>
            {sideBySide ? modePicker : null}
            {running ? (
              <>
                {runningSet ? (
                  <View accessible style={styles.roundRow} accessibilityLabel={pomoCopy.set(runningSet.current, runningSet.total)}>
                    <SetDots done={runningSet.current - 1} total={runningSet.total} />
                    <Txt variant="small" tone="muted" tabular>{pomoCopy.set(runningSet.current, runningSet.total)}</Txt>
                  </View>
                ) : null}
                {targetRow}
                <View style={styles.actions}>
                  <Button
                    label={isPaused ? '이어하기' : '일시정지'}
                    icon={isPaused ? 'play' : 'pause'}
                    onPress={() => togglePause()} />
                  <View style={styles.pair}>
                    {isPaused ? <OutlineButton label="취소" icon="x" onPress={requestCancel} style={styles.half} />
                      : isRunningStopwatch ? null
                        : <OutlineButton label="+5분" accessibilityLabel="집중 시간 5분 늘리기" onPress={extendFiveMin} style={styles.half} />}
                    <OutlineButton label={isRunningStopwatch ? '기록 완료' : '완료'} icon="check" onPress={requestComplete} style={styles.half} />
                  </View>
                </View>
              </>
            ) : onBreak && rest ? (
              <>
                {roundDots}
                {targetRow}
                <View style={styles.actions}>
                  <Button label="집중 시작" icon="play" onPress={() => start()} />
                  <View style={styles.pair}>
                    <OutlineButton label="+1분" accessibilityLabel="휴식 1분 늘리기" onPress={() => extendBreak(1)} style={styles.short} />
                    <OutlineButton label="+5분" accessibilityLabel="휴식 5분 늘리기" onPress={() => extendBreak(5)} style={styles.short} />
                    <OutlineButton label="휴식 건너뛰기" onPress={endRest} style={styles.half} />
                  </View>
                </View>
              </>
            ) : (
              <>
                {plan ? (
                  <View style={styles.planNote}>
                    {roundDots}
                    <Txt variant="small" tone="muted">{pomoCopy.note}</Txt>
                    <Button kind="ghost" label={pomoCopy.skip} onPress={skipPlan} />
                  </View>
                ) : prefs.mode === 'stopwatch' ? null : (
                  <>
                    {prefs.mode === 'pomodoro' ? (
                      <Txt variant="small" tone="muted" tabular style={{ textAlign: 'center' }}>
                        {pomoSummary(effectiveMinutes, shortBreakMinutes, countedSets)}
                      </Txt>
                    ) : null}
                    <View style={styles.lengths}>
                      {lengths.map((minutes) => (
                        <Chip
                          key={minutes} label={`${minutes}분`} selected={effectiveMinutes === minutes} style={styles.length}
                          onPress={() => pickLength(minutes)} />
                      ))}
                    </View>
                  </>
                )}
                {targetRow}
                <View style={styles.actions}>
                  <Button label="집중 시작" icon="play" onPress={() => start()} />
                </View>
              </>
            )}
            {linkedTotalSubs > 0 ? (
              <View style={{ alignSelf: 'stretch' }}>
                {linkedOpenSubs.map((sub) => (
                  <View key={sub.id} style={styles.focusSubRow}>
                    <RoomyCheckbox
                      checked={false} size={20} priority={sub.priority}
                      onPress={() => flow.complete(sub)} label={sub.title + ' 완료'} />
                    <Txt numberOfLines={2} style={{ flex: 1 }}>{sub.title}</Txt>
                  </View>
                ))}
                {linkedDoneSubs.map((sub) => (
                  <View key={sub.id} style={styles.focusSubRow}>
                    <RoomyCheckbox
                      checked done size={20} priority={sub.priority}
                      onPress={() => flow.reopen(sub)} label={sub.title + ' 완료 취소'} />
                    <Txt numberOfLines={1} style={{ flex: 1, color: colors.textFaint, textDecorationLine: 'line-through' }}>
                      {sub.title}
                    </Txt>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>

        {onBreak && rest ? (
          <BreakIdeasCard
            key={rest.nextSessionId ?? rest.endsAt}
            restEndsAt={rest.endsAt}
            breakKey={rest.nextSessionId ?? rest.endsAt} />
        ) : null}

        <PracticeRow day={status.day.toString()} target={activeTarget} focusId={running?.id
          ?? (!activeTarget && sessions?.[0]?.status === 'completed' ? sessions[0].id : undefined)} />
        </>}

        {running || meditation.live ? null : (
          <Pressable
            accessibilityRole="button" accessibilityHint="집중 기록 보기"
            accessibilityLabel={`오늘 ${formatMinutes(todayStats.seconds)}${goalText}`}
            onPress={() => { haptic.tap(); openRecords(); }}
            style={({ pressed }) => [styles.todayRow, pressed && { opacity: 0.7 }]}>
            <Txt variant="small" tone="muted" tabular style={{ flex: 1 }}>{`오늘 ${formatMinutes(todayStats.seconds)}${goalText}`}</Txt>
            <Icon name="chevron-right" size={16} color={colors.textMuted} />
          </Pressable>
        )}
      </ScrollView>

      {editingBreakIdeas ? (
        <BreakIdeasSheet visible onClose={() => setEditingBreakIdeas(false)} />
      ) : null}

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        {menuOpen ? (
          <ScrollView style={{ maxHeight: menuMaxHeight }}>
            {running && !isRunningStopwatch ? (
              <AdjustRows paused={isPaused} onShorten={fromMenu(shortenFiveMin)} onExtend={fromMenu(extendFiveMin)} />
            ) : null}
            {/* 완료 starts the break, and the ring of a habit only checks it in: the two ways to end that do neither. */}
            {running && linkedHabit ? (
              <Row icon="check-circle" label="습관 완료" detail="집중도 함께 완료" onPress={fromMenu(() => completeFromPill())} />
            ) : null}
            {running && !isRunningStopwatch ? (
              <Row icon="square" label="기록하고 끝내기" detail="휴식 없이" detailBelow={stackConfig} onPress={fromMenu(() => stop('completed', { skipRest: true }))} />
            ) : null}
            {running ? (
              <>
                {isRunningStopwatch && !linkedHabit ? null : <Divider />}
                {/* 앱 차단, 하루 집중 목표 and 쉬는 시간에 할 것 are in 집중 설정: nothing to look through during a session. */}
                <MenuTiles>
                  <MenuLink icon="bar-chart-2" label="집중 기록 보기" onPress={fromMenu(openRecords)} />
                  <MenuLink icon="sliders" label="집중 설정" onPress={fromMenu(() => router.push('/settings/focus'))} />
                </MenuTiles>
                <MenuTiles>
                  <MenuLink icon="message-circle" label="에일리" onPress={fromMenu(() => router.push(AI_ROUTES.hub))} />
                  <MenuLink icon="settings" label="설정" onPress={fromMenu(() => router.push('/settings'))} />
                </MenuTiles>
              </>
            ) : (
              <>
                <Row icon="bar-chart-2" label="집중 기록 보기" onPress={fromMenu(openRecords)} />
                {canConfigure ? (
                  <Row
                    icon="clock" label="타이머 시간"
                    detail={prefs.mode === 'pomodoro' ? `${prefs.focusMinutes}분 · 휴식 ${prefs.shortBreakMinutes}분` : `${prefs.timerMinutes}분`}
                    onPress={fromMenu(() => setConfiguring(true))} />
                ) : null}
                {Platform.OS === 'android' ? (
                  <Row icon="shield" label="집중 중 앱 차단" onPress={fromMenu(() => router.push('/focus-block'))} />
                ) : null}
                <Row icon="target" label="하루 집중 목표" detail={goalMinutes ? formatDurationMinutes(goalMinutes) : '꺼짐'}
                  onPress={fromMenu(() => setChoosingGoal(true))} />
                <Row icon="coffee" label="쉬는 시간에 할 것" onPress={fromMenu(() => setEditingBreakIdeas(true))} />
                <Row icon="sliders" label="집중 설정" onPress={fromMenu(() => router.push('/settings/focus'))} />
              </>
            )}
          </ScrollView>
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
              {durationOverride !== null ? (
                <View style={styles.overrideNote}>
                  <Txt variant="small" tone="muted" tabular style={{ flex: 1 }}>지금은 {durationOverride}분 적용</Txt>
                  <Button kind="ghost" label="원래대로" onPress={() => {
                    setDurationOverride(null);
                    if (target) setTargetMode(target.id, null);
                  }} />
                </View>
              ) : null}
              {prefs.mode === 'pomodoro' ? (
                <>
                  <MinuteControl
                    label="집중 시간" value={effectiveMinutes} min={FOCUS_LIMITS.focus.min} max={FOCUS_LIMITS.focus.max} step={5}
                    onChange={(focusMinutes) => {
                      setDurationOverride(null);
                      setFocusPrefs({ focusMinutes });
                    }} />
                  <View style={styles.sheetChips}>
                    {POMO_PRESETS.map(({ focus }) => (
                      <Chip key={focus} label={`${focus}분`} selected={effectiveMinutes === focus} style={[styles.sheetLength, stackConfig && styles.sheetLengthLarge]}
                        onPress={() => pickLength(focus)} />
                    ))}
                  </View>
                  <MenuTiles>
                    <ValueBox label="반복 횟수" value={setCount ? `${setCount}세트` : '계속 반복'} open={configBox === 'sets'}
                      onPress={() => setConfigBox(configBox === 'sets' ? null : 'sets')} />
                    <ValueBox label="휴식" value={`${prefs.shortBreakMinutes}분 · 긴 ${prefs.longBreakMinutes}분`} open={configBox === 'rest'}
                      onPress={() => setConfigBox(configBox === 'rest' ? null : 'rest')} />
                  </MenuTiles>
                  {configBox === 'sets' ? (
                    <View style={[styles.sheetChips, !stackConfig && styles.setChips]} accessibilityRole="radiogroup" accessibilityLabel="반복 횟수">
                      {[null, ...SET_COUNTS].map((count) => (
                        <Chip
                          key={count ?? 0} radio label={count ? `${count}세트` : '계속 반복'} selected={setCount === count}
                          style={[styles.sheetLength, stackConfig ? styles.sheetLengthLarge : styles.setChip]}
                          onPress={() => focusSetCount.set(count)} />
                      ))}
                    </View>
                  ) : configBox === 'rest' ? (
                    <>
                      <MinuteControl
                        label="짧은 휴식" value={prefs.shortBreakMinutes} min={FOCUS_LIMITS.shortBreak.min} max={FOCUS_LIMITS.shortBreak.max} step={1}
                        onChange={(shortBreakMinutes) => setFocusPrefs({ shortBreakMinutes })} />
                      <MinuteControl
                        label="긴 휴식" value={prefs.longBreakMinutes} min={FOCUS_LIMITS.longBreak.min} max={FOCUS_LIMITS.longBreak.max} step={5}
                        onChange={(longBreakMinutes) => setFocusPrefs({ longBreakMinutes })} />
                      <View style={{ gap: space.sm }}>
                        <Txt variant="bodyStrong">긴 휴식 주기</Txt>
                        {toLongBreak ? <Txt variant="small" tone="muted" tabular>{toLongBreak}</Txt> : null}
                        <View style={styles.sheetChips}>
                          {roundChoices.map((count) => (
                            <Chip
                              key={count} label={`${count}세트`} accessibilityLabel={`긴 휴식 주기 ${count}세트`} selected={prefs.roundsBeforeLongBreak === count} style={[styles.sheetLength, stackConfig && styles.sheetLengthLarge]}
                              onPress={() => setFocusPrefs({ roundsBeforeLongBreak: count })} />
                          ))}
                        </View>
                      </View>
                      <ToggleRow
                        label="휴식 후 자동 시작"
                        description="휴식이 끝나면 다음 집중을 바로 시작해요."
                        value={prefs.autoNextFocus}
                        onValueChange={(autoNextFocus) => setFocusPrefs({ autoNextFocus })} />
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  <MinuteControl
                    label="타이머 시간" value={effectiveMinutes} min={FOCUS_LIMITS.focus.min} max={FOCUS_LIMITS.focus.max} step={5}
                    onChange={(timerMinutes) => {
                      setDurationOverride(null);
                      setFocusPrefs({ timerMinutes });
                    }} />
                  <View style={styles.sheetChips}>
                    {timerPresets.map((preset) => (
                      <Chip
                        key={preset} label={preset >= 60 && preset % 60 === 0 ? `${preset / 60}시간` : `${preset}분`}
                        selected={effectiveMinutes === preset} style={[styles.sheetLength, stackConfig && styles.sheetLengthLarge]}
                        onPress={() => pickLength(preset)} />
                    ))}
                  </View>
                </>
              )}
            </ScrollView>
            <Button label="완료" onPress={closeConfiguring} style={{ marginTop: space.md }} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={pickerOpen} onClose={closePicking} title="집중할 일">
        {pickerOpen ? (
          <>
            <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
              <Icon name="search" size={16} color={colors.textFaint} />
              <TextInput
                value={pickerQuery}
                onChangeText={setPickerQuery}
                placeholder="할 일·습관 검색"
                placeholderTextColor={colors.textFaint}
                accessibilityLabel="집중할 일 검색"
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
              <View onLayout={(event) => setPickerTop(event.nativeEvent.layout.height)}>
              {!activeTarget && !normalizedQuery && !running && !onBreak && habits ? (
                <FocusStarter tasks={tasks} habits={habits} onStart={closePicking} onLink={(kind, id) => {
                  const task = kind === 'task' ? byId.get(id) : undefined;
                  const habit = kind === 'habit' ? habits.find(item => item.id === id) : undefined;
                  if (task) selectPickerItem({ key: 'task:' + id, kind: 'task', task });
                  else if (habit) selectPickerItem({ key: 'habit:' + id, kind: 'habit', habit });
                }} />
              ) : null}
              {(linkedTask || linkedHabit) && !normalizedQuery ? (
                <Row
                  icon="info" label="자세히 보기" detail={targetName}
                  onPress={() => {
                    closePicking();
                    if (linkedTask) router.push({ pathname: '/task/[id]', params: { id: linkedTask.id } });
                    else if (linkedHabit) router.push({ pathname: '/habit/[id]', params: { id: linkedHabit.id } });
                  }} />
              ) : null}
              {activeTarget && !normalizedQuery ? (
                <Row
                  icon="x"
                  label="연결 해제"
                  onPress={() => {
                    haptic.tap();
                    setTarget(null);
                    closePicking();
                  }} />
              ) : null}
              </View>
              {candidates.length ? <Txt variant="smallStrong" tone="muted">오늘 할 일</Txt> : null}
              {candidates.map(renderPickerTask)}
              {otherTasks.length ? <Txt variant="smallStrong" tone="muted" style={{ marginTop: space.md }}>다른 할 일</Txt> : null}
              {otherTasks.map(renderPickerTask)}
              {activeHabits.length ? <Txt variant="smallStrong" tone="muted" style={{ marginTop: space.md }}>습관</Txt> : null}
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
                  {normalizedQuery ? '검색 결과가 없어요.' : '아직 할 일이나 습관이 없어요.'}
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingTop: space.xs, paddingBottom: space.xl, gap: space.lg, alignItems: 'center' },
  routineBar: { alignSelf: 'stretch', marginHorizontal: -space.lg, marginTop: -space.sm },
  // The dial, then its controls, each as wide as the column: the phone layout.
  dialStack: { alignSelf: 'stretch', alignItems: 'center', gap: space.lg },
  dialRow: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: space.xl },
  controlsSide: { flex: 1, alignItems: 'center', gap: space.lg },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  roundRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  dotsWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  roundDot: { width: 6, height: 6, borderRadius: 3 },
  planNote: { alignSelf: 'stretch', alignItems: 'center', gap: space.sm },
  lengths: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm },
  length: { minHeight: 48, minWidth: 64, justifyContent: 'center' },
  sheetChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Four on one line, equally wide; as wide as their words where large text needs two lines.
  sheetLength: { minHeight: 48, minWidth: 64, paddingHorizontal: space.sm, flexGrow: 1, flexBasis: 64, justifyContent: 'center' },
  sheetLengthLarge: { flexBasis: 'auto' },
  // Five on one line, as wide as their words.
  setChips: { gap: 6 },
  setChip: { flexBasis: 'auto', minWidth: 48, paddingHorizontal: 6 },
  targetRow: { alignSelf: 'stretch', borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  targetLine: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  targetName: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  actions: { alignSelf: 'stretch', gap: space.md },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  outline: { backgroundColor: 'transparent', borderWidth: 1, paddingHorizontal: space.lg },
  half: { flexGrow: 1, flexBasis: 120 },
  short: { flexGrow: 1 },
  todayRow: { alignSelf: 'stretch', minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  roomy: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  overrideNote: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  focusSubRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48, paddingVertical: space.sm },
  habitRingBtn: {
    width: HABIT_RING_SIZE,
    height: HABIT_RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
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
