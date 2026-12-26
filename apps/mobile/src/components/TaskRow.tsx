import { OpenAppButton } from '@/features/appLink/AppLink';
import { appLinksAvailable, openTaskApp } from '@/features/appLink/launch';
import { useTaskApp } from '@/features/appLink/taskApps';
import { useTaskPomo } from '@/features/tasks/taskPomo';
import { pomoCopy } from '@/features/tasks/taskPomoCopy';
import Feather from '@expo/vector-icons/Feather';
import { type ComponentProps, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PixelRatio, Platform, Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Extrapolation, interpolate, type SharedValue, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { isTaskHidden, openFamily } from '@/data/tasks';
import { runCopy } from '@/features/taskRun/copy';
import { useStartTaskFocus } from '@/features/focus/runtime';
import type { Density, SwipeAction as SwipeActionKind, SwipeRightSecondary } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { priorityMark, taskA11yLabel } from '@/features/tasks/priority';
import { dueBucket, dueDate, dueMinutes, formatDue, formatDurationMinutes, formatTime, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import type { Task } from '@/lib/shared';
import type { SubtaskProgress } from '@/lib/smart';
import { endUndo, getToastSnapshot } from '@/lib/toast';
import { fontFamily, priorityMarkStyle, priorityTone, space, type, useMotion, useTheme } from '@/theme';

import { Checkbox, CheckMark } from './Checkbox';
import { Later } from './Later';
import { SubtaskCheck } from './SubtaskCheck';
import { closeOtherOpenSwipe, registerOpenSwipe, unregisterOpenSwipe, useSortableRow } from './SortableList';
import { SelectBox, useOnCard } from './ui';

type AnySwipeAction = SwipeActionKind | SwipeRightSecondary;
type SwipeIconName = 'check' | 'sunrise' | 'clock' | 'play' | 'trash-2';

// Keep Korean words together where the platform supports it. Long, unspaced names still wrap.
const titleWrap = Platform.OS === 'web' ? { wordBreak: 'keep-all', overflowWrap: 'anywhere' } as TextStyle : null;

const LEFT_THRESHOLD = 72;
const RIGHT_THRESHOLD = 40;
/**
 * Horizontal travel (dp) before a swipe starts (ReanimatedSwipeable `dragOffsetFromLeft/Right` = Pan `activeOffsetX`).
 * Wide enough that a vertical scroll, which the ScrollView claims after its ~8dp touch slop, never turns into a swipe.
 * RNGH 3's ReanimatedSwipeable has no `failOffsetY` prop; the wide offset plays that part.
 */
const SWIPE_ACTIVE_OFFSET = 14;

/** Down to the foot of the row. More upwards would take the title's own taps. */
const SUBTASK_HIT = { top: 9, bottom: 16, left: 10, right: 16 } as const;

const DENSITY_METRICS: Record<Density, { paddingVertical: number; minHeight: number; checkTop: number }> = {
  compact: { paddingVertical: 7, minHeight: 40, checkTop: 7 },
  default: { paddingVertical: 11, minHeight: 46, checkTop: 11 },
  comfortable: { paddingVertical: 14, minHeight: 52, checkTop: 14 },
};
/** The 오늘 row: a title and at most one grey line, never lower than 56 dp. */
const TODAY_PADDING: Record<Density, number> = { compact: 7, default: 11, comfortable: 15 };

export interface TaskRowProps {
  task: Task;
  elapsed?: boolean;
  waitLabel?: string;
  projectName?: string;
  /** Open and completed direct subtasks, shown as a compact counter (`3` or `2/5`). */
  subtaskProgress?: SubtaskProgress;
  /** Whether inline subtasks beneath this row are currently expanded. */
  subtasksExpanded?: boolean;
  /** Toggles inline subtasks when tapping the subtask counter. */
  onToggleSubtasks?: (task: Task) => void;
  /** Hides the date when the surrounding section already states it. */
  hideStart?: boolean;
  hideDate?: boolean;
  /** Omits the bottom hairline border so sections and cards end cleanly. */
  isLast?: boolean;
  /** Pinned as one of Today's Top 3 MITs ("오늘의 핵심"). */
  isMit?: boolean;
  /** Marked for "오늘 저녁". */
  isEvening?: boolean;
  /** The highlighted task stays a normal, actionable row. */
  badge?: '지금' | '다음' | '추천';
  /** Its start button says 시작 where the other rows show ▶. Both start that one task. */
  namedStart?: boolean;
  /** Selection mode for batch operations. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (task: Task) => void;
  onPress: (task: Task) => void;
  onComplete: (task: Task) => void;
  onSchedule?: (task: Task) => void;
  onPostpone?: (task: Task) => void;
  onFocus?: (task: Task) => void;
  onDelete?: (task: Task) => void;
  /**
   * Long press (and the finger still down): multi-select for a task, `SubtaskMenu` for a subtask. Leave it out where the
   * row sits in a `SortableList`, which turns a hold into its own `onHold` (and a long press plus move into a drag).
   */
  onLongPress?: (task: Task) => void;
  swipeEnabled?: boolean;
  /** Standalone subtasks retain swipe-to-complete. Inline checks never complete from a swipe. */
  isSubtask?: boolean;
  inlineSubtask?: boolean;
  /** The row sits on a card, so its resting background is `colors.surface` (automatic inside `SectionCard`). */
  onSurface?: boolean;
  /** Highlighted by keyboard list navigation. */
  focused?: boolean;
  /**
   * `today`: the 오늘 row (DESIGN.md rule 19): check, title and one grey line (time or the overdue date in red, 반복,
   * subtasks), with its start button at the right. Its date and everything else live in the task itself and in the swipes.
   */
  variant?: 'default' | 'today' | 'matrix';
}

/** 지난 일 on 오늘: "11월 30일" without "(월)", so the title keeps its one line beside it. */
const withoutWeekday = (due: string) => due.replace(/ \([월화수목금토일]\)/, '');

/** Compact date/time label for half-width 2×2 matrix cards: M/D without weekday or project. */
function shortMatrixDate(
  task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>,
  timeFormat: '12h' | '24h',
  dayStartHour: number,
  hideDate?: boolean,
): string | null {
  const date = dueDate(task);
  if (!date) return null;
  const minutes = dueMinutes(task);
  const delta = logicalToday(task.timezone, dayStartHour).until(date).days;
  if (delta === 0) return minutes !== null ? formatTime(minutes, timeFormat) : (hideDate ? null : '오늘');
  if (delta === 1) return '내일';
  if (delta === -1) return '어제';
  return `${date.month}/${date.day}`;
}

function triggerThresholdHaptic() {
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

function SwipeActionButton({ icon, label, color, foreground, translation, threshold, onPress }: {
  icon: SwipeIconName; label: string; color: string; foreground: string;
  translation: SharedValue<number>; threshold: number; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.action, { backgroundColor: color }]}>
      <SwipeIconMotion translation={translation} side="right" threshold={threshold}>
        <Feather name={icon} size={20} color={foreground} />
      </SwipeIconMotion>
      <Text style={[styles.actionLabel, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

function SwipeSide({ translation, side, threshold, style, children }: {
  translation: SharedValue<number>; side: 'left' | 'right'; threshold: number;
  style: ComponentProps<typeof Animated.View>['style']; children: ReactNode;
}) {
  useAnimatedReaction(
    () => (side === 'left' ? translation.value >= threshold : translation.value <= -threshold),
    (crossed, prev) => {
      if (crossed && !prev) {
        scheduleOnRN(triggerThresholdHaptic);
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

export const TaskRow = memo(function TaskRow({
  task, elapsed, waitLabel, projectName, subtaskProgress, subtasksExpanded, onToggleSubtasks, hideDate, hideStart,
  isLast, isMit, isEvening, badge, namedStart, selectable, selected, onToggleSelect,
  onPress, onComplete, onSchedule, onPostpone, onFocus, onDelete, onLongPress, swipeEnabled = true, onSurface, focused,
  variant = 'default', isSubtask = !!task.parent_task_id, inlineSubtask,
}: TaskRowProps) {
  const { colors, taskTitleFace } = useTheme();
  const onCard = useOnCard() || !!onSurface;
  const prefs = usePersonalPrefs();
  const startTaskFocus = useStartTaskFocus();
  const metrics = DENSITY_METRICS[prefs.density];
  const swipe = useRef<SwipeableMethods>(null);
  const swipeToken = useMemo(() => ({ close: () => swipe.current?.close() }), []);
  const [checked, setChecked] = useState(false);
  const finishing = useRef(false);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeActionLock = useRef(false);
  const swipeLockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The completion a pending `finishTimer` will run, so unmounting early (a view switch right after a tick) still runs it. */
  const pendingComplete = useRef<(() => void) | null>(null);
  const settleOpacity = useSharedValue(1);
  // Inside a SortableList: no swiping while a row of it is held, and the release of a hold or drag is not a tap.
  const sortable = useSortableRow();
  /**
   * Set when this touch's long press fired. React Native's Pressability reads `onLongPress` again at release, and the
   * long press itself re-renders the row as selectable without one, so the release would otherwise count as a tap and
   * deselect the task that was just selected.
   */
  const longPressed = useRef(false);
  // On web, releasing a hold can remount the list before the synthetic click.
  // Only the selected row got a pointer-down. A different row may now be under the finger.
  const selectionPointer = useRef(false);
  const trackSelection = Platform.OS === 'web' && selectable;

  // Entering selection (or a drag starting) with the row swiped open puts it back first.
  const swipeOff = !swipeEnabled || !!selectable || sortable.dragging;
  useEffect(() => {
    if (swipeOff) {
      swipe.current?.close();
      unregisterOpenSwipe(swipeToken);
    }
  }, [swipeOff, swipeToken]);

  const clearTimers = useCallback(() => {
    if (finishTimer.current) {
      clearTimeout(finishTimer.current);
      finishTimer.current = null;
    }
    if (resetTimer.current) {
      clearTimeout(resetTimer.current);
      resetTimer.current = null;
    }
    if (swipeLockTimer.current) {
      clearTimeout(swipeLockTimer.current);
      swipeLockTimer.current = null;
    }
  }, []);

  useEffect(() => () => {
    unregisterOpenSwipe(swipeToken);
    const pending = finishTimer.current ? pendingComplete.current : null;
    pendingComplete.current = null;
    clearTimers();
    if (pending) {
      try {
        pending();
      } catch {
        // The row is gone; nothing to restore.
      }
    }
  }, [clearTimers, swipeToken]);

  // If the same row instance receives a different task or updated occurrence, restore visual state.
  useEffect(() => {
    if (!finishing.current && checked) {
      setChecked(false);
      settleOpacity.set(1);
    }
  }, [task.id, task.due_at, checked, settleOpacity]);

  const settleStyle = useAnimatedStyle(() => ({ opacity: settleOpacity.value }));

  const { reduced } = useMotion();
  const today = variant === 'today';
  const matrix = variant === 'matrix';
  const bucket = dueBucket(task, prefs.dayStartHour);
  const overdue = bucket === 'overdue';
  const due = matrix || (today && (hideDate || bucket === 'today'))
    ? null : formatDue(task, prefs.timeFormat, prefs.dayStartHour);

  const subtaskCount = subtaskProgress?.total ?? 0;
  const subtaskLabel = subtaskProgress
    ? (subtaskProgress.completed > 0 ? `${subtaskProgress.completed}/${subtaskProgress.total}` : String(subtaskProgress.open))
    : '';

  const resetFinishing = useCallback(() => {
    finishing.current = false;
    setChecked(false);
    settleOpacity.set(reduced ? 1 : withTiming(1, { duration: 115 }));
  }, [reduced, settleOpacity]);

  const finish = useCallback(() => {
    if (checked || finishing.current) return;
    // Finish a deferred child delete before completion reads the parent's open descendants.
    if (!task.recurrence_rule && getToastSnapshot().toast && [...openFamily(task.id)].some(isTaskHidden)) endUndo();
    finishing.current = true;
    setChecked(true);
    if (!reduced) settleOpacity.set(withTiming(0.58, { duration: 145 }));
    clearTimers();
    pendingComplete.current = () => onComplete(task);
    finishTimer.current = setTimeout(() => {
      finishTimer.current = null;
      pendingComplete.current = null;
      try {
        onComplete(task);
      } catch {
        resetFinishing();
        return;
      }
      if (task.recurrence_rule) {
        resetFinishing();
      } else {
        // Safety net: if completion fails or the task remains mounted/open, restore the row cleanly.
        resetTimer.current = setTimeout(() => {
          resetTimer.current = null;
          resetFinishing();
        }, 650);
      }
    }, reduced ? 0 : 160);
  }, [checked, clearTimers, onComplete, reduced, resetFinishing, settleOpacity, task]);

  const runFocus = useCallback(() => (onFocus ?? startTaskFocus)(task), [onFocus, startTaskFocus, task]);
  const { pressBlocked } = sortable;
  const canCheckPress = useCallback(() => !pressBlocked(), [pressBlocked]);
  const handleCheckPress = useCallback(() => {
    if (!pressBlocked()) finish();
  }, [finish, pressBlocked]);

  const lockSwipeAction = useCallback(() => {
    swipeActionLock.current = true;
    if (swipeLockTimer.current) clearTimeout(swipeLockTimer.current);
    swipeLockTimer.current = setTimeout(() => {
      swipeLockTimer.current = null;
      swipeActionLock.current = false;
    }, 350);
  }, []);

  const swipeVisual = (kind: AnySwipeAction): {
    key: AnySwipeAction; icon: SwipeIconName; label: string; color: string; foreground: string;
  } | null => {
    if (kind === 'none') return null;
    if (kind === 'complete') return { key: kind, icon: 'check', label: '완료', color: colors.accent, foreground: colors.onAccent };
    if (kind === 'tomorrow') {
      if (!onPostpone && !onSchedule) return null;
      return { key: kind, icon: 'sunrise', label: '내일', color: colors.textMuted, foreground: colors.background };
    }
    if (kind === 'schedule') {
      if (!onSchedule) return null;
      return { key: kind, icon: 'clock', label: '일정', color: colors.textMuted, foreground: colors.background };
    }
    if (kind === 'focus') return hideStart ? null : { key: kind, icon: 'play', label: '집중', color: colors.accent, foreground: colors.onAccent };
    if (kind === 'delete') {
      if (!onDelete) return null;
      return { key: kind, icon: 'trash-2', label: '삭제', color: colors.danger, foreground: colors.onDanger };
    }
    return null;
  };

  const executeSwipeAction = useCallback((kind: AnySwipeAction) => {
    if (swipeActionLock.current) return;
    if (kind === 'complete') {
      if (checked || finishing.current) return;
      lockSwipeAction();
      haptic.success();
      finish();
    } else if (kind === 'tomorrow') {
      const handler = onPostpone ?? onSchedule;
      if (!handler) return;
      lockSwipeAction();
      haptic.tap();
      handler(task);
    } else if (kind === 'schedule') {
      if (!onSchedule) return;
      lockSwipeAction();
      onSchedule(task);
    } else if (kind === 'focus') {
      lockSwipeAction();
      haptic.tap();
      runFocus();
    } else if (kind === 'delete') {
      if (!onDelete) return;
      lockSwipeAction();
      haptic.warning();
      onDelete(task);
    }
  }, [checked, finish, lockSwipeAction, onDelete, onPostpone, onSchedule, runFocus, task]);

  // Default rows (DESIGN.md rule 19): the date or time (red only for past days) and at most one faint item, the list name,
  // which the caller passes only where the screen mixes lists. Duration, repeat, tags, reminder and note live in the
  // task screen.
  const meta: {
    key: string; text: string; color: string;
    weight?: '500' | '600'; tabular?: boolean;
  }[] = [];
  const minutes = dueMinutes(task);
  if (!today && due && !(hideDate && minutes === null)) {
    const timeOnly = hideDate && minutes !== null;
    meta.push({
      key: 'due', text: timeOnly ? formatTime(minutes, prefs.timeFormat) : due,
      color: overdue ? colors.danger : colors.textMuted,
      weight: overdue ? '600' : undefined,
      tabular: true,
    });
  }
  if (!today && !matrix && subtaskCount && !onToggleSubtasks) {
    meta.push({ key: 'subtasks', text: subtaskLabel, color: colors.textFaint, tabular: true });
  }
  const mark = priorityMark(task.priority);
  // The mark wears the priority's colour until the task is checked, then fades with the title.
  const markColor = checked ? null : { color: priorityTone(colors, task.priority).text };
  const subtaskTone = subtasksExpanded ? colors.textMuted : colors.textFaint;
  const { column } = useLayout();
  const cue = today && !!badge;
  const linked = useTaskApp(task.id);
  const pomo = useTaskPomo(task.id);
  const app = appLinksAvailable && today && !selectable && !inlineSubtask && !task.completed_at ? linked : undefined;
  const showStart = !hideStart && today && !selectable && !isSubtask && !task.completed_at;
  const side = showStart || !!app;
  // Two buttons side by side leave a small screen or large text too little room for the title.
  const stackSide = showStart && !!app && column.width / Math.max(1, PixelRatio.getFontScale()) < 400;
  const matrixDue = matrix ? shortMatrixDate(task, prefs.timeFormat, prefs.dayStartHour, hideDate) : null;
  // 오늘's grey line. Red only for a past day (DESIGN.md rule 1); a time earlier today stays muted.
  // When `hideDate` is true (non-today day on 할 일), show only time (if timed) or `waitLabel` without repeating "내일"/"어제".
  const todayTime = !today ? null
    : waitLabel ? { text: waitLabel, color: colors.textMuted }
      : hideDate ? (minutes !== null
        ? { text: formatTime(minutes, prefs.timeFormat), color: overdue ? colors.danger : colors.textMuted }
        : null)
        : overdue && due ? { text: withoutWeekday(due), color: colors.danger }
          : bucket === 'today' && minutes !== null
            ? { text: formatTime(minutes, prefs.timeFormat), color: colors.textMuted }
            : bucket === 'upcoming' && due ? { text: due, color: colors.textMuted } : null;
  const planned = !cue ? null : !hideStart && pomo ? pomoCopy.short(pomo)
    : task.duration_minutes ? formatDurationMinutes(task.duration_minutes) : null;
  const facts = !today ? [] : [
    ...(cue ? [{ key: 'badge', text: badge, color: colors.accentText, strong: true }] : []),
    ...(todayTime ? [{ key: 'time', text: (elapsed ? '시간 지남 · ' : '') + todayTime.text, color: todayTime.color, strong: false }] : []),
    ...(planned ? [{ key: 'planned', text: planned, color: colors.textMuted, strong: false }] : []),
    ...(task.recurrence_rule ? [{ key: 'repeat', text: '반복', color: colors.textMuted, strong: false }] : []),
  ];
  const subtaskText = `하위 작업 ${subtaskProgress?.completed ?? 0}/${subtaskCount}`;
  const details = facts.length || isMit || isEvening || subtaskCount ? (
    <View style={styles.todayLine}>
      {isMit ? <Feather name="star" size={13} color={colors.accentText} /> : null}
      {isEvening ? <Feather name="moon" size={13} color={colors.textMuted} /> : null}
      {facts.map((fact, index) => (
        <Text key={fact.key} style={[(fact.strong ? type.smallStrong : type.small) as TextStyle, styles.tabular, { color: fact.color }]}>
          {fact.text}{index < facts.length - 1 ? ' ·' : ''}
        </Text>
      ))}
      {subtaskCount ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={subtaskText + (onToggleSubtasks ? (subtasksExpanded ? ' 접기' : ' 펼치기') : '')}
          disabled={!onToggleSubtasks} hitSlop={SUBTASK_HIT}
          style={styles.todaySubtaskBtn}
          onPress={(event) => {
            event.stopPropagation();
            if (sortable.pressBlocked() || finishing.current || checked) return;
            haptic.tap();
            onToggleSubtasks?.(task);
          }}>
          <Text style={[type.small as TextStyle, styles.tabular, { color: colors.textMuted }]}>{subtaskText}</Text>
          {onToggleSubtasks ? (
            <Feather name={subtasksExpanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textMuted} />
          ) : null}
        </Pressable>
      ) : null}
    </View>
  ) : null;

  const todayPadding = inlineSubtask ? 7 : TODAY_PADDING[prefs.density];
  const todayBody = today && (
    <View
      style={[
        styles.body, styles.todayBody, side && { paddingRight: space.sm },
        {
          paddingVertical: todayPadding,
          // Selecting takes the button away but keeps the row's height, so the rows below do not move.
          minHeight: inlineSubtask ? 48 : cue ? 64 : 56,
          borderBottomColor: colors.border,
          borderBottomWidth: isLast || cue ? 0 : StyleSheet.hairlineWidth,
        },
      ]}>
      <Text
        numberOfLines={5}
        textBreakStrategy="balanced" lineBreakStrategyIOS="hangul-word"
        style={[
          type.taskTitle as TextStyle, taskTitleFace, titleWrap,
          { color: checked ? colors.textMuted : colors.text },
          checked && { textDecorationLine: 'line-through' },
        ]}>
        {mark ? <Text style={[styles.mark, { color: colors.textMuted }]}>{mark + ' '}</Text> : null}
        {task.title}
      </Text>
      {details}
    </View>
  );

  const matrixBody = matrix && (
    <View
      style={[
        styles.matrixBody,
        {
          borderBottomColor: colors.border,
          borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
        },
      ]}>
      <Text
        numberOfLines={2}
        style={[
          type.small as TextStyle, taskTitleFace,
          styles.titleText,
          { color: checked ? colors.textFaint : colors.text },
          checked && { textDecorationLine: 'line-through' },
        ]}>
        {mark ? <Text style={[styles.mark, markColor]}>{mark + ' '}</Text> : null}
        {task.title}
      </Text>
      {matrixDue || subtaskCount > 0 || task.recurrence_rule ? (
        <View style={styles.matrixMeta}>
          {matrixDue ? (
            <Text
              numberOfLines={1}
              style={[
                type.caption as TextStyle,
                styles.tabular,
                { color: overdue ? colors.danger : colors.textMuted },
                overdue && { fontWeight: '600' },
              ]}>
              {matrixDue}
            </Text>
          ) : null}
          {task.recurrence_rule ? <Feather name="repeat" size={10} color={colors.textFaint} /> : null}
          {subtaskCount ? (
            <Text numberOfLines={1} style={[type.caption as TextStyle, styles.tabular, { color: colors.textFaint }]}>
              {subtaskLabel}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const rowStyle = ({ pressed }: { pressed: boolean }) => [
    styles.row,
    matrix && styles.matrixRow,
    today && !details && styles.todayPlain,
    { backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceMuted : focused || cue ? colors.accentSoft : onCard ? colors.surface : colors.background },
  ];
  const content = (
    <>
      {focused && !today ? <View pointerEvents="none" style={[styles.focusBar, { backgroundColor: colors.accent }]} /> : null}
      {today && focused ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderColor: colors.accent, borderWidth: 2 }]} /> : null}
      <View style={[styles.check, matrix ? styles.matrixCheck : today ? details ? { paddingTop: todayPadding } : styles.todayCheckAlone : { paddingTop: metrics.checkTop }]}>
        {/* One 22dp slot (18dp in matrix), so swapping the square check for the round select mark never shifts the title. */}
        <View style={matrix ? styles.matrixCheckSlot : styles.checkSlot}>
          {selectable ? (
            <SelectBox selected={!!selected} size={matrix ? 18 : 22} />
          ) : inlineSubtask ? (
            <CheckMark checked={checked} priority={task.priority} />
          ) : (
            <Checkbox
              checked={checked} size={matrix ? 17 : 20} priority={task.priority} label={task.title + ' 완료'} hitSlop={today ? 14 : undefined}
              canPress={canCheckPress}
              onPress={handleCheckPress} />
          )}
        </View>
      </View>
      {today ? todayBody : matrix ? matrixBody : (
      <View
        style={[
          styles.body,
          {
            paddingVertical: metrics.paddingVertical,
            minHeight: metrics.minHeight,
            borderBottomColor: colors.border,
            borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
          },
        ]}>
        <View style={styles.titleRow}>
          <Text
            numberOfLines={column.width < 400 ? 5 : 3}
            textBreakStrategy="balanced" lineBreakStrategyIOS="hangul-word"
            style={[
              type.taskTitle as TextStyle, taskTitleFace,
              styles.titleText, titleWrap,
              { color: checked ? colors.textFaint : colors.text },
              checked && { textDecorationLine: 'line-through' },
            ]}>
            {mark ? <Text style={[styles.mark, markColor]}>{mark + ' '}</Text> : null}
            {task.title}
          </Text>
          {isMit || isEvening ? (
            <View style={styles.badges}>
              {isMit ? <Feather name="star" size={13} color={colors.accentText} accessibilityLabel="오늘의 핵심" /> : null}
              {isEvening ? <Feather name="moon" size={13} color={colors.textMuted} accessibilityLabel="오늘 저녁" /> : null}
            </View>
          ) : null}
        </View>
        {meta.length || projectName || (subtaskCount && onToggleSubtasks) ? (
          <View style={styles.metaRow}>
            <View style={styles.meta}>
              {meta.map((item) => (
                <View key={item.key} style={styles.metaItem}>
                  {item.text ? (
                    <Text
                      style={[
                        type.meta as TextStyle,
                        { color: item.color },
                        item.weight && { fontWeight: item.weight },
                        item.tabular && styles.tabular,
                      ]}
                      numberOfLines={1}>
                      {item.text}
                    </Text>
                  ) : null}
                </View>
              ))}
              {subtaskCount && onToggleSubtasks ? (
                <Pressable
                  accessibilityRole="button" accessibilityLabel={`하위 작업 ${subtaskLabel} ${subtasksExpanded ? '접기' : '펼치기'}`}
                  hitSlop={10}
                  onPress={(event) => {
                    event.stopPropagation();
                    if (sortable.pressBlocked() || finishing.current || checked) return;
                    haptic.tap();
                    onToggleSubtasks(task);
                  }}
                  style={styles.metaItem}>
                  <Text style={[type.meta as TextStyle, styles.tabular, { color: subtaskTone }]}>{subtaskLabel}</Text>
                  <Feather name={subtasksExpanded ? 'chevron-up' : 'chevron-down'} size={12} color={subtaskTone} />
                </Pressable>
              ) : null}
            </View>
            {projectName ? (
              <Text style={[type.meta as TextStyle, styles.project, { color: colors.textFaint }]} numberOfLines={1}>{projectName}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
      )}
    </>
  );
  const sideStyle = {
    backgroundColor: focused || cue ? colors.accentSoft : onCard ? colors.surface : colors.background,
    borderBottomColor: colors.border, borderBottomWidth: isLast || cue ? 0 : StyleSheet.hairlineWidth,
  };
  const row = (
    <Animated.View style={[settleStyle, side && styles.withStart]}>
      {inlineSubtask && onLongPress ? (
        <SubtaskCheck
          label={taskA11yLabel(task.title, task.priority) + ' 완료'} checked={checked}
          onPressIn={() => closeOtherOpenSwipe(swipeToken)} onToggle={finish}
          onMenu={() => onLongPress(task)} style={rowStyle}>
          {content}
        </SubtaskCheck>
      ) : (
        <Pressable
          accessibilityRole={selectable ? 'checkbox' : 'button'}
          accessibilityState={selectable ? { checked: !!selected } : undefined}
          aria-checked={selectable ? !!selected : undefined}
          accessibilityLabel={taskA11yLabel(task.title, task.priority)
            + (elapsed ? ', 시간 지남' : '') + (badge ? ', ' + badge + ' 할 일' : '') + (isMit ? ', 오늘의 핵심' : '') + (isEvening ? ', 오늘 저녁' : '')}
          accessibilityHint={selectable ? '눌러서 선택 또는 해제' : '눌러서 자세히 보기'}
          onPointerDown={trackSelection ? () => { selectionPointer.current = true; } : undefined}
          onPointerCancel={trackSelection ? () => { selectionPointer.current = false; } : undefined}
          onPressIn={() => {
            longPressed.current = false;
            closeOtherOpenSwipe(swipeToken);
          }}
          onPress={({ nativeEvent }) => {
            if (longPressed.current) {
              longPressed.current = false;
              return;
            }
            if (sortable.pressBlocked() || finishing.current || checked) return;
            if (selectable && onToggleSelect) {
              // Keyboard and assistive activations have a click count of zero.
              if (trackSelection && nativeEvent && 'detail' in nativeEvent && nativeEvent.detail && !selectionPointer.current) return;
              selectionPointer.current = false;
              haptic.tap();
              onToggleSelect(task);
              return;
            }
            onPress(task);
          }}
          onLongPress={!selectable && onLongPress ? () => {
            longPressed.current = true;
            haptic.medium();
            onLongPress(task);
          } : undefined}
          delayLongPress={350}
          style={state => [rowStyle(state), side && { flex: 1, minWidth: 0 }]}>
          {content}
        </Pressable>
      )}
      {side ? (
        <View style={[stackSide ? styles.stackedSide : styles.side, sideStyle]}>
          {app ? (
            <OpenAppButton
              link={app} style={styles.openApp} onPressIn={() => closeOtherOpenSwipe(swipeToken)}
              onPress={() => {
                if (!pressBlocked() && !finishing.current && !checked && !swipeActionLock.current) openTaskApp(task.id);
              }} />
          ) : null}
          {showStart ? (
            <Pressable accessibilityRole="button" accessibilityLabel={runCopy.focus(task.title)}
              onPressIn={() => closeOtherOpenSwipe(swipeToken)}
              onPress={() => {
                if (!pressBlocked() && !finishing.current && !checked && !swipeActionLock.current) runFocus();
              }}
              style={({ pressed }) => [styles.start, { opacity: pressed ? 0.5 : 1 }]}>
              {namedStart ? (
                <View style={[styles.namedStart, { borderColor: colors.accent }]}>
                  <Text numberOfLines={1} style={[type.smallStrong as TextStyle, { color: colors.accentText }]}>{runCopy.startShort}</Text>
                </View>
              ) : <Feather name="play" size={17} color={colors.textMuted} />}
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );

  // Left-to-right runs at once (undo in its toast); right-to-left only reveals buttons, which act on a second tap.
  const leftAction = inlineSubtask ? null : isSubtask ? swipeVisual('complete') : swipeVisual(prefs.swipeLeft);
  const rightPrimary = isSubtask ? swipeVisual('delete') : swipeVisual(prefs.swipeRightPrimary);
  const rightSecondary = !isSubtask && prefs.swipeRightSecondary !== prefs.swipeRightPrimary ? swipeVisual(prefs.swipeRightSecondary) : null;
  const rightActions = [rightPrimary, rightSecondary].filter((item): item is NonNullable<typeof item> => item !== null);

  if (!leftAction && rightActions.length === 0) return row;
  // The Swipeable stays mounted when swiping is off (selection mode, a held row) so the row is not remounted mid-touch.
  return (
    <Swipeable
      ref={swipe} friction={1.25} overshootFriction={8} leftThreshold={LEFT_THRESHOLD} rightThreshold={RIGHT_THRESHOLD}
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
        <Later><SwipeSide translation={translation} side="left" threshold={LEFT_THRESHOLD} style={[styles.complete, { backgroundColor: leftAction.color }]}>
          <SwipeIconMotion translation={translation} side="left" threshold={LEFT_THRESHOLD}>
            <Feather name={leftAction.icon} size={22} color={leftAction.foreground} />
          </SwipeIconMotion>
          <Text style={[styles.actionLabel, { color: leftAction.foreground }]}>{leftAction.label}</Text>
        </SwipeSide></Later>
      ) : undefined}
      renderRightActions={rightActions.length > 0 ? (_progress, translation) => (
        <Later><SwipeSide translation={translation} side="right" threshold={RIGHT_THRESHOLD} style={styles.actions}>
          {rightActions.map((item) => (
            <SwipeActionButton
              key={item.key} icon={item.icon} label={item.label} color={item.color} foreground={item.foreground}
              translation={translation} threshold={RIGHT_THRESHOLD}
              onPress={() => {
                swipe.current?.close();
                unregisterOpenSwipe(swipeToken);
                executeSwipeAction(item.key);
              }} />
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
}, sameRow);

// Removing a task shifts the whole query array. Structural sharing by array index then
// produces new, value-identical task objects for the rows below it. Compare all fields,
// including callbacks and non-visual fields that will be passed back to the task actions.
function shallowEqual<T extends object>(a: T | undefined, b: T | undefined) {
  return a === b || (!!a && !!b && Object.keys(a).length === Object.keys(b).length
    && (Object.keys(a) as (keyof T)[]).every(key => Object.is(a[key], b[key])));
}

function sameRow(a: TaskRowProps, b: TaskRowProps) {
  return Object.keys(a).length === Object.keys(b).length && (Object.keys(a) as (keyof TaskRowProps)[]).every(key =>
    key === 'task' ? shallowEqual(a.task, b.task) : key === 'subtaskProgress'
      ? shallowEqual(a.subtaskProgress, b.subtaskProgress) : Object.is(a[key], b[key]));
}

const styles = StyleSheet.create({
  withStart: { flexDirection: 'row', minHeight: 44 },
  side: { flexDirection: 'row', alignItems: 'center' },
  stackedSide: { justifyContent: 'center' },
  openApp: { borderRadius: 0 },
  // ▶ stands on one line down the list, under the middle of 시작.
  start: { minWidth: 76, minHeight: 56, paddingRight: 12, alignItems: 'center', justifyContent: 'center' },
  namedStart: { minHeight: 36, minWidth: 56, paddingHorizontal: space.sm, borderRadius: 999, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.lg },
  focusBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  check: { paddingTop: 11, paddingRight: space.md },
  checkSlot: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 3, paddingVertical: 11, paddingRight: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 46 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 5 },
  titleText: { flex: 1 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  meta: { flex: 1, flexDirection: 'row', alignItems: 'center', columnGap: 10 },
  project: { flexShrink: 1, maxWidth: 160 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: 190 },
  tabular: { fontVariant: ['tabular-nums'] },
  complete: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.xl },
  actions: { flexDirection: 'row' },
  action: { width: 76, alignItems: 'center', justifyContent: 'center', gap: 4 },
  actionLabel: { fontFamily, fontSize: 12, fontWeight: '600' },
  mark: priorityMarkStyle,
  // A title alone stands in the middle of its row.
  todayPlain: { alignItems: 'center' },
  todayCheckAlone: { paddingTop: 0 },
  todayBody: { gap: 2, justifyContent: 'center' },
  todayLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, rowGap: 2 },
  // At the right, clear of the middle of the row, which opens the task.
  todaySubtaskBtn: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 2 },
  matrixRow: { paddingLeft: 10 },
  matrixCheck: { paddingTop: 9, paddingRight: 8 },
  matrixCheckSlot: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  matrixBody: { flex: 1, gap: 2, paddingVertical: 8, paddingRight: 10, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 38 },
  matrixMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
