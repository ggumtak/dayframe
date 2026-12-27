import { HabitAppRows } from '@/features/appLink/AppLink';
import { confirmCopy } from '@/components/confirmCopy';
import { useStepCount } from '@/features/habitSteps/HabitSteps';
import { stepCopy } from '@/features/habitSteps/copy';
import { showHabitUndoToast } from './undo';
import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, type TextStyle, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { useHoldBlock, useSortableRow } from '@/components/SortableList';
import { leftHold } from '@/components/sortableLogic';
import { Button, Divider, Icon, IconButton, Row, SelectBox, Sheet, Txt } from '@/components/ui';
import { requireHabitDay, useHabitActions } from '@/data/habits';
import { copyHabitsToClipboard } from '@/features/clipboard/itemClipboard';
import { onWeekday } from '@/features/dayType/model';
import { useFocusPrefs } from '@/features/focus/prefs';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { useReminderOverrides } from '@/features/reminders/overrides';
import type { LongBreakRule } from '@/features/routineRun/plan';
import {
  formatHabitSetBadge, getHabitSetProgress, habitPlannedTotalSets, useTodayPomodoroProgress,
} from '@/features/routineRun/pomodoroProgress';
import { routineRunsAvailable, startSingleRoutineRun } from '@/features/routineRun/run';
import { priorityShortcut, taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday, type PlainDate, weekdayName, weekStart } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import type { Habit, HabitLog, HabitLogStatus, HabitStats, Priority } from '@/lib/shared';
import { priorityTone, radius, space, type, useMotion, useTheme } from '@/theme';

import { checkInLabel, habitDateLabel } from './checkIn';
import { checkInDay } from './checkInDay';
import { habitLook, startDateLabel, stepsButton } from './display';
import { DAY_STATE_LABEL, dayMet, dayState, dayTarget, logsByDate, outsideHabit, periodProgress, weekDates } from './goal';
import { getHabitMetaMap, type HabitMeta, setHabitMeta, useHabitMetaMap } from './habitMeta';
import { habitPriority } from './priority';
import { habitLine, habitSettled, maxDayCount, typedCount } from './todayList';

export { showHabitUndoToast } from './undo';

const SIZE = 52;
const STROKE = 4;
const THIN = 1.5;

function HabitAdjustSheetBody({
  visible,
  onClose,
  habit,
  date,
  todayLog,
  showNavigation,
  typing,
  onRequestDelete,
}: {
  visible: boolean;
  onClose: () => void;
  habit: Habit;
  date: string;
  todayLog?: HabitLog;
  showNavigation: boolean;
  typing?: boolean;
  onRequestDelete: (target: Habit, delayMs: number) => void;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const [typed, setTyped] = useState('');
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
    const written = { habitId: habit.id, date, status: nextStatus, count: nextCount };
    actions.setLog(written);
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
    const maxCount = maxDayCount(habit.target_count);
    const nextCount = Math.max(0, Math.min(maxCount, todayCount + delta));
    if (nextCount === todayCount) return;
    if (nextCount === 0) {
      haptic.light();
      commit(null, 0, `‘${habit.name}’ ${dateLabel} 기록을 취소했어요.`, false);
      return;
    }
    if (nextCount >= habit.target_count && todayCount < habit.target_count) haptic.success();
    else haptic.light();
    commit(
      'completed',
      nextCount,
      nextCount >= habit.target_count
        ? `‘${habit.name}’ ${datePrefix}${nextCount}/${habit.target_count}회 기록했어요.`
        : `‘${habit.name}’ ${datePrefix}${nextCount}/${habit.target_count}회로 조절했어요.`,
      false,
    );
  };

  const amount = typedCount(typed, habit.target_count);
  const saveTyped = () => {
    if (amount === null) return;
    if (!amount) mark(null);
    else {
      haptic.success();
      commit('completed', amount, `‘${habit.name}’ ${datePrefix}${amount}/${habit.target_count}회 기록했어요.`);
    }
  };

  const mark = (status: 'skipped' | 'frozen' | null) => {
    if (status === 'skipped') {
      haptic.tap();
      commit('skipped', 0, `‘${habit.name}’ ${dateLabel} 건너뛰었어요.`);
    } else if (status === 'frozen') {
      haptic.tap();
      commit('frozen', 0, `‘${habit.name}’ ${dateLabel} 쉬어가기로 표시했어요.`);
    } else {
      haptic.light();
      commit(null, 0, `‘${habit.name}’ ${dateLabel} 기록을 ${isMultiDaily ? '지웠어요.' : '취소했어요.'}`);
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
    // Large text on a small phone: 삭제 at the end is reached by scrolling. Not while a number is typed: the keyboard and a
    // long name could squeeze the field to nothing.
    <ScrollView style={{ flexShrink: typing ? 0 : 1 }} keyboardShouldPersistTaps="handled">
      {isMultiDaily ? (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          {typing ? (
            <View style={styles.typed}>
              <TextInput
                autoFocus value={typed} onChangeText={setTyped} onSubmitEditing={saveTyped} keyboardType="number-pad"
                accessibilityLabel="직접 입력" placeholder={`${todayCount}`} placeholderTextColor={colors.textFaint} maxLength={4}
                style={[type.body as TextStyle, styles.typedInput, { color: colors.text, borderColor: colors.control }]} />
              <Button label="저장" kind="secondary" disabled={amount === null} onPress={saveTyped} />
            </View>
          ) : null}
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
                commit('completed', habit.target_count, `‘${habit.name}’ ${dateLabel} 목표(${habit.target_count}회)를 채웠어요.`);
              }}
              style={styles.halfButton}
            />
            <Button
              label="기록 지우기"
              kind="secondary"
              icon="rotate-ccw"
              disabled={!todayLog}
              onPress={() => mark(null)}
              style={styles.halfButton}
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
            detail="다른 시간대·날에 붙여넣기" detailBelow={width / fontScale < 340}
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
      {!isMultiDaily && todayLog ? <Row icon="rotate-ccw" label="기록 취소" onPress={() => mark(null)} /> : null}
      {showNavigation ? (
        <>
          <Divider />
          <Row icon="trash-2" label="삭제" tone="danger" onPress={requestDelete} />
        </>
      ) : null}
    </ScrollView>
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
        sayDone(`‘${deleting.name}’ 습관을 삭제했어요.`);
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
  typing,
}: {
  visible: boolean;
  onClose: () => void;
  habit: Habit | null;
  date: string;
  todayLog?: HabitLog;
  showNavigation?: boolean;
  /** Starts in a number field for a counted habit (직접 입력). */
  typing?: boolean;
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
            typing={typing}
            onRequestDelete={handleRequestDelete}
          />
        ) : null}
      </Sheet>
      {confirmMounted ? <HabitDeleteConfirm target={deleteTarget} onClose={clearDeleteTarget} /> : null}
    </>
  );
}

/** The check-in button: a ring that fills toward the goal and pops when it is reached. */
export const CheckIn = memo(function CheckIn({ priority, progress, target, missing, done, excused, onPress, onLongPress, label }: {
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
      accessibilityLabel={label} accessibilityHint="길게 누르면 기록을 조절하거나 건너뛸 수 있어요." hitSlop={6}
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

/** The seven days of a habit's week on its own page. A tap ticks a day up to today, with undo. */
export const HabitWeek = memo(function HabitWeek({ habit, logs, day, weekdays, startOfWeek, onAdjustDay }: {
  habit: Habit;
  logs: HabitLog[];
  day: PlainDate;
  weekdays?: HabitMeta['weekdays'];
  startOfWeek: 'monday' | 'sunday';
  /** The amount sheet of one day, for a habit with a number to reach. */
  onAdjustDay: (date: string) => void;
}) {
  const { setLog } = useHabitActions();
  const byDate = useMemo(() => logsByDate(logs), [logs]);
  const { colors } = useTheme();
  const weekly = habit.cadence === 'weekly';
  const counted = !weekly && habit.target_count > 1;
  // Where the finger came down: a sideways slide over the squares is not a tap on one.
  const touch = useRef<{ x: number; y: number } | null>(null);
  // Respect the user's preferred week start on the 7-day strip; future days stay dimmed.
  const week = useMemo(() => weekDates(weekStart(day, startOfWeek)), [day, startOfWeek]);

  return (
    <View style={styles.weekStrip}>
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
          const latest = requireHabitDay(habit, key);
          if (!latest) return;
          const log = latest.todayLog;
          const met = dayMet(habit, log);
          haptic.medium();
          const prevStatus = log?.status ?? null;
          const prevCount = log?.count ?? 0;
          const written = {
            habitId: habit.id, date: key, status: met ? null : 'completed' as const, count: met ? 0 : weekly ? 1 : habit.target_count,
          };
          setLog(written);
          const dateText = isToday ? '오늘' : `${item.month}월 ${item.day}일`;
          showHabitUndoToast(`${dateText} 기록을 ${met ? '취소했어요.' : '남겼어요.'}`, () => {
            setLog({ habitId: habit.id, date: key, status: prevStatus, count: prevCount });
          }, !met);
        };
        // A tap (or a hold) ticks a day up to today, with undo; a number to reach opens that day's amount instead.
        return (
          <Pressable
            key={key}
            disabled={outside}
            delayLongPress={320}
            accessibilityRole="button"
            accessibilityLabel={`${habit.name} ${item.month}월 ${item.day}일 ${DAY_STATE_LABEL[state]}`}
            onPressIn={(event) => { touch.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; }}
            onPress={(event) => {
              const from = touch.current;
              touch.current = null;
              if (from && leftHold(event.nativeEvent.pageX - from.x, event.nativeEvent.pageY - from.y)) return;
              if (!counted) toggleDay();
              else {
                haptic.tap();
                onAdjustDay(key);
              }
            }}
            onLongPress={toggleDay}
            style={({ pressed }) => [styles.dayCell, { opacity: outside ? 0.35 : pressed ? 0.65 : unscheduled ? 0.5 : 1 }]}>
            <View style={[styles.dot, { backgroundColor: fill }, dotBorder]}>
              {log?.status === 'frozen' ? <Icon name="pause" size={14} color={colors.accentText} /> : null}
              {log?.status === 'skipped' ? <Icon name="minus" size={14} color={colors.textMuted} /> : null}
            </View>
            <Txt variant={isToday ? 'smallStrong' : 'small'} tone={isToday ? 'default' : 'muted'}>
              {weekdayName(item)}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
});

export interface HabitCardProps {
  habit: Habit; logs: HabitLog[]; missing?: boolean; stats?: HabitStats; meta?: HabitMeta; date: string; focused?: boolean;
  /** Another habit has the same name: show when this one began, so the two can be told apart. */
  sharedName?: boolean;
  /** Bound as a planning habit (아침 계획 / 저녁 계획). */
  planningRole?: string;
  /** The first row of its group or card: no hairline above it. */
  first?: boolean;
  /** The steps are open below the row. */
  stepsOpen?: boolean;
  /** The row is still in the list only because its steps are open. */
  heldOpen?: boolean;
  onToggleSteps?: (habit: Habit) => void;
  /** The amount sheet of a day; `typing` starts in its number field. */
  onAdjust?: (habit: Habit, date: string, typing: boolean) => void;
  /** Selection mode for batch habit actions. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (habit: Habit) => void;
}

/**
 * One habit on the habits tab: its name (opens the habit), one grey line and the ring that records a unit. Memoised:
 * it re-renders when its habit, logs, stats or look change, or when `date` (today in the habit's time zone, passed by
 * the screen) rolls over, so a check-in always lands on the current day.
 */
export const HabitCard = memo(function HabitCard({
  habit, logs, missing, stats, meta, date, focused, sharedName, planningRole, first, stepsOpen, heldOpen, onToggleSteps, onAdjust,
  selectable, selected, onToggleSelect,
}: HabitCardProps) {
  const { colors } = useTheme();
  const { pressBlocked } = useSortableRow();
  const { startOfWeek } = usePersonalPrefs();
  const actions = useHabitActions();
  const steps = useStepCount(habit.id, date);
  const pomodoroProgress = useTodayPomodoroProgress(date);
  const todayLog = useMemo(() => logs.find((log) => log.log_date === date), [logs, date]);
  const progress = useMemo(() => periodProgress(habit, logs, date, startOfWeek), [habit, logs, date, startOfWeek]);
  const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
  const done = dayMet(habit, todayLog);
  const weeklyGoalMet = habit.cadence === 'weekly' && progress >= habit.target_count;
  const excused = todayLog?.status === 'skipped' || todayLog?.status === 'frozen' ? todayLog.status : undefined;
  const settled = habitSettled(habit, todayLog, progress);
  const priority = habitPriority(meta);
  const look = habitLook(habit.name, meta);
  const sets = done ? '' : formatHabitSetBadge(
    getHabitSetProgress(pomodoroProgress, date, habit.id, habitPlannedTotalSets(meta?.pomodoro)),
  );
  const line = [
    planningRole ?? '',
    sharedName ? startDateLabel(habit.start_date, Number(date.slice(0, 4))) : '',
    missing ? '' : habitLine({ habit, log: todayLog, weekProgress: progress, steps, sets: sets ?? '', streak: stats?.current_streak ?? 0 }),
  ].filter(Boolean).join(' · ');

  const open = () => {
    if (pressBlocked()) return;
    if (selectable) {
      haptic.tap();
      onToggleSelect?.(habit);
      return;
    }
    router.push({ pathname: '/habit/[id]', params: { id: habit.id } });
  };
  const adjust = (typing: boolean) => onAdjust?.(habit, date, typing);

  return (
    <Pressable
      accessibilityRole={selectable ? 'checkbox' : 'button'}
      accessibilityState={selectable ? { checked: !!selected } : undefined}
      accessibilityLabel={taskA11yLabel(selectable ? habit.name : habit.name + ' 자세히 보기', priority)}
      accessibilityValue={line ? { text: line } : undefined}
      onPress={open}
      style={[
        styles.row,
        { borderTopColor: colors.border, borderTopWidth: first ? 0 : StyleSheet.hairlineWidth },
        selectable && selected ? { backgroundColor: colors.accentSoft } : focused ? { backgroundColor: colors.surfaceMuted } : undefined,
      ]}>
      {selectable ? <SelectBox selected={!!selected} size={22} /> : null}
      {/* The steps button goes below the name where the two do not fit side by side. */}
      <View style={styles.rowMain}>
        <View style={styles.rowText}>
          <Txt variant={settled ? 'body' : 'bodyStrong'} tone={settled ? 'muted' : 'default'} numberOfLines={2}>
            <PriorityMark priority={priority} />{look.emoji ? `${look.emoji} ` : ''}{habit.name}
          </Txt>
          {line ? <Txt variant="small" tone="muted" tabular numberOfLines={2}>{line}</Txt> : null}
        </View>
        {!selectable && stepsButton({ total: steps.total, open: !!stepsOpen, settled, heldOpen: !!heldOpen }) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={stepCopy.fold(habit.name, !!stepsOpen)}
            aria-expanded={!!stepsOpen}
            hitSlop={4}
            onPress={() => {
              if (pressBlocked()) return;
              haptic.tap();
              onToggleSteps?.(habit);
            }}
            style={({ pressed }) => [styles.steps, { borderColor: colors.control }, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="smallStrong" tone="accent">{stepsOpen ? stepCopy.close : stepCopy.open}</Txt>
          </Pressable>
        ) : null}
      </View>
      {selectable ? null : (
        <CheckIn
          priority={priority} missing={missing} progress={todayCount} target={dayTarget(habit)} done={done} excused={excused}
          onPress={() => { if (!pressBlocked()) checkInDay(habit, date, '오늘', actions.setLog, adjust); }}
          onLongPress={() => {
            if (pressBlocked()) return;
            haptic.tap();
            adjust(false);
          }}
          label={taskA11yLabel(excused ? `${habit.name} ${DAY_STATE_LABEL[excused]}, 기록 취소` : checkInLabel(habit, done, weeklyGoalMet), priority)} />
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  // Two in a row: the usual side padding would break the label inside a word at 320 dp.
  halfButton: { flex: 1, minHeight: 42, paddingHorizontal: space.md },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.lg, paddingVertical: 6,
  },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.md, rowGap: space.xs },
  rowText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  steps: {
    minHeight: 40, paddingHorizontal: space.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  typed: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  typedInput: { flex: 1, minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md },
  // The seven days share the full width, a little into the card's padding: on a 320 dp screen that is all there is.
  weekStrip: { flexDirection: 'row', marginHorizontal: -space.sm },
  dayCell: { flex: 1, minHeight: 56, alignItems: 'center', gap: 4 },
  dot: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepperBox: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    borderRadius: radius.md, padding: space.sm,
  },
  stepperBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
  },
});
