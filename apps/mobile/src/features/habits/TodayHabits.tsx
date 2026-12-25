import { OpenAppButton, useRoomForAppButton } from '@/features/appLink/AppLink';
import { appLinksAvailable, openHabitApp } from '@/features/appLink/launch';
import { habitApp, type LinkedApp } from '@/features/appLink/model';
import { HabitSteps } from '@/features/habitSteps/HabitSteps';
import { router } from 'expo-router';
import { type ComponentProps, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, useWindowDimensions, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Extrapolation, interpolate, type SharedValue, useAnimatedReaction, useAnimatedStyle,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Later } from '@/components/Later';
import { closeOtherOpenSwipe, registerOpenSwipe, unregisterOpenSwipe, useSortableRow } from '@/components/SortableList';
import { Icon, type IconName, SectionCard, Txt, useRowBackground } from '@/components/ui';
import { periodProgress, requireHabitDay, useHabitActions, type useHabitDetails, useHabits } from '@/data/habits';
import { useFocusPrefs } from '@/features/focus/prefs';
import { useStartHabitFocus } from '@/features/focus/runtime';
import { minutesLabel, normalizePomodoro } from '@/features/routineRun/durations';
import type { LongBreakRule } from '@/features/routineRun/plan';
import {
  formatHabitSetBadge, getHabitSetProgress, habitPlannedTotalSets, pomodoroProgressStore,
} from '@/features/routineRun/pomodoroProgress';
import { routineRunsAvailable, startRoutineRun, startSingleRoutineRun } from '@/features/routineRun/run';
import type { SwipeAction as SwipeActionKind, SwipeRightSecondary } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { useLogicalTodayKey } from '@/lib/clock';
import { logicalToday } from '@/lib/dates';
import { gridColumns } from '@/lib/layout';
import { useLayout } from '@/lib/layoutContext';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLog, Priority } from '@/lib/shared';
import { CARD_INSET, fontFamily, priorityTone, space, type, useTheme } from '@/theme';

import { WAKE } from './chain';
import { checkInLabel, checkInMessage, habitDateLabel, nextCheckIn } from './checkIn';
import { habitLook, sharedNameIds, startDateLabel } from './display';
import { dayMet, dayTarget } from './goal';
import { HabitAdjustSheet, showHabitUndoToast } from './HabitCard';
import { HABIT_TIME_GROUPS, useHabitMetaMap } from './habitMeta';
import { habitTimeGroup } from './layout';
import { habitFoldSize, habitPriority } from './priority';
import { weekdaysLabel } from './schedule';

const SIZE = 40;
const STROKE = 1.5;
const R = (SIZE - STROKE * 2) / 2;
const LENGTH = 2 * Math.PI * R;

/** Matches `Checkbox.tsx` visual metrics (20×20 rounded square, radius 5, border 1.8) across 할 일 and 목록. */
const ROW_CHECK_SIZE = 20;
const ROW_CHECK_RADIUS = Math.round(ROW_CHECK_SIZE * 0.25);
const ROW_CHECK_BORDER = 1.8;
const ROW_CHECK_INNER = ROW_CHECK_SIZE - ROW_CHECK_BORDER * 2;
const CHECK_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 2 } as const;

const SWIPE_LEFT_THRESHOLD = 72;
const SWIPE_RIGHT_THRESHOLD = 40;
const SWIPE_ACTIVE_OFFSET = 14;

type AnySwipeAction = SwipeActionKind | SwipeRightSecondary;
type HabitSwipeKey = 'complete' | 'focus' | 'adjust' | 'skip';

interface HabitSwipeVisual {
  key: HabitSwipeKey;
  icon: IconName;
  label: string;
  color: string;
  foreground: string;
}

function triggerSwipeThresholdHaptic() {
  haptic.tap();
}

function SwipeIconMotion({ translation, side, threshold, children }: {
  translation: SharedValue<number>; side: 'left' | 'right'; threshold: number; children: ReactNode;
}) {
  const anim = useAnimatedStyle(() => {
    const dist = side === 'left' ? translation.value : -translation.value;
    if (dist <= 0) return { opacity: 0, transform: [{ scale: 0.75 }] };
    return {
      opacity: interpolate(dist, [0, threshold * 0.7, threshold], [0.55, 0.92, 1], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(dist, [0, threshold * 0.85, threshold], [0.75, 1, 1.1], Extrapolation.CLAMP) }],
    };
  }, [side, threshold, translation]);
  return <Animated.View style={anim}>{children}</Animated.View>;
}

function SwipeSide({ translation, side, threshold, style, children }: {
  translation: SharedValue<number>; side: 'left' | 'right'; threshold: number;
  style: ComponentProps<typeof Animated.View>['style']; children: ReactNode;
}) {
  useAnimatedReaction(
    () => (side === 'left' ? translation.value >= threshold : translation.value <= -threshold),
    (crossed, prev) => {
      if (crossed && !prev) {
        scheduleOnRN(triggerSwipeThresholdHaptic);
      }
    },
    [side, threshold, translation],
  );
  const shown = useAnimatedStyle(() => {
    const dist = side === 'left' ? translation.value : -translation.value;
    if (dist <= 0) return { opacity: 0 };
    return {
      opacity: interpolate(dist, [0, threshold * 0.45, threshold], [0.45, 0.9, 1], Extrapolation.CLAMP),
    };
  }, [side, threshold, translation]);
  return <Animated.View style={[style, shown]}>{children}</Animated.View>;
}

function SwipeActionButton({ icon, label, color, foreground, translation, threshold, onPress }: {
  icon: IconName; label: string; color: string; foreground: string;
  translation: SharedValue<number>; threshold: number; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.swipeAction, { backgroundColor: color }]}>
      <SwipeIconMotion translation={translation} side="right" threshold={threshold}>
        <Icon name={icon} size={20} color={foreground} />
      </SwipeIconMotion>
      <Text style={[styles.swipeActionLabel, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * One habit as a 40 px circle: its emoji (or first letter) inside a ring. A thin `control` ring while nothing is
 * logged, an arc for a partial day, and a check mark once today is complete.
 */
const HabitCircle = memo(function HabitCircle({ priority, habit, emoji, ratio, settled, weeklyGoalMet, readOnly, onPress, onLongPress }: {
  priority: Priority; habit: Habit; emoji?: string; ratio: number; settled: boolean; weeklyGoalMet: boolean; readOnly: boolean; onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors } = useTheme();
  const tone = priorityTone(colors, priority);
  const ring = useRowBackground();
  const c = SIZE / 2;
  return (
    <Pressable
      accessibilityRole="checkbox" aria-checked={settled || (ratio > 0 ? 'mixed' : false)}
      accessibilityLabel={taskA11yLabel(readOnly ? habit.name : checkInLabel(habit, settled, weeklyGoalMet), priority)}
      accessibilityState={{ disabled: readOnly }} disabled={readOnly}
      hitSlop={4} onPress={onPress} onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.habit, { opacity: readOnly ? 0.55 : pressed ? 0.7 : 1 }]}>
      <View style={styles.circle}>
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          {settled ? (
            <Circle cx={c} cy={c} r={R} fill={priority < 4 ? tone.soft : colors.accentRamp[0]} stroke={tone.fill} strokeWidth={STROKE} />
          ) : (
            <>
              <Circle cx={c} cy={c} r={R} fill={priority < 4 ? tone.soft : 'none'} stroke={priority < 4 && ratio > 0 ? colors.border : tone.mark} strokeWidth={priority < 4 ? STROKE : 1} />
              {ratio > 0 ? (
                <Circle
                  cx={c} cy={c} r={R} fill="none" stroke={tone.fill} strokeWidth={STROKE * 1.4} strokeLinecap="round"
                  strokeDasharray={`${LENGTH * Math.min(1, ratio)} ${LENGTH}`} transform={`rotate(-90 ${c} ${c})`} />
              ) : null}
            </>
          )}
        </Svg>
        {emoji ? (
          <Text style={styles.emoji} allowFontScaling={false}>{emoji}</Text>
        ) : (
          <Text style={[type.smallStrong as TextStyle, { color: settled ? colors.text : colors.textMuted }]} allowFontScaling={false}>
            {Array.from(habit.name.trim())[0] ?? ''}
          </Text>
        )}
        {settled ? (
          <View pointerEvents="none" accessible={false}
            style={[styles.check, { backgroundColor: tone.fill, borderColor: ring }]}>
            <Icon name="check" size={10} color={colors.onAccent} />
          </View>
        ) : null}
      </View>
      <Txt variant="smallStrong" numberOfLines={2} style={styles.habitName}><PriorityMark priority={priority} />{habit.name}</Txt>
      {weeklyGoalMet ? <Txt variant="caption" tone="muted">주간 달성</Txt> : null}
    </Pressable>
  );
});

/** How one habit stands on its day, and what a tap and a hold do to it (TodayHabits, 오늘's mixed list). */
export interface HabitDay {
  priority: Priority;
  habit: Habit;
  date: string;
  settled: boolean;
  /** Quiet meta on a list row (chain, duration, weekdays, multi-count/weekly, time group); empty for plain daily rows. */
  countLabel: string;
  /** Dedicated progress/goal pill (`3/8회`, `주 2/3회`, `1/3세트`) pinned on the right so long titles never truncate it. */
  goalLabel: string;
  /** Quiet secondary metadata (`기상 후 · 25분 · 평일`) shown beneath the title when present. */
  metaLabel: string;
  /** Keep disambiguation and set progress even when the time or schedule is redundant. */
  essentialMeta: string;
  emoji?: string;
  todayCount: number;
  ratio: number;
  weeklyGoalMet: boolean;
  /** A tap: check in (with 실행 취소), or the adjust sheet for a multi-count habit already met. */
  press: () => void;
  /** A hold: HabitAdjustSheet (set today's count, skip, undo). */
  adjust: () => void;
  /** Marks today as skipped with a 1-tap 실행 취소 undo toast. */
  skip: () => void;
  /** A day ahead (할 일 on a later date): shown, not checked in. */
  readOnly: boolean;
  /** The one app the row's own button opens. */
  app?: LinkedApp;
}

/**
 * Each habit's day (`days`, keyed by habit id, in the habits' order) and the one HabitAdjustSheet they share (`sheet`,
 * to be rendered once). A habit whose time zone has no date yet is left out.
 */
export function useHabitDays(
  habits: Habit[], details: ReturnType<typeof useHabitDetails>, dates: ReadonlyMap<string, string>, readOnly = false,
) {
  const { data: allHabits } = useHabits();
  const habitMeta = useHabitMetaMap();
  const pomodoroProgress = pomodoroProgressStore.useValue();
  const { startOfWeek, dayStartHour } = usePersonalPrefs();
  const todayKey = useLogicalTodayKey(dayStartHour);
  const actions = useHabitActions();
  const [adjusting, setAdjusting] = useState<{ habit: Habit; date: string; todayLog?: HabitLog } | null>(null);
  const closeAdjusting = useCallback(() => setAdjusting(null), []);

  const days = useMemo(() => {
    const universe = allHabits ?? habits;
    const nameById = new Map(universe.map((item) => [item.id, item.name]));
    const knownIds = new Set(universe.map((item) => item.id));
    const twins = sharedNameIds(habits);
    const currentYear = Number(todayKey.slice(0, 4));
    const todayByTz = new Map<string, string>();
    const map = new Map<string, HabitDay>();

    for (const habit of habits) {
      const date = dates.get(habit.timezone);
      if (!date) continue;
      let todayIso = todayByTz.get(habit.timezone);
      if (!todayIso) {
        todayIso = logicalToday(habit.timezone, dayStartHour).toString();
        todayByTz.set(habit.timezone, todayIso);
      }
      const logs = details.get(habit.id)?.logs ?? [];
      const todayLog = logs.find((log) => log.log_date === date);
      const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
      const weekly = habit.cadence === 'weekly';
      const progress = weekly ? periodProgress(habit, logs, date, startOfWeek) : todayCount;
      const settled = dayMet(habit, todayLog);
      const isMultiDaily = !weekly && habit.target_count > 1;
      const dateLabel = habitDateLabel(date, todayIso);
      // A long press opens the same sheet as on the habit card: set today's count, skip, or undo a check-in.
      const adjust = () => {
        const latest = !readOnly && requireHabitDay(habit, date);
        if (!latest) return;
        haptic.medium();
        setAdjusting({ habit, date, todayLog: latest.todayLog });
      };
      const skip = () => {
        const latest = !readOnly && requireHabitDay(habit, date);
        if (!latest) return;
        const { todayLog } = latest;
        const prevStatus = todayLog?.status ?? null;
        const prevCount = todayLog?.count ?? 0;
        haptic.tap();
        actions.setLog({ habitId: habit.id, date, status: 'skipped', count: 0 });
        showHabitUndoToast(`‘${habit.name}’ ${dateLabel} 건너뛰었습니다.`, () => {
          actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
        });
      };
      const press = () => {
        const latest = !readOnly && requireHabitDay(habit, date);
        if (!latest) return;
        const { todayLog, todayCount, progress } = latest;
        if (isMultiDaily && dayMet(habit, todayLog)) {
          haptic.tap();
          setAdjusting({ habit, date, todayLog });
          return;
        }
        const prevStatus = todayLog?.status ?? null;
        const prevCount = todayLog?.count ?? 0;
        const next = nextCheckIn(habit, todayCount, progress);
        if (next.reaches) haptic.success();
        else haptic.light();
        actions.setLog({ habitId: habit.id, date, status: next.status, count: next.count });
        showHabitUndoToast(checkInMessage(habit, progress, next.count, dateLabel), () => {
          actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
        }, next.reaches);
      };

      const meta = habitMeta[habit.id];
      const emoji = habitLook(habit.name, meta).emoji;
      const chainPart = meta?.after === WAKE
        ? '기상 후'
        : meta?.after && nameById.has(meta.after)
          ? `${nameById.get(meta.after)} 후`
          : '';
      const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
      const totalSets = habitPlannedTotalSets(meta?.pomodoro);
      const setProgress = !readOnly && !settled
        ? getHabitSetProgress(pomodoroProgress, date, habit.id, totalSets)
        : null;
      const partialSetBadge = formatHabitSetBadge(setProgress);
      const durationPart = pomodoro
        ? pomodoro.subjects && pomodoro.subjects.length >= 2
          ? `${pomodoro.focus}/${pomodoro.rest} 교차 (${pomodoro.subjects.length}과목)`
          : `${pomodoro.focus}/${pomodoro.rest} 뽀모도로`
        : meta?.minutes
          ? minutesLabel(meta.minutes)
          : '';
      const weekdays = weekdaysLabel(meta?.weekdays, startOfWeek);
      // A day ahead has no progress to show: only how often, never a misleading 0/1.
      const baseGoalLabel = readOnly ? (weekly ? `주 ${habit.target_count}회` : isMultiDaily ? `${habit.target_count}회` : '')
        : weekly ? (!settled && progress >= habit.target_count ? '주간 달성' : `주 ${Math.min(progress, habit.target_count)}/${habit.target_count}회`)
          : isMultiDaily ? `${todayCount}/${habit.target_count}회` : '';
      const goalLabel = details.get(habit.id)?.logsMissing ? '–' : baseGoalLabel || partialSetBadge;
      const extraSetMeta = baseGoalLabel && partialSetBadge ? partialSetBadge : '';
      const group = habitTimeGroup(habit.id, (id) => habitMeta[id], knownIds);
      const groupLabel = group !== 'anytime' ? HABIT_TIME_GROUPS.find((item) => item.key === group)?.label ?? '' : '';
      const twinPart = twins.has(habit.id) ? (groupLabel || startDateLabel(habit.start_date, currentYear)) : '';
      const timePart = !chainPart && !twinPart ? groupLabel : '';
      const metaLabel = [chainPart, extraSetMeta, durationPart, weekdays, twinPart, timePart].filter(Boolean).join(' · ');
      const countRatio = todayCount / dayTarget(habit);
      const setRatio = setProgress && setProgress.isPartial ? setProgress.completedSets / setProgress.totalSets : 0;

      map.set(habit.id, {
        priority: habitPriority(meta), habit, date, settled, emoji, todayCount, ratio: Math.max(countRatio, setRatio),
        goalLabel,
        metaLabel, essentialMeta: [extraSetMeta, twinPart].filter(Boolean).join(' · '),
        countLabel: [metaLabel, goalLabel].filter(Boolean).join(' · '),
        weeklyGoalMet: weekly && progress >= habit.target_count, press, adjust, skip, readOnly,
        app: appLinksAvailable ? habitApp(meta) : undefined,
      });
    }
    return map;
  }, [actions, allHabits, dates, dayStartHour, details, habitMeta, habits, pomodoroProgress, readOnly, startOfWeek, todayKey]);

  const adjustingLog = adjusting
    ? (details.get(adjusting.habit.id)?.logs ?? []).find((log) => log.log_date === adjusting.date)
    : undefined;
  const sheet = (
    <HabitAdjustSheet
      visible={!!adjusting}
      onClose={closeAdjusting}
      habit={adjusting?.habit ?? null}
      date={adjusting?.date ?? ''}
      todayLog={adjustingLog}
    />
  );
  return { days, sheet, habitMeta };
}

/**
 * A habit as a row of 오늘's list, laid out like a task row of 오늘 (TaskRow, variant today): 22 dp mark slot, 46 dp, inset
 * hairline under the title, the title in the task face and a done title in the faint grey. Uses the same rounded-square
 * checkbox language as `Checkbox.tsx` (with a proportional bottom fill for partially completed multi-count habits).
 * Tapping the left checkbox checks in; tapping the body opens `/habit/[id]` (even on read-only future days); swiping
 * obeys the user's personal swipe actions.
 */
export const HabitListRow = memo(function HabitListRow({ day, isLast, hairlineAbove = false, compact, cue, inRun }: {
  day: HabitDay; isLast: boolean; hairlineAbove?: boolean;
  compact?: boolean; cue?: '진행 중' | '다음'; inRun?: boolean;
}) {
  const { colors, taskTitleFace } = useTheme();
  const rowBackground = useRowBackground();
  const prefs = usePersonalPrefs();
  const focusPrefs = useFocusPrefs();
  const startHabitFocus = useStartHabitFocus();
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
  const { dragging, pressBlocked } = useSortableRow();
  const roomForApp = useRoomForAppButton();
  const { app, habit, settled, todayCount, ratio, readOnly, goalLabel } = day;
  const tone = priorityTone(colors, day.priority);
  const metaLabel = compact && (settled || cue === '진행 중') ? day.essentialMeta : day.metaLabel;
  const showPartial = !settled && !readOnly && ratio > 0;
  const checked = settled ? true : todayCount > 0 ? 'mixed' : false;
  const swipe = useRef<SwipeableMethods>(null);
  const swipeToken = useMemo(() => ({ close: () => swipe.current?.close() }), []);
  const swipeActionLock = useRef(false);
  const swipeLockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const swipeOff = readOnly || dragging;
  useEffect(() => {
    if (swipeOff) {
      swipe.current?.close();
      unregisterOpenSwipe(swipeToken);
    }
  }, [swipeOff, swipeToken]);

  useEffect(() => () => {
    unregisterOpenSwipe(swipeToken);
    if (swipeLockTimer.current) {
      clearTimeout(swipeLockTimer.current);
      swipeLockTimer.current = null;
    }
  }, [swipeToken]);

  const lockSwipeAction = useCallback(() => {
    swipeActionLock.current = true;
    if (swipeLockTimer.current) clearTimeout(swipeLockTimer.current);
    swipeLockTimer.current = setTimeout(() => {
      swipeLockTimer.current = null;
      swipeActionLock.current = false;
    }, 350);
  }, []);

  const mapSwipeVisual = (kind: AnySwipeAction, allowSkip: boolean): HabitSwipeVisual | null => {
    if (kind === 'none') return null;
    if (kind === 'complete') {
      return { key: 'complete', icon: 'check', label: '완료', color: colors.accent, foreground: colors.onAccent };
    }
    if (kind === 'focus') {
      return { key: 'focus', icon: 'play', label: '집중', color: colors.accent, foreground: colors.onAccent };
    }
    if (kind === 'schedule' || kind === 'tomorrow') {
      return { key: 'adjust', icon: 'sliders', label: '조절', color: colors.textMuted, foreground: colors.background };
    }
    if (kind === 'delete' && allowSkip) {
      return { key: 'skip', icon: 'skip-forward', label: '건너뛰기', color: colors.textMuted, foreground: colors.background };
    }
    return null;
  };

  const executeSwipeAction = useCallback((key: HabitSwipeKey) => {
    if (swipeActionLock.current || readOnly) return;
    lockSwipeAction();
    if (key === 'complete') {
      day.press();
    } else if (key === 'focus') {
      if (routineRunsAvailable()) {
        if (startRoutineRun(habit.id, longBreakRule, { includeStartIfDone: true })) haptic.success();
      } else {
        haptic.tap();
        startHabitFocus(habit);
      }
    } else if (key === 'adjust') {
      day.adjust();
    } else if (key === 'skip') {
      day.skip();
    }
  }, [day, habit, lockSwipeAction, longBreakRule, readOnly, startHabitFocus]);

  const leftAction = mapSwipeVisual(prefs.swipeLeft, false);
  const rightCandidates = [
    mapSwipeVisual(prefs.swipeRightPrimary, true),
    mapSwipeVisual(prefs.swipeRightSecondary, true),
  ].filter((item): item is HabitSwipeVisual => item !== null);
  const seenRightKeys = new Set<HabitSwipeKey>();
  const rightActions = rightCandidates.filter((item) => {
    if (seenRightKeys.has(item.key)) return false;
    seenRightKeys.add(item.key);
    return true;
  });

  const partialFillHeight = Math.max(3, Math.round(ROW_CHECK_INNER * Math.min(1, ratio)));

  const row = (
    <View style={[styles.listRow, { backgroundColor: cue ? colors.accentSoft : rowBackground }]}>
      {cue ? <View pointerEvents="none" style={[styles.cueRail, { backgroundColor: colors.accent }]} /> : null}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={taskA11yLabel(readOnly ? habit.name : checkInLabel(habit, settled, day.weeklyGoalMet), day.priority)}
        aria-checked={checked} accessibilityState={{ checked, disabled: readOnly }}
        accessibilityHint={[cue, goalLabel].filter(Boolean).join(' · ') || undefined}
        disabled={readOnly}
        hitSlop={CHECK_HIT_SLOP}
        onPressIn={() => closeOtherOpenSwipe(swipeToken)}
        onPress={() => {
          if (!pressBlocked()) day.press();
        }}
        style={({ pressed }) => [styles.listCheck, compact && styles.compactCheck, pressed && !readOnly && { backgroundColor: colors.surfaceMuted }]}>
        <View style={[styles.listMark, readOnly && styles.readOnly]}>
          <View
            style={[
              styles.listCheckbox,
              settled
                ? { borderColor: tone.fill, backgroundColor: tone.fill }
                : showPartial
                  ? { borderColor: tone.fill, backgroundColor: day.priority < 4 ? tone.soft : colors.accentSoft }
                  : { borderColor: tone.mark, backgroundColor: tone.soft },
            ]}>
            {settled ? (
              <Icon name="check" size={14} color={colors.onAccent} />
            ) : showPartial ? (
              <View
                pointerEvents="none"
                style={[styles.listCheckFill, { height: partialFillHeight, backgroundColor: tone.fill }]}
              />
            ) : null}
          </View>
        </View>
      </Pressable>
      <View
        style={[
          styles.listBodyWrap,
          { borderColor: colors.border },
          isLast && { borderBottomWidth: 0 },
          hairlineAbove && { borderTopWidth: StyleSheet.hairlineWidth },
        ]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={taskA11yLabel(`${habit.name} 자세히 보기`, day.priority)}
          onPressIn={() => closeOtherOpenSwipe(swipeToken)}
          onPress={() => {
            if (pressBlocked()) return;
            haptic.tap();
            router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
          }}
          style={({ pressed }) => [
            styles.listBody,
            compact && styles.compactBody,
            readOnly && { paddingRight: space.lg },
            pressed && { backgroundColor: colors.surfaceMuted },
          ]}>
          <View style={styles.listContent}>
            <View style={styles.listTopRow}>
              <View style={styles.listTitleWrap}>
                {day.emoji ? (
                  <Text accessible={false} importantForAccessibility="no" allowFontScaling={false} style={styles.listEmoji}>
                    {day.emoji}
                  </Text>
                ) : null}
                <Text
                  numberOfLines={compact ? 2 : 1}
                  style={[
                    type.taskTitle as TextStyle, taskTitleFace, styles.listTitle,
                    { color: settled || readOnly ? (compact ? colors.textMuted : colors.textFaint) : colors.text },
                    cue && styles.cueTitle,
                    settled && { textDecorationLine: 'line-through' },
                  ]}>
                  <PriorityMark priority={day.priority} muted={settled} />{habit.name}
                </Text>
              </View>
              {goalLabel ? (
                <Txt
                  variant="smallStrong"
                  tone={!readOnly && !settled && (todayCount > 0 || ratio > 0 || day.weeklyGoalMet) ? 'accent' : 'muted'}
                  tabular
                  style={styles.listGoal}>
                  {goalLabel}
                </Txt>
              ) : null}
            </View>
            {cue || metaLabel ? (
              <Txt variant="meta" tone={compact ? 'muted' : 'faint'} numberOfLines={1}>
                {cue ? <Txt variant="metaStrong" tone="accent">{cue}</Txt> : null}
                {cue && metaLabel ? ' · ' : ''}
                {metaLabel}
              </Txt>
            ) : null}
          </View>
        </Pressable>
        {!readOnly && !inRun ? (
          <View style={roomForApp ? styles.listSide : styles.listSideStacked}>
            {app ? (
              <OpenAppButton
                link={app} muted={settled} onPressIn={() => closeOtherOpenSwipe(swipeToken)}
                onPress={() => { if (!pressBlocked() && !swipeActionLock.current) openHabitApp(habit.id, app); }} />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${habit.name} 단일 시작`}
              hitSlop={compact ? 0 : 6}
              onPressIn={() => closeOtherOpenSwipe(swipeToken)}
              onPress={() => {
                if (pressBlocked()) return;
                if (routineRunsAvailable()) {
                  if (startSingleRoutineRun(habit.id, longBreakRule)) haptic.success();
                } else {
                  haptic.tap();
                  startHabitFocus(habit);
                }
              }}
              style={({ pressed }) => [
                styles.singleStartBtn,
                compact && styles.compactStart,
                {
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
                },
              ]}>
              <Icon name="play" size={compact ? 14 : 11} color={settled ? colors.textFaint : compact && !cue ? colors.textMuted : colors.accentText} />
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );

  if (!leftAction && rightActions.length === 0) return row;

  return (
    <Swipeable
      ref={swipe}
      friction={1.25}
      overshootFriction={8}
      leftThreshold={SWIPE_LEFT_THRESHOLD}
      rightThreshold={SWIPE_RIGHT_THRESHOLD}
      enabled={!swipeOff}
      dragOffsetFromLeft={leftAction ? SWIPE_ACTIVE_OFFSET : 9999}
      dragOffsetFromRight={rightActions.length > 0 ? -SWIPE_ACTIVE_OFFSET : -9999}
      onSwipeableOpenStartDrag={() => {
        registerOpenSwipe(swipeToken);
      }}
      onSwipeableClose={() => {
        unregisterOpenSwipe(swipeToken);
      }}
      renderLeftActions={leftAction ? (_progress, translation) => (
        <Later><SwipeSide
          translation={translation}
          side="left"
          threshold={SWIPE_LEFT_THRESHOLD}
          style={[styles.swipeComplete, { backgroundColor: leftAction.color }]}>
          <SwipeIconMotion translation={translation} side="left" threshold={SWIPE_LEFT_THRESHOLD}>
            <Icon name={leftAction.icon} size={22} color={leftAction.foreground} />
          </SwipeIconMotion>
          <Text style={[styles.swipeActionLabel, { color: leftAction.foreground }]}>{leftAction.label}</Text>
        </SwipeSide></Later>
      ) : undefined}
      renderRightActions={rightActions.length > 0 ? (_progress, translation) => (
        <Later><SwipeSide
          translation={translation}
          side="right"
          threshold={SWIPE_RIGHT_THRESHOLD}
          style={styles.swipeActions}>
          {rightActions.map((item) => (
            <SwipeActionButton
              key={item.key}
              icon={item.icon}
              label={item.label}
              color={item.color}
              foreground={item.foreground}
              translation={translation}
              threshold={SWIPE_RIGHT_THRESHOLD}
              onPress={() => {
                swipe.current?.close();
                unregisterOpenSwipe(swipeToken);
                executeSwipeAction(item.key);
              }}
            />
          ))}
        </SwipeSide></Later>
      ) : undefined}
      onSwipeableWillOpen={(direction) => {
        registerOpenSwipe(swipeToken);
        if (direction !== 'right' || !leftAction) return;
        swipe.current?.close();
        unregisterOpenSwipe(swipeToken);
        executeSwipeAction(leftAction.key);
      }}>
      {row}
    </Swipeable>
  );
});

/**
 * Today's habits in 오늘: a "습관" card with one row of circles, scrolling sideways when they overflow, or with
 * `asList` one row per habit that reads as part of the task list (the grouped views; the flat list mixes them into its
 * own sortable rows, TodayList). In circle mode a tap checks in (with 실행 취소) and a long press opens
 * HabitAdjustSheet; in list mode the left checkbox checks in and the row body opens `/habit/[id]`. Nothing when there
 * are no habits.
 */
export const TodayHabits = memo(function TodayHabits({ dated, habits, details, dates, asList = false, afterTasks = false, readOnly = false, dayHabits = habits }: {
  habits: Habit[];
  dated?: boolean;
  /** A day ahead: the habits are shown, not checked in. */
  readOnly?: boolean;
  details: ReturnType<typeof useHabitDetails>;
  dates: ReadonlyMap<string, string>;
  asList?: boolean;
  dayHabits?: Habit[];
  /** As list rows right under task rows in the same card: a hairline above the first, where the last task has none. */
  afterTasks?: boolean;
}) {
  const { days, sheet, habitMeta } = useHabitDays(dayHabits, details, dates, readOnly);
  const { colors } = useTheme();
  const { twoPane, column } = useLayout();
  const { fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const available = (twoPane?.listWidth ?? column.width) - 2 * (CARD_INSET + space.sm) - 2;
  const columns = gridColumns(available, 78 * Math.max(1, fontScale), 2, 8);

  if (!habits.length) return null;

  const shown = habits.map((habit) => days.get(habit.id)).filter((day): day is HabitDay => !!day);
  const doneCount = shown.filter((day) => day.settled).length;
  const goalCount = shown.filter((day) => day.settled || !day.weeklyGoalMet).length;
  const foldSize = habitFoldSize(shown, columns);
  const hidden = shown.length - foldSize;
  const visible = asList || expanded ? shown : shown.slice(0, foldSize);
  const rows = visible.map((day, index) => asList ? (
    <View key={day.habit.id}>
      <HabitListRow day={day} isLast hairlineAbove={index === 0 && afterTasks} />
      <HabitSteps habit={day.habit} date={day.date} dated={dated} readOnly={day.readOnly} divider={index !== shown.length - 1} />
    </View>
  ) : (
    <View key={day.habit.id} style={{ width: `${100 / columns}%` }}>
      <HabitCircle priority={day.priority} habit={day.habit} emoji={habitLook(day.habit.name, habitMeta[day.habit.id]).emoji}
        ratio={day.ratio} settled={day.settled} weeklyGoalMet={day.weeklyGoalMet} readOnly={day.readOnly}
        onPress={day.press} onLongPress={day.adjust} />
    </View>
  ));

  // As list rows they belong to the card around them (오늘 할 일); as circles they are a card of their own.
  if (asList) return <View>{rows}{sheet}</View>;
  return (
    <SectionCard title="습관" count={readOnly ? shown.length : shown.some(day => details.get(day.habit.id)?.logsMissing) ? undefined : goalCount ? `${doneCount}/${goalCount}` : undefined}
      action={hidden > 0 ? (
        <Pressable accessibilityRole="button" aria-expanded={expanded}
          accessibilityLabel={expanded ? '습관 접기' : `습관 ${hidden}개 더 보기`}
          onPress={() => { haptic.tap(); setExpanded((open) => !open); }}
          style={({ pressed }) => [styles.expand, pressed && { opacity: 0.6 }]}>
          <Txt variant="metaStrong" tone="accent">{expanded ? '접기' : `${hidden}개 더 보기`}</Txt>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={colors.accentText} />
        </Pressable>
      ) : undefined}>
      <View style={styles.row}>{rows}</View>
      {visible.map(day => <HabitSteps key={day.habit.id} habit={day.habit} date={day.date} dated={dated} circle cap={1} readOnly={day.readOnly} />)}
      {sheet}
    </SectionCard>
  );
});

const styles = StyleSheet.create({
  expand: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 44 },
  row: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg, paddingHorizontal: space.sm, paddingTop: 4, paddingBottom: space.sm },
  listRow: { flexDirection: 'row', alignItems: 'center' },
  cueRail: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  cueTitle: { fontWeight: '700' },
  compactCheck: { paddingLeft: 12, paddingRight: 8 },
  compactBody: { paddingVertical: 6 },
  compactStart: { width: 44, height: 44, marginLeft: 0, marginRight: 0, borderWidth: 0 },
  listCheck: { paddingLeft: space.lg, paddingRight: space.md, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  listMark: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  listCheckbox: {
    width: ROW_CHECK_SIZE,
    height: ROW_CHECK_SIZE,
    borderRadius: ROW_CHECK_RADIUS,
    borderWidth: ROW_CHECK_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  listCheckFill: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  listSide: { flexDirection: 'row', alignItems: 'center' },
  listSideStacked: { alignItems: 'center' },
  listBodyWrap: {
    flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listBody: {
    flex: 1, minHeight: 46, justifyContent: 'center', paddingVertical: 10, paddingRight: space.xs,
    minWidth: 0,
  },
  singleStartBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 1,
    marginLeft: space.xs,
    marginRight: space.md,
    flexShrink: 0,
  },
  listContent: { gap: 2, minWidth: 0 },
  listTopRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 0 },
  listTitleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  listEmoji: { fontSize: 15, lineHeight: 20 },
  listTitle: { flex: 1 },
  listGoal: { flexShrink: 0 },
  swipeComplete: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.xl },
  swipeActions: { flexDirection: 'row' },
  swipeAction: { width: 76, alignItems: 'center', justifyContent: 'center', gap: 4 },
  swipeActionLabel: { fontFamily, fontSize: 12, fontWeight: '600' },
  readOnly: { opacity: 0.5 },
  habitName: { textAlign: 'center' },
  habit: { paddingHorizontal: 2, gap: 6, alignItems: 'center' },
  circle: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  check: { position: 'absolute', right: 0, bottom: 0, width: 15, height: 15, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 18, lineHeight: 22, textAlign: 'center' },
});
