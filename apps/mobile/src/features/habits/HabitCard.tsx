import { HabitAppRows, OpenAppLine } from '@/features/appLink/AppLink';
import { appLinksAvailable, openHabitApp } from '@/features/appLink/launch';
import { habitApp } from '@/features/appLink/model';
import { confirmCopy } from '@/components/confirmCopy';
import { StepDraft } from '@/features/habitSteps/HabitSteps';
import { stepCopy } from '@/features/habitSteps/copy';
import { showHabitUndoToast } from './undo';
import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { useHoldBlock, useSortableRow } from '@/components/SortableList';
import { leftHold } from '@/components/sortableLogic';
import { Button, Divider, Icon, IconButton, Row, SelectBox, Sheet, Txt, useOnCard } from '@/components/ui';
import { requireHabitDay, useHabitActions } from '@/data/habits';
import { copyHabitsToClipboard } from '@/features/clipboard/itemClipboard';
import { onWeekday } from '@/features/dayType/model';
import { useFocusPrefs } from '@/features/focus/prefs';
import { useStartHabitFocus } from '@/features/focus/runtime';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { useReminderOverrides } from '@/features/reminders/overrides';
import { minutesLabel, normalizePomodoro } from '@/features/routineRun/durations';
import type { LongBreakRule } from '@/features/routineRun/plan';
import {
  formatHabitSetBadge, getHabitSetProgress, habitPlannedTotalSets, useTodayPomodoroProgress,
} from '@/features/routineRun/pomodoroProgress';
import { routineRunsAvailable, startSingleRoutineRun } from '@/features/routineRun/run';
import { priorityShortcut, taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday, type PlainDate, Temporal, weekdayName, weekStart } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import type { Habit, HabitLog, HabitLogStatus, HabitStats, Priority } from '@/lib/shared';
import { priorityTone, radius, space, useMotion, useTheme } from '@/theme';

import { WAKE } from './chain';
import { checkInLabel, checkInMessage, habitDateLabel, nextCheckIn } from './checkIn';
import { habitLook, startDateLabel } from './display';
import { DAY_STATE_LABEL, dayMet, dayState, dayTarget, logsByDate, outsideHabit, periodProgress, weekDates } from './goal';
import { getHabitMetaMap, type HabitMeta, setHabitMeta, useHabitMetaMap } from './habitMeta';
import { habitPriority } from './priority';
import { weekdaysLabel } from './schedule';

export { showHabitUndoToast } from './undo';

const SIZE = 52;
const STROKE = 4;
const THIN = 1.5;
const ADJUST_HIT_SLOP = { top: 8, bottom: 8, left: 2, right: 6 } as const;
const ADD_STEP_HIT_SLOP = { top: 12, bottom: 2, left: 10, right: 6 } as const;
const PLAY_HIT_SLOP = { top: 2, bottom: 8, left: 4, right: 6 } as const;
const DAY_CELL_HIT_SLOP = { top: 6, bottom: 6, left: 1, right: 1 } as const;

function HabitAdjustSheetBody({
  visible,
  onClose,
  habit,
  date,
  todayLog,
  showNavigation,
  onRequestDelete,
}: {
  visible: boolean;
  onClose: () => void;
  habit: Habit;
  date: string;
  todayLog?: HabitLog;
  showNavigation: boolean;
  onRequestDelete: (target: Habit, delayMs: number) => void;
}) {
  const { colors } = useTheme();
  const { sheetDuration } = useMotion();
  const { dayStartHour, singleKeyShortcuts } = usePersonalPrefs();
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
  const reminderOverrides = useReminderOverrides();
  const priority = habitPriority(useHabitMetaMap()[habit.id]);
  const changePriority = (priority: Priority) => {
    setHabitMeta(habit.id, { priority });
    onClose();
  };
  const actions = useHabitActions();

  const requestDelete = () => {
    haptic.warning();
    onRequestDelete(habit, sheetDuration > 0 ? sheetDuration + 20 : 0);
  };

  const isMultiDaily = habit.cadence === 'daily' && habit.target_count > 1;
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const isExcused = todayLog?.status === 'skipped' || todayLog?.status === 'frozen';
  const todayIso = logicalToday(habit.timezone, dayStartHour).toString();
  const dateLabel = habitDateLabel(date, todayIso);
  const datePrefix = dateLabel === '오늘' ? '' : `${dateLabel} `;

  const commit = (
    nextStatus: HabitLogStatus | null,
    nextCount: number,
    message: string,
    closeAfter = true,
  ) => {
    const latest = requireHabitDay(habit, date);
    if (!latest) return;
    const { todayLog, todayCount } = latest;
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    if (closeAfter) onClose();
    actions.setLog({ habitId: habit.id, date, status: nextStatus, count: nextCount });
    showHabitUndoToast(message, () => {
      actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
    }, nextStatus === 'completed' && nextCount > todayCount && nextCount >= habit.target_count);
  };

  const bump = (delta: -1 | 1) => {
    const latest = requireHabitDay(habit, date);
    if (!latest) return;
    const { todayCount } = latest;
    // Never let `-` at 0 accidentally clear a 'skipped' or 'frozen' status; those are changed explicitly.
    if (delta < 0 && todayCount <= 0) return;
    const maxCount = Math.max(habit.target_count * 2, 99);
    const nextCount = Math.max(0, Math.min(maxCount, todayCount + delta));
    if (nextCount === todayCount) return;
    if (nextCount === 0) {
      haptic.light();
      commit(null, 0, `‘${habit.name}’ ${dateLabel} 기록을 초기화했습니다.`, false);
      return;
    }
    if (nextCount >= habit.target_count && todayCount < habit.target_count) haptic.success();
    else haptic.light();
    commit(
      'completed',
      nextCount,
      nextCount >= habit.target_count
        ? `‘${habit.name}’ ${datePrefix}${nextCount}/${habit.target_count}회 기록했습니다.`
        : `‘${habit.name}’ ${datePrefix}${nextCount}/${habit.target_count}회로 조절했습니다.`,
      false,
    );
  };

  const mark = (status: 'skipped' | 'frozen' | null) => {
    if (status === 'skipped') {
      haptic.tap();
      commit('skipped', 0, `‘${habit.name}’ ${dateLabel} 건너뛰었습니다.`);
    } else if (status === 'frozen') {
      haptic.tap();
      commit('frozen', 0, `‘${habit.name}’ ${dateLabel} 쉬어가기로 표시했습니다.`);
    } else {
      haptic.light();
      commit(null, 0, `‘${habit.name}’ ${dateLabel} 기록을 초기화했습니다.`);
    }
  };

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) onClose();
        return true;
      }
      const nextPriority = singleKeyShortcuts && priorityShortcut(event);
      if (nextPriority) {
        if (!event.repeat) changePriority(nextPriority);
        return true;
      }
      if (matchesCombo(event, '1') || matchesCombo(event, 's')) {
        if (!event.repeat) mark('skipped');
        return true;
      }
      if (matchesCombo(event, '2') || matchesCombo(event, 'f')) {
        if (!event.repeat) mark('frozen');
        return true;
      }
      if (matchesCombo(event, '0') || matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        if (todayLog && !event.repeat) mark(null);
        return true;
      }
      if (isMultiDaily && (matchesCombo(event, '+') || matchesCombo(event, '='))) {
        if (!event.repeat) bump(1);
        return true;
      }
      if (isMultiDaily && matchesCombo(event, '-')) {
        if (!event.repeat) bump(-1);
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible },
  );

  return (
    <View>
      {isMultiDaily ? (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          <View style={[styles.stepperBox, { backgroundColor: colors.surfaceMuted }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="기록 1회 줄이기"
              accessibilityState={{ disabled: todayCount <= 0 }}
              disabled={todayCount <= 0}
              hitSlop={6}
              onPress={() => bump(-1)}
              style={({ pressed }) => [
                styles.stepperBtn,
                {
                  backgroundColor: colors.surface,
                  opacity: todayCount <= 0 ? 0.35 : pressed ? 0.7 : 1,
                },
              ]}>
              <Icon name="minus" size={20} color={todayCount <= 0 ? colors.textFaint : colors.text} />
            </Pressable>
            <View style={{ alignItems: 'center', flex: 1, gap: 2 }}>
              <Txt variant="title" tabular>{todayCount} / {habit.target_count}</Txt>
              {isExcused ? (
                <Txt variant="caption" tone="muted">
                  {todayLog?.status === 'skipped' ? '건너뜀' : '쉬어감'}
                </Txt>
              ) : null}
            </View>
            <IconButton
              name="plus"
              label="기록 1회 늘리기"
              onPress={() => bump(1)}
              color={colors.text}
              style={{ backgroundColor: colors.surface }}
            />
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button
              label="목표 채우기"
              kind="secondary"
              icon="check"
              disabled={todayCount >= habit.target_count}
              onPress={() => {
                haptic.success();
                commit('completed', habit.target_count, `‘${habit.name}’ ${dateLabel} 목표(${habit.target_count}회)를 채웠습니다.`);
              }}
              style={{ flex: 1, minHeight: 42 }}
            />
            <Button
              label="초기화"
              kind="secondary"
              icon="rotate-ccw"
              disabled={!todayLog}
              onPress={() => mark(null)}
              style={{ flex: 1, minHeight: 42 }}
            />
          </View>
          <Divider style={{ marginTop: space.xs }} />
        </View>
      ) : null}

      {/* The priority is the habit's, not one day's. */}
      {date === todayIso ? <PriorityPicker value={priority} onChange={changePriority} /> : null}
      {showNavigation ? (
        <>
          <Row
            icon="clock"
            label="집중 시작"
            onPress={() => {
              onClose();
              if (routineRunsAvailable()) {
                if (startSingleRoutineRun(habit.id, longBreakRule)) haptic.success();
                return;
              }
              haptic.tap();
              router.navigate({
                pathname: '/focus',
                params: { habitId: habit.id, title: habit.name, autostart: '1', at: String(Date.now()) },
              });
            }}
          />
          <HabitAppRows habitId={habit.id} linkable onLeave={onClose} />
          <Row
            icon="maximize-2"
            label="자세히 보기"
            onPress={() => {
              haptic.tap();
              onClose();
              router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
            }}
          />
          <Row
            icon="copy"
            label="습관 복사"
            detail="다른 시간대·날에 붙여넣기"
            onPress={() => {
              onClose();
              copyHabitsToClipboard([habit], getHabitMetaMap(), (id) => reminderOverrides.habits[id] ?? null);
            }}
          />
          <Divider />
        </>
      ) : null}

      <Row
        icon="pause-circle"
        label="쉬어가기"
        detail="연속 기록·달성률 모두 유지" detailBelow
        trailing={todayLog?.status === 'frozen' ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
        onPress={() => mark('frozen')}
      />
      <Row
        icon="skip-forward"
        label="건너뛰기"
        detail="달성률 제외 · 연속 기록은 초기화" detailBelow
        trailing={todayLog?.status === 'skipped' ? <Icon name="check" size={16} color={colors.accentText} /> : undefined}
        onPress={() => mark('skipped')}
      />
      {!isMultiDaily && todayLog ? <Row icon="rotate-ccw" label="기록 지우기" onPress={() => mark(null)} /> : null}
      {showNavigation ? (
        <>
          <Divider />
          <Row icon="trash-2" label="삭제" tone="danger" onPress={requestDelete} />
        </>
      ) : null}
    </View>
  );
}

function HabitDeleteConfirm({ target, onClose }: { target: Habit | null; onClose: () => void }) {
  const actions = useHabitActions();
  return (
    <ConfirmSheet
      visible={!!target}
      onClose={onClose}
      title="습관을 삭제할까요?"
      message={target ? confirmCopy.habitWarning : ''}
      confirmLabel="삭제"
      confirmKind="danger"
      onConfirm={() => {
        if (!target) return;
        const deleting = target;
        onClose();
        actions.remove(deleting.id);
        sayDone(`‘${deleting.name}’ 습관을 삭제했습니다.`);
      }}
    />
  );
}

/**
 * Compact action & count adjustment sheet shared by HabitCard, TodayHabits, and keyboard menus.
 * Prevents accidental wipes on completed multi-count habits while keeping skip/freeze/focus discoverable.
 */
export function HabitAdjustSheet({
  visible,
  onClose,
  habit,
  date,
  todayLog,
  showNavigation = true,
}: {
  visible: boolean;
  onClose: () => void;
  habit: Habit | null;
  date: string;
  todayLog?: HabitLog;
  showNavigation?: boolean;
}) {
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null);
  const [confirmMounted, setConfirmMounted] = useState(false);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastTitle, setLastTitle] = useState<string | undefined>(undefined);

  useEffect(() => () => {
    if (deleteTimerRef.current) {
      clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
  }, []);

  const handleRequestDelete = useCallback((target: Habit, delayMs: number) => {
    onClose();
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    const openConfirm = () => {
      setConfirmMounted(true);
      setDeleteTarget(target);
    };
    if (delayMs > 0) {
      deleteTimerRef.current = setTimeout(() => {
        deleteTimerRef.current = null;
        openConfirm();
      }, delayMs);
    } else {
      requestAnimationFrame(openConfirm);
    }
  }, [onClose]);

  const clearDeleteTarget = useCallback(() => setDeleteTarget(null), []);

  const open = visible && !!habit;
  const nextTitle = open && habit
    ? (() => {
      const todayIso = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
      const dateLabel = habitDateLabel(date, todayIso);
      return dateLabel === '오늘' ? habit.name : `${habit.name} · ${dateLabel}`;
    })()
    : undefined;
  if (nextTitle !== undefined && nextTitle !== lastTitle) {
    setLastTitle(nextTitle);
  }

  return (
    <>
      <Sheet visible={open} onClose={onClose} title={nextTitle ?? lastTitle}>
        {habit ? (
          <HabitAdjustSheetBody
            visible={open}
            onClose={onClose}
            habit={habit}
            date={date}
            todayLog={todayLog}
            showNavigation={showNavigation}
            onRequestDelete={handleRequestDelete}
          />
        ) : null}
      </Sheet>
      {confirmMounted ? <HabitDeleteConfirm target={deleteTarget} onClose={clearDeleteTarget} /> : null}
    </>
  );
}

/** The check-in button: a ring that fills toward the goal and pops when it is reached. */
const CheckIn = memo(function CheckIn({ priority, progress, target, missing, done, excused, onPress, onLongPress, label }: {
  priority: Priority; progress: number; target: number; missing?: boolean; done: boolean;
  /** 건너뜀 or 쉬어감 today: the week strip's own mark, so it does not look still to do. */
  excused?: 'skipped' | 'frozen';
  onPress: () => void; onLongPress: () => void; label: string;
}) {
  const { colors } = useTheme();
  const blockHold = useHoldBlock();
  useEffect(() => () => blockHold(false), [blockHold]);
  const tone = priorityTone(colors, priority);
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const r = (SIZE - STROKE) / 2;
  const thinR = (SIZE - THIN) / 2;
  const circumference = 2 * Math.PI * r;
  const ratio = Math.min(1, progress / target);
  return (
    <Pressable
      accessibilityRole="checkbox" aria-checked={done || (progress > 0 ? 'mixed' : false)}
      accessibilityLabel={label} accessibilityHint="길게 눌러 기록 조절이나 건너뛰기를 선택할 수 있습니다" hitSlop={6}
      delayLongPress={350}
      onPressIn={() => blockHold(true)}
      onPressOut={() => blockHold(false)}
      onLongPress={onLongPress}
      onPress={() => {
        scale.set(withSequence(withTiming(0.86, { duration: 80 }), withSpring(1, { damping: 8, stiffness: 300 })));
        onPress();
      }}>
      <Animated.View style={[{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }, style]}>
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          {excused ? (
            <Circle cx={SIZE / 2} cy={SIZE / 2} r={thinR} stroke={excused === 'skipped' ? colors.control : colors.accentRamp[1]}
              strokeWidth={THIN} strokeDasharray={excused === 'skipped' ? '4 4' : undefined} fill={excused === 'frozen' ? colors.accentSoft : 'none'} />
          ) : done || ratio === 0 ? (
            // Done and empty are thin outlines (DESIGN rule 3: the FAB is the only filled accent control).
            <Circle cx={SIZE / 2} cy={SIZE / 2} r={thinR} stroke={done ? tone.fill : tone.mark} strokeWidth={THIN} fill={priority === 4 ? 'none' : done ? tone.fill : tone.soft} />
          ) : (
            <>
              <Circle cx={SIZE / 2} cy={SIZE / 2} r={r} stroke={colors.border} strokeWidth={STROKE} fill={priority === 4 ? 'none' : tone.soft} />
              <Circle
                cx={SIZE / 2} cy={SIZE / 2} r={r} stroke={tone.fill} strokeWidth={STROKE} fill="none" strokeLinecap="round"
                strokeDasharray={`${circumference * ratio} ${circumference}`} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
            </>
          )}
        </Svg>
        {missing ? <Txt variant="smallStrong" tone="muted">–</Txt>
          : excused ? <Icon name={excused === 'skipped' ? 'minus' : 'pause'} size={20} color={excused === 'skipped' ? colors.textMuted : colors.accentText} />
          : done ? <Icon name="check" size={24} color={priority === 4 ? colors.accent : colors.onAccent} />
          : target > 1 ? <Txt variant="smallStrong" tone="muted" tabular>{progress}/{target}</Txt>
            : <Icon name="plus" size={20} color={colors.textMuted} />}
      </Animated.View>
    </Pressable>
  );
});

/** Opens the day's amount, 쉬어가기 and 건너뛰기. In words, because a hold on the card picks it up to be moved. */
function AdjustButton({ name, onPress, style }: { name: string; onPress: () => void; style?: ViewStyle }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} 기록 조절`}
      hitSlop={ADJUST_HIT_SLOP}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      style={({ pressed }) => [styles.adjust, { borderColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }, style]}>
      <Txt variant="metaStrong" tone="muted" numberOfLines={1}>조절</Txt>
    </Pressable>
  );
}

const HabitWeekStrip = memo(function HabitWeekStrip({
  habit, byDate, day, weekdays, startOfWeek, selectable, pressBlocked, onPressCell, onAdjustDay, onSetLog,
}: {
  habit: Habit;
  byDate: Map<string, HabitLog>;
  day: PlainDate;
  weekdays?: HabitMeta['weekdays'];
  startOfWeek: 'monday' | 'sunday';
  selectable?: boolean;
  pressBlocked: () => boolean;
  /** A square that cannot be ticked (before the start, in the future) opens the habit like the rest of the card. */
  onPressCell: () => void;
  /** The amount sheet of one day, for a habit with a number to reach. */
  onAdjustDay?: (date: string) => void;
  onSetLog: ReturnType<typeof useHabitActions>['setLog'];
}) {
  const { colors } = useTheme();
  const weekly = habit.cadence === 'weekly';
  const counted = !weekly && habit.target_count > 1;
  // Where the finger came down: a sideways slide over the squares is not a tap on one.
  const touch = useRef<{ x: number; y: number } | null>(null);
  // Respect the user's preferred week start on the 7-day strip; future days stay dimmed.
  const week = useMemo(() => weekDates(weekStart(day, startOfWeek)), [day, startOfWeek]);

  return (
    <View style={styles.weekStrip} pointerEvents={selectable ? 'none' : 'auto'}>
      {week.map((item) => {
        const key = item.toString();
        const log = byDate.get(key);
        const outside = outsideHabit(habit, item, day);
        const isToday = item.equals(day);
        // A weekday it is not set for (요일 지정) is quiet, not a miss; it can still be logged.
        const unscheduled = !outside && !log && !onWeekday(weekdays, key);
        // A day short of a daily goal (2 of 4) is lighter than a day that met it.
        const state = dayState(habit, log);
        // One accent ramp: met is full accent, partial lighter; frozen soft accent border, skipped dashed muted outline.
        const fill = state === 'met'
          ? colors.accent
          : state === 'partial'
            ? colors.accentRamp[1]
            : state === 'frozen'
              ? colors.accentSoft
              : state === 'skipped'
                ? 'transparent'
                : colors.surfaceMuted;
        const dotBorder = isToday
          ? { borderWidth: 1.5, borderColor: colors.text }
          : state === 'skipped'
            ? { borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: colors.control }
            : state === 'frozen'
              ? { borderWidth: 1, borderColor: colors.accentRamp[1] }
              : null;
        const toggleDay = () => {
          if (pressBlocked()) return;
          const latest = requireHabitDay(habit, key);
          if (!latest) return;
          const log = latest.todayLog;
          const met = dayMet(habit, log);
          haptic.medium();
          const prevStatus = log?.status ?? null;
          const prevCount = log?.count ?? 0;
          onSetLog({
            habitId: habit.id, date: key, status: met ? null : 'completed', count: met ? 0 : weekly ? 1 : habit.target_count,
          });
          const dateText = isToday ? '오늘' : `${item.month}월 ${item.day}일`;
          showHabitUndoToast(`${dateText} 기록을 ${met ? '지웠습니다.' : '남겼습니다.'}`, () => {
            onSetLog({ habitId: habit.id, date: key, status: prevStatus, count: prevCount });
          }, !met);
        };
        // A tap (or a hold) ticks a day up to today, with undo; a number to reach opens that day's amount instead.
        return (
          <Pressable
            key={key}
            disabled={!!selectable}
            hitSlop={DAY_CELL_HIT_SLOP}
            delayLongPress={320}
            accessibilityRole="button"
            accessibilityLabel={`${habit.name} ${item.month}월 ${item.day}일 ${DAY_STATE_LABEL[state]}`}
            onPressIn={(event) => { touch.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; }}
            onPress={(event) => {
              const from = touch.current;
              touch.current = null;
              if (from && leftHold(event.nativeEvent.pageX - from.x, event.nativeEvent.pageY - from.y)) return;
              if (outside) onPressCell();
              else if (!counted) toggleDay();
              else if (!pressBlocked()) {
                haptic.tap();
                onAdjustDay?.(key);
              }
            }}
            onLongPress={outside ? undefined : toggleDay}
            style={({ pressed }) => [styles.dayCell, { opacity: outside ? 0.35 : pressed ? 0.65 : unscheduled ? 0.5 : 1 }]}>
            <View style={[styles.dot, { backgroundColor: fill }, dotBorder]}>
              {log?.status === 'frozen' ? <Icon name="pause" size={10} color={colors.accentText} /> : null}
              {log?.status === 'skipped' ? <Icon name="minus" size={10} color={colors.textMuted} /> : null}
            </View>
            <Txt variant="caption" tone={isToday ? 'default' : 'faint'} style={isToday ? styles.todayLabel : undefined}>
              {weekdayName(item)}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
});

export interface HabitCardProps {
  habit: Habit; logs: HabitLog[]; missing?: boolean; stats?: HabitStats; meta?: HabitMeta; date?: string; focused?: boolean;
  /** The last of its card: no hairline under it. */
  isLast?: boolean;
  /** Another habit has the same name: show when this one began, so the two can be told apart. */
  sharedName?: boolean;
  /** Name of the habit this one chains after (for a subtle ↳ cue). */
  parentName?: string;
  /** True when directly following its parent inside the same card: subtle title indent. */
  indented?: boolean;
  /** Bound as a planning habit (아침 계획 / 저녁 계획): a quiet badge in its meta line. */
  planningRole?: string;
  /** Selection mode for batch habit actions. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (habit: Habit) => void;
  /**
   * Renders the full card (`all`), just the draggable header (`header`), or just the 7-day strip (`weekStrip`) so
   * `SortableList` can place `weekStrip` in `renderDetail` (long-pressing a day square checks that day without
   * conflicting with row drag-reorder).
   */
  part?: 'all' | 'header' | 'weekStrip';
  /** A header with no 7-day strip below it (오늘 남은 습관): 조절 stands beside the ring instead, in the row's own height. */
  noStrip?: boolean;
}

const HabitWeekStripCard = memo(function HabitWeekStripCard({
  habit, logs, meta, date, focused, isLast, selectable, selected, onToggleSelect,
}: HabitCardProps) {
  const { colors } = useTheme();
  const onCard = useOnCard();
  const { pressBlocked } = useSortableRow();
  const { dayStartHour, startOfWeek } = usePersonalPrefs();
  const actions = useHabitActions();
  const activeDate = date ?? logicalToday(habit.timezone, dayStartHour).toString();
  const day = useMemo(() => Temporal.PlainDate.from(activeDate), [activeDate]);
  const byDate = useMemo(() => logsByDate(logs), [logs]);

  // The sheet mounts with its first day, so a long list pays nothing for it; the day stays while it slides away.
  const [adjustDay, setAdjustDay] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const closeAdjust = useCallback(() => setAdjusting(false), []);
  const openAdjust = useCallback((dayKey: string) => {
    setAdjustDay(dayKey);
    setAdjusting(true);
  }, []);

  const openOrToggleSelect = useCallback(() => {
    if (pressBlocked()) return;
    if (selectable) {
      haptic.tap();
      onToggleSelect?.(habit);
      return;
    }
    router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
  }, [habit, onToggleSelect, pressBlocked, selectable]);

  const highlightBg = selectable && selected
    ? { backgroundColor: colors.accentSoft }
    : focused
      ? { backgroundColor: colors.surfaceMuted }
      : undefined;

  return (
    <>
    <Pressable
      accessibilityRole={selectable ? 'checkbox' : 'button'}
      accessibilityState={selectable ? { checked: !!selected } : undefined}
      accessibilityLabel={taskA11yLabel(selectable ? habit.name : habit.name + ' 자세히 보기', habitPriority(meta))}
      onPress={openOrToggleSelect}>
      <View
        style={[
          styles.weekStripFoot,
          { borderBottomColor: colors.border },
          onCard && styles.onCard,
          selectable && styles.weekStripSelectIndent,
          isLast && { borderBottomWidth: 0 },
          highlightBg,
        ]}>
        <View style={styles.weekStripSlot}>
          <HabitWeekStrip
            habit={habit}
            byDate={byDate}
            day={day}
            weekdays={meta?.weekdays}
            startOfWeek={startOfWeek}
            selectable={selectable}
            pressBlocked={pressBlocked}
            onPressCell={openOrToggleSelect}
            onAdjustDay={openAdjust}
            onSetLog={actions.setLog}
          />
        </View>
        {selectable ? null : (
          <AdjustButton name={habit.name} onPress={() => {
            if (pressBlocked()) return;
            haptic.tap();
            openAdjust(activeDate);
          }} />
        )}
      </View>
    </Pressable>
    {adjustDay ? (
      <HabitAdjustSheet
        visible={adjusting && !selectable}
        onClose={closeAdjust}
        habit={habit}
        date={adjustDay}
        todayLog={byDate.get(adjustDay)}
        showNavigation={adjustDay === activeDate}
      />
    ) : null}
    </>
  );
});

const HabitCardMain = memo(function HabitCardMain({
  habit, logs, missing, stats, meta, date, focused, isLast, sharedName, parentName, indented,
  selectable, selected, onToggleSelect, part = 'all', planningRole, noStrip,
}: HabitCardProps) {
  const { colors } = useTheme();
  const onCard = useOnCard();
  const [adding, setAdding] = useState(false);
  const { pressBlocked } = useSortableRow();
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
  const actions = useHabitActions();
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const activeDate = date ?? logicalToday(habit.timezone, prefs.dayStartHour).toString();
  const day = useMemo(() => Temporal.PlainDate.from(activeDate), [activeDate]);
  const byDate = useMemo(() => logsByDate(logs), [logs]);
  const todayLog = byDate.get(activeDate);
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const progress = useMemo(
    () => periodProgress(habit, logs, activeDate, prefs.startOfWeek),
    [habit, logs, activeDate, prefs.startOfWeek],
  );
  const pomodoroProgress = useTodayPomodoroProgress(activeDate);
  const done = dayMet(habit, todayLog);
  const weekly = habit.cadence === 'weekly';
  const weeklyGoalMet = weekly && progress >= habit.target_count;
  const isMultiDaily = !weekly && habit.target_count > 1;
  const streak = stats?.current_streak ?? 0;
  const priority = habitPriority(meta);
  const look = habitLook(habit.name, meta);
  const streakText = streak > 1 ? `${streak}${weekly ? '주' : '일'} 연속` : '';
  const excused = todayLog?.status === 'skipped' || todayLog?.status === 'frozen' ? todayLog.status : undefined;
  const weekdayText = weekdaysLabel(meta?.weekdays, prefs.startOfWeek);
  const chainText = meta?.after === WAKE ? '기상 후' : parentName ? `↳ ${parentName} 다음` : '';
  const pomodoro = meta?.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
  const totalSets = habitPlannedTotalSets(meta?.pomodoro);
  const setProgress = !done ? getHabitSetProgress(pomodoroProgress, activeDate, habit.id, totalSets) : null;
  const partialSetBadge = formatHabitSetBadge(setProgress);
  const hasStatusRow = (weekly && !missing) || excused || !!streakText || !!partialSetBadge;
  const durationText = pomodoro
    ? (pomodoro.subjects && pomodoro.subjects.length >= 2
      ? `${pomodoro.focus}/${pomodoro.rest} 교차 (${pomodoro.subjects.length}과목)`
      : `${pomodoro.focus}/${pomodoro.rest} 뽀모도로`)
    : meta?.minutes
      ? minutesLabel(meta.minutes)
      : '';
  const app = appLinksAvailable && !selectable ? habitApp(meta) : undefined;
  const openApp = () => { if (app && !pressBlocked()) openHabitApp(habit.id, app); };
  const quietMeta = [
    planningRole ?? '',
    chainText,
    durationText,
    meta?.appLabel ?? '',
    weekdayText,
    sharedName ? startDateLabel(habit.start_date, day.year) : '',
  ].filter(Boolean).join(' · ');

  const openOrToggleSelect = useCallback(() => {
    if (pressBlocked()) return;
    if (selectable) {
      haptic.tap();
      onToggleSelect?.(habit);
      return;
    }
    router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
  }, [habit, onToggleSelect, pressBlocked, selectable]);

  const checkIn = useCallback(() => {
    if (pressBlocked()) return;
    const latest = requireHabitDay(habit, activeDate);
    if (!latest) return;
    const { todayLog, todayCount, progress } = latest;
    // Protect completed multi-count habits from accidental wipe to 0: open the adjust sheet instead.
    if (isMultiDaily && dayMet(habit, todayLog)) {
      haptic.tap();
      setMenu(true);
      return;
    }
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    // 건너뜀 and 쉬어감 come off where they show: the ring goes back to open, and the next tap ticks it.
    if (prevStatus === 'skipped' || prevStatus === 'frozen') {
      haptic.light();
      actions.setLog({ habitId: habit.id, date: activeDate, status: null, count: 0 });
      showHabitUndoToast(`‘${habit.name}’ 오늘 기록을 초기화했습니다.`, () => {
        actions.setLog({ habitId: habit.id, date: activeDate, status: prevStatus, count: prevCount });
      });
      return;
    }
    const next = nextCheckIn(habit, todayCount, progress);
    if (next.reaches) haptic.success();
    else haptic.light();
    actions.setLog({ habitId: habit.id, date: activeDate, status: next.status, count: next.count });
    showHabitUndoToast(checkInMessage(habit, progress, next.count), () => {
      actions.setLog({ habitId: habit.id, date: activeDate, status: prevStatus, count: prevCount });
    }, next.reaches);
  }, [actions, activeDate, habit, isMultiDaily, pressBlocked]);

  const openMenu = useCallback(() => {
    if (pressBlocked()) return;
    haptic.tap();
    setMenu(true);
  }, [pressBlocked]);

  const startSingle = () => {
    if (pressBlocked()) return;
    if (routineRunsAvailable()) {
      if (startSingleRoutineRun(habit.id, longBreakRule)) haptic.success();
    } else {
      haptic.tap();
      startHabitFocus(habit);
    }
  };

  const highlightBg = selectable && selected
    ? { backgroundColor: colors.accentSoft }
    : focused
      ? { backgroundColor: colors.surfaceMuted }
      : undefined;

  return (
    <>
      <Pressable
        accessibilityRole={selectable ? 'checkbox' : 'button'}
        accessibilityState={selectable ? { checked: !!selected } : undefined}
        accessibilityLabel={taskA11yLabel(selectable ? habit.name : habit.name + ' 자세히 보기', habitPriority(meta))}
        onPress={openOrToggleSelect}>
        <View
          style={[
            styles.card,
            part === 'header' && styles.cardSplitTop,
            { borderBottomColor: colors.border },
            onCard && styles.onCard,
            (isLast || part === 'header') && { borderBottomWidth: 0 },
            highlightBg,
          ]}>
          <View style={styles.cardTopRow}>
            {selectable ? <SelectBox selected={!!selected} size={22} /> : null}
            <View style={styles.leftCol}>
              <View style={{ gap: 4 }}>
                <View style={[styles.titleRow, indented && styles.indented]}>
                  {look.emoji ? (
                    <Txt accessible={false} importantForAccessibility="no" allowFontScaling={false} style={styles.emoji}>{look.emoji}</Txt>
                  ) : null}
                  <Txt variant="bodyStrong" numberOfLines={part === 'header' ? 2 : 1} style={styles.titleText}><PriorityMark priority={priority} />{habit.name}</Txt>
                </View>
                {hasStatusRow ? (
                  <View style={[styles.statusRow, indented && styles.indented]}>
                    {partialSetBadge ? (
                      <View style={[styles.statusBadge, { backgroundColor: colors.accentSoft }]}>
                        <Icon name="clock" size={10} color={colors.accentText} />
                        <Txt variant="metaStrong" tone="accent" tabular>{partialSetBadge}</Txt>
                      </View>
                    ) : null}
                    {weekly && !missing ? (
                      weeklyGoalMet ? (
                        <View style={[styles.statusBadge, { backgroundColor: colors.accentSoft }]}>
                          <Icon name="check" size={11} color={colors.accentText} />
                          <Txt variant="metaStrong" tone="accent" tabular>{`이번 주 ${progress}/${habit.target_count}회`}</Txt>
                        </View>
                      ) : (
                        <Txt variant="meta" tone="muted" tabular>{`이번 주 ${progress}/${habit.target_count}회`}</Txt>
                      )
                    ) : null}
                    {/* Skipped or rested today: off 오늘's list (schedule.ts), so say so clearly here. */}
                    {excused ? (
                      <View style={[styles.statusBadge, { backgroundColor: colors.surfaceMuted }]}>
                        <Icon name={excused === 'skipped' ? 'skip-forward' : 'pause'} size={10} color={colors.textMuted} />
                        <Txt variant="meta" tone="muted">{DAY_STATE_LABEL[excused]}</Txt>
                      </View>
                    ) : null}
                    {streakText ? (
                      <View style={styles.streakBadge} accessible accessibilityLabel={streakText}>
                        <Icon name="trending-up" size={12} color={colors.textFaint} />
                        <Txt variant="meta" tone="faint" tabular>{streakText}</Txt>
                      </View>
                    ) : null}
                  </View>
                ) : null}
                {quietMeta ? (
                  <Txt variant="meta" tone="faint" numberOfLines={1} style={indented ? styles.indented : undefined}>
                    {quietMeta}
                  </Txt>
                ) : null}
              </View>
            </View>
            {selectable ? null : (
              <View style={styles.cardActions}>
                <View style={styles.sideActions}>
                  {part === 'header' && !habit.archived_at ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={stepCopy.addFor(habit.name)}
                      hitSlop={ADD_STEP_HIT_SLOP}
                      style={({ pressed }) => [styles.addStep, pressed && { opacity: 0.6 }]}
                      onPress={event => { event.stopPropagation(); if (!pressBlocked()) setAdding(true); }}>
                      <Icon name="plus" size={12} color={colors.textMuted} />
                      <Txt variant="meta" tone="muted" numberOfLines={1}>{stepCopy.addShort}</Txt>
                    </Pressable>
                  ) : null}
                  <View style={styles.sideRow}>
                    {noStrip && !missing ? <AdjustButton name={habit.name} onPress={openMenu} style={styles.adjustInline} /> : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${habit.name} 단일 시작`}
                      hitSlop={PLAY_HIT_SLOP}
                      onPress={(event) => {
                        event.stopPropagation();
                        startSingle();
                      }}
                      style={({ pressed }) => [
                        styles.singleStartBtn,
                        {
                          borderColor: colors.border,
                          backgroundColor: pressed ? colors.surfaceMuted : 'transparent',
                        },
                      ]}>
                      <Icon name="play" size={12} color={done ? colors.textFaint : colors.accentText} />
                    </Pressable>
                  </View>
                </View>
                <CheckIn
                  priority={priority} missing={missing} progress={todayCount} target={dayTarget(habit)} done={done} onPress={checkIn}
                  excused={excused} onLongPress={openMenu}
                  label={taskA11yLabel(excused ? `${habit.name} ${DAY_STATE_LABEL[excused]}, 기록 지우기` : checkInLabel(habit, done, weeklyGoalMet), priority)} />
              </View>
            )}
          </View>
          {app ? <OpenAppLine link={app} onPress={openApp} /> : null}
          {part === 'all' && !missing ? (
            <View style={selectable ? styles.weekStripSelectIndent : undefined}>
              <HabitWeekStrip
                habit={habit}
                byDate={byDate}
                day={day}
                weekdays={meta?.weekdays}
                startOfWeek={prefs.startOfWeek}
                selectable={selectable}
                pressBlocked={pressBlocked}
                onPressCell={openOrToggleSelect}
                onSetLog={actions.setLog}
              />
            </View>
          ) : null}
        </View>
      </Pressable>
      {adding && !selectable ? <StepDraft key={habit.id + activeDate} habit={habit} date={logicalToday(habit.timezone, prefs.dayStartHour).toString()} close={() => setAdding(false)} /> : null}
      <HabitAdjustSheet
        visible={!selectable && menu}
        onClose={closeMenu}
        habit={habit}
        date={activeDate}
        todayLog={todayLog}
      />
    </>
  );
});

/**
 * One habit on the habits tab. Memoised: it re-renders when its habit, logs, stats or look change, or when
 * `date` (today in the habit's time zone, passed by the screen) rolls over, so a check-in always lands on
 * the current day.
 */
export const HabitCard = memo(function HabitCard(props: HabitCardProps) {
  if (props.part === 'weekStrip') return props.missing ? null : <HabitWeekStripCard {...props} />;
  return <HabitCardMain {...props} />;
});

const styles = StyleSheet.create({
  card: {
    gap: space.sm, paddingVertical: space.md, paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cardTopRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
  },
  cardActions: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 0,
  },
  singleStartBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 1,
    flexShrink: 0,
  },
  cardSplitTop: {
    paddingBottom: space.xs,
  },
  weekStripFoot: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm,
    paddingTop: space.xs, paddingBottom: space.md, paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  weekStripSelectIndent: {
    paddingLeft: space.lg + 22 + space.md,
  },
  // Inside the 습관 card: the card's own inset instead of the page's.
  onCard: { paddingHorizontal: space.lg },
  leftCol: { flex: 1, minWidth: 0, gap: space.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  titleText: { flex: 1 },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  statusBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill,
  },
  streakBadge: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  indented: { paddingLeft: space.sm },
  emoji: { fontSize: 17, lineHeight: 22 },
  todayLabel: { fontWeight: '700' },
  // The button sits under the ring; with large text it wraps to a line of its own.
  adjust: {
    minWidth: SIZE, minHeight: 30, marginLeft: 'auto', paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
  },
  adjustInline: { minWidth: 44, marginLeft: 0 },
  // Two short lines beside the ring, together no taller than it.
  sideActions: { alignItems: 'flex-end', gap: 2 },
  sideRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  addStep: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 20 },
  weekStrip: { flexDirection: 'row', gap: 4, maxWidth: 280 },
  weekStripSlot: { flexGrow: 1, flexBasis: 196, maxWidth: 280 },
  dayCell: { flex: 1, alignItems: 'center', gap: 3 },
  dot: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  stepperBox: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    borderRadius: radius.md, padding: space.sm,
  },
  stepperBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
  },
});
