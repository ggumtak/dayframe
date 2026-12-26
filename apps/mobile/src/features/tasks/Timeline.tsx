import { useTaskKinds } from './useTaskKinds';
import { router } from 'expo-router';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView as PlainScroll, StyleSheet, Text, type TextStyle,
  View,
} from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Checkbox } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { type SortScroll, useSortScroll } from '@/components/SortableList';
import {
  applyEdgeInsets, EDGE_START_SLOP, edgeScrollStep, leftHold, nextScroll, TAP_GUARD_MS, travelOf,
} from '@/components/sortableLogic';
import { Button, Chip, Icon, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { useDeleteFocus } from '@/data/focus';
import { useHabits } from '@/data/habits';
import { keys } from '@/data/keys';
import { type DoneToday, useCompletedTasks, useTaskActions, useTaskIndex } from '@/data/tasks';
import { useStartTaskFocus } from '@/features/focus/runtime';
import { type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useKeyboard, useKeyHandler } from '@/features/keyboard';
import { FAB_CLEARANCE } from '@/features/quick-add/QuickAdd';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { dueDate, dueMinutes, formatDurationMinutes, formatTime, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { repeatsOn } from '@/lib/occurrences';
import { sayDone } from '@/lib/say';
import { type FocusSession, nextOccurrence, type Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { elevation, priorityMarkStyle, priorityTone, radius, space, type, useTheme } from '@/theme';

import { OverdueBar } from './OverdueBar';
import { placementFits } from './placement';
import { priorityMark } from './priority';
import { PriorityPicker } from './PriorityPicker';
import { ScheduleSheet } from './ScheduleSheet';
import {
  assignRowTracks,
  BASE_HOUR_HEIGHT,
  computeHourOffsets,
  estimatedTimelineMinutes,
  EXTRA_TRACK_HEIGHT,
  findNextFreeSlot,
  FOCUS_STRIP_HEIGHT,
  type HourSlice,
  hourRowHeight,
  isTimelinePastDue,
  previewStartMinutes,
  sliceIntervalByHour,
  snapMinutesFromOffsets,
  type TrackedItem,
} from './timelineLayout';
import { usePlacementGuard } from './usePlacementGuard';
import { useTaskFlow } from './useTaskFlow';

const GUTTER = 66;
const EARLY_END_HOUR = 6;
const EARLY_BANNER_HEIGHT = 40;
const DEFAULT_BLOCK_MINUTES = 30;
const FUTURE_AUTO_PLACE_START = 9 * 60;
const SNAP_MINUTES = 10;
const MAX_SLOT_MINUTES = 23 * 60 + 50;
const MINUTE_MARKS = [0, 10, 20, 30, 40, 50] as const;
const DURATION_PRESETS = [10, 15, 30, 45, 60, 90, 120, 180] as const;
const TIMELINE_HOLD_DELAY_MS = 220;
const TIMELINE_HOLD_TOLERANCE = 12;

interface DragPreview {
  title: string;
  start: number;
  duration: number;
  sourceHour: number;
}

const clampSlot = (minutes: number) => Math.max(0, Math.min(MAX_SLOT_MINUTES, minutes));
const nearestHalfHour = (minutes: number) => clampSlot(Math.round(minutes / 30) * 30);

const hourLabel = (hour: number, timeFormat: TimeFormat) =>
  timeFormat === '24h'
    ? `${String(hour).padStart(2, '0')}:00`
    : (hour < 12 ? '오전 ' : '오후 ') + (hour % 12 === 0 ? 12 : hour % 12) + '시';

function formatTimeRange(start: number, actualDuration: number, timeFormat: TimeFormat): string {
  const endTotal = start + actualDuration;
  const endLabel = endTotal >= 1440
    ? `익일 ${formatTime(endTotal % 1440, timeFormat)}`
    : formatTime(endTotal, timeFormat);
  return `${formatTime(start, timeFormat)} ~ ${endLabel}`;
}

function formatRangeLabel(start: number, actualDuration: number, timeFormat: TimeFormat): string {
  return `${formatTimeRange(start, actualDuration, timeFormat)} · ${formatDurationMinutes(actualDuration)}`;
}

interface Placed {
  task: Task;
  start: number;
  /** Visual duration clamped to the end of the current day (<= 1440 - start) for slicing. */
  duration: number;
  /** True unclamped task duration used for labels, detail sheets, and summaries. */
  actualDuration: number;
  completed?: boolean;
  preview?: boolean;
  undoable?: boolean;
  occurrenceDueAt?: string | null;
}

interface PlaceEntry {
  task: Task;
  completed?: boolean;
  preview?: boolean;
  undoable?: boolean;
  occurrenceDueAt?: string | null;
  startOverride?: number | null;
}

interface TaskSlice extends HourSlice {
  entry: Placed;
}

interface FocusBlock {
  id: string;
  start: number;
  minutes: number;
  end: number;
  spent: number;
  label: string;
}

interface FocusSlice extends HourSlice {
  block: FocusBlock;
  showLabel: boolean;
}

/** Collects timed tasks with their exact start minute, clamped visual span, and true duration (default 30 min). */
function place(entries: PlaceEntry[]): Placed[] {
  return entries
    .map((entry) => {
      const start = entry.startOverride !== undefined ? entry.startOverride : dueMinutes(entry.task);
      if (start === null) return null;
      const raw = entry.task.duration_minutes ?? DEFAULT_BLOCK_MINUTES;
      const actualDuration = Math.max(5, raw);
      const duration = Math.max(5, Math.min(1440 - start, actualDuration));
      return { ...entry, start, duration, actualDuration };
    })
    .filter((item): item is Placed => item !== null)
    .sort((a, b) => a.start - b.start || b.duration - a.duration);
}

function HorizontalTaskBar({
  slice,
  track,
  trackHeight,
  topOffset,
  laneWidth,
  visibleHours,
  hourOffsets,
  heightsByHour,
  sortScroll,
  activeDragRef,
  dayOrder,
  nowMinutes,
  isPostMidnightLogicalToday,
  startHour,
  timeFormat,
  onComplete,
  onUncomplete,
  onTapTask,
  onRescheduleTime,
  onDragPreview,
  onResize,
}: {
  slice: TaskSlice;
  track: number;
  trackHeight: number;
  topOffset: number;
  laneWidth: number;
  visibleHours: readonly number[];
  hourOffsets: ReadonlyMap<number, number>;
  heightsByHour: ReadonlyMap<number, number>;
  sortScroll: SortScroll;
  activeDragRef: RefObject<string | null>;
  dayOrder: number;
  nowMinutes: number;
  isPostMidnightLogicalToday: boolean;
  startHour: number;
  timeFormat: TimeFormat;
  onComplete: (task: Task) => void;
  onUncomplete: (task: Task, occurrenceDueAt: string | null) => void;
  onTapTask: (task: Task) => void;
  onRescheduleTime?: (task: Task, minutes: number) => void;
  onResize: (task: Task, minutes: number) => void;
  onDragPreview: (preview: DragPreview | null) => void;
}) {
  const { colors, taskTitleFace } = useTheme();
  const { entry, leftPct, widthPct, isFirst, isLast } = slice;
  const { task, start, actualDuration, completed, preview, undoable, occurrenceDueAt } = entry;
  const mark = priorityMark(task.priority);
  const minMinutes = startHour * 60;
  const startRowOffset = topOffset + track * EXTRA_TRACK_HEIGHT + trackHeight / 2;
  const dragEnabled = !completed && !preview && !!onRescheduleTime;
  const barId = `${preview ? 'preview:' : ''}${task.id}:${slice.hour}`;

  // The right edge of the final slice resizes one-off tasks. Leave short slices and series to the sheet.
  const barWidth = laneWidth * widthPct / 100;
  const resizable = dragEnabled && isLast && barWidth >= 88 && !task.recurrence_rule && actualDuration <= 480
    && start + actualDuration <= 1440;
  const resizing = useRef(false);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const dragging = useSharedValue(false);

  const isDraggingRef = useRef(false);
  const lastSnapRef = useRef(start);
  const pressGuardRef = useRef({ active: false, endedAt: 0 });
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const downAt = useRef({ x: 0, y: 0 });
  const pointer = useRef({
    held: false,
    y: 0,
    startX: 0,
    startY: 0,
    translationX: 0,
    translationY: 0,
    startScroll: 0,
    maxTravel: 0,
  });
  const dragSessionRef = useRef(0);
  const edgeRaf = useRef<number | null>(null);
  const lastFrameTime = useRef(0);
  const didAutoScroll = useRef(false);
  const scrollLocked = useRef(false);

  const latest = useRef({
    barId,
    task,
    start,
    actualDuration,
    sliceHour: slice.hour,
    laneWidth,
    minMinutes,
    startRowOffset,
    visibleHours,
    hourOffsets,
    heightsByHour,
    sortScroll,
    activeDragRef,
    onRescheduleTime, onResize, resizable, barWidth,
    onDragPreview,
  });
  useEffect(() => {
    latest.current = {
      barId,
      task,
      start,
      actualDuration,
      sliceHour: slice.hour,
      laneWidth,
      minMinutes,
      startRowOffset,
      visibleHours,
      hourOffsets,
      heightsByHour,
      sortScroll,
      activeDragRef,
      onRescheduleTime, onResize, resizable, barWidth,
      onDragPreview,
    };
  });

  const pressBlocked = useCallback(
    () => pressGuardRef.current.active || (pressGuardRef.current.endedAt > 0 && Date.now() - pressGuardRef.current.endedAt < TAP_GUARD_MS),
    [],
  );

  const finishGuard = useCallback(() => {
    if (!pressGuardRef.current.active) return;
    pressGuardRef.current.active = false;
    pressGuardRef.current.endedAt = Date.now();
  }, []);

  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);

  const stopEdgeScroll = useCallback(() => {
    dragSessionRef.current += 1;
    pointer.current.held = false;
    if (edgeRaf.current !== null) {
      cancelAnimationFrame(edgeRaf.current);
      edgeRaf.current = null;
    }
    lastFrameTime.current = 0;
    if (didAutoScroll.current) {
      didAutoScroll.current = false;
      latest.current.sortScroll.setAutoScrolling?.(false);
    }
  }, []);

  const lockScroll = useCallback(() => {
    if (scrollLocked.current) return;
    scrollLocked.current = true;
    latest.current.sortScroll.setScrollEnabled?.(false);
  }, []);

  const unlockScroll = useCallback(() => {
    if (!scrollLocked.current) return;
    scrollLocked.current = false;
    latest.current.sortScroll.setScrollEnabled?.(true);
  }, []);

  useEffect(() => () => {
    clearHold();
    stopEdgeScroll();
    unlockScroll();
    if (latest.current.activeDragRef.current === latest.current.barId) {
      latest.current.activeDragRef.current = null;
    }
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      latest.current.onDragPreview(null);
    }
  }, [clearHold, stopEdgeScroll, unlockScroll]);

  /* eslint-disable react-hooks/refs */
  const pan = useMemo(() => {
    const updateSnap = (dx: number, totalY: number) => {
      const l = latest.current;
      const resize = resizing.current;
      dragX.set(resize ? 0 : dx);
      dragY.set(resize ? 0 : totalY);
      const snapped = snapMinutesFromOffsets({
        startMinutes: resize ? l.actualDuration : l.start,
        deltaX: dx,
        deltaY: totalY,
        laneWidth: l.laneWidth,
        visibleHours: l.visibleHours,
        offsets: l.hourOffsets,
        heightsByHour: l.heightsByHour,
        anchorHour: l.sliceHour,
        startRowOffset: l.startRowOffset,
        snapMinutes: resize ? 5 : SNAP_MINUTES,
        minMinutes: resize ? 5 : l.minMinutes,
      });
      const next = resize ? Math.min(snapped, 480, 1440 - l.start) : snapped;
      if (next !== lastSnapRef.current) {
        lastSnapRef.current = next;
        haptic.tap();
        l.onDragPreview({ title: l.task.title, start: resize ? l.start : next,
          duration: resize ? next : l.actualDuration, sourceHour: l.sliceHour });
      }
    };

    return Gesture.Pan()
      .enabled(dragEnabled)
      .manualActivation(true)
      .onTouchesDown((event, manager) => {
        const touch = event.allTouches[0];
        clearHold();
        const busy = latest.current.activeDragRef.current !== null && latest.current.activeDragRef.current !== latest.current.barId;
        if (!touch || event.numberOfTouches > 1 || busy) {
          if (event.numberOfTouches > 1 || busy) manager.fail();
          return;
        }
        resizing.current = latest.current.resizable && touch.x >= latest.current.barWidth - 24;
        downAt.current = { x: touch.absoluteX, y: touch.absoluteY };
        holdTimer.current = setTimeout(() => {
          holdTimer.current = null;
          manager.activate();
        }, TIMELINE_HOLD_DELAY_MS);
      })
      .onTouchesMove((event, manager) => {
        const touch = event.allTouches[0];
        if (!holdTimer.current || !touch) return;
        if (
          event.numberOfTouches > 1
          || leftHold(touch.absoluteX - downAt.current.x, touch.absoluteY - downAt.current.y, TIMELINE_HOLD_TOLERANCE)
        ) {
          clearHold();
          manager.fail();
        }
      })
      .onTouchesUp(clearHold)
      .onTouchesCancelled(clearHold)
      .runOnJS(true)
      .onStart((event) => {
        clearHold();
        const l = latest.current;
        if (l.activeDragRef.current !== null && l.activeDragRef.current !== l.barId) return;
        l.activeDragRef.current = l.barId;
        pressGuardRef.current.active = true;
        stopEdgeScroll();
        const session = ++dragSessionRef.current;
        lockScroll();
        isDraggingRef.current = true;
        dragging.set(true);
        dragX.set(0);
        dragY.set(0);
        lastSnapRef.current = resizing.current ? l.actualDuration : l.start;
        pointer.current = {
          held: true,
          y: event.absoluteY,
          startX: event.absoluteX,
          startY: event.absoluteY,
          translationX: 0,
          translationY: 0,
          startScroll: l.sortScroll.metrics.current.y,
          maxTravel: 0,
        };
        haptic.medium();
        l.onDragPreview({ title: l.task.title, start: l.start, duration: l.actualDuration, sourceHour: l.sliceHour });

        // A resize changes the length in place. Edge scrolling during a horizontal pull
        // would turn the scroll distance into extra hours near the bottom of the screen.
        if (resizing.current) return;
        const scrollView = l.sortScroll.ref.current;
        if (!scrollView) return;
        scrollView.measureInWindow((_x, top, _width, height) => {
          if (dragSessionRef.current !== session || !pointer.current.held || !isDraggingRef.current || height <= 0) return;
          if (edgeRaf.current !== null) {
            cancelAnimationFrame(edgeRaf.current);
            edgeRaf.current = null;
          }
          const effective = applyEdgeInsets(top, top + height, latest.current.sortScroll.edgeInsets);
          lastFrameTime.current = 0;

          const clearAutoScrolling = () => {
            if (!didAutoScroll.current) return;
            didAutoScroll.current = false;
            latest.current.sortScroll.setAutoScrolling?.(false);
          };

          const tick = (now: number) => {
            if (dragSessionRef.current !== session || !pointer.current.held || !isDraggingRef.current) {
              edgeRaf.current = null;
              clearAutoScrolling();
              return;
            }
            const dt = lastFrameTime.current > 0 ? Math.min(48, Math.max(0, now - lastFrameTime.current)) : 16.67;
            lastFrameTime.current = now;
            const scale = dt / 16.67;

            const { y, translationX, translationY, startScroll, maxTravel } = pointer.current;
            if (maxTravel < EDGE_START_SLOP && Math.abs(translationY) < EDGE_START_SLOP) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            const curScroll = latest.current.sortScroll;
            const metrics = curScroll.metrics.current;
            const step = edgeScrollStep(y, effective.top, effective.bottom);
            if (!step) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            const next = nextScroll(metrics.y, step * scale, metrics.max);
            if (next === metrics.y) {
              clearAutoScrolling();
              edgeRaf.current = requestAnimationFrame(tick);
              return;
            }
            if (!didAutoScroll.current) {
              didAutoScroll.current = true;
              curScroll.setAutoScrolling?.(true);
            }
            metrics.y = next;
            scrollView.scrollTo({ y: next, animated: false });
            const totalY = translationY + (next - startScroll);
            pointer.current.maxTravel = Math.max(pointer.current.maxTravel, Math.abs(totalY));
            updateSnap(translationX, totalY);
            edgeRaf.current = requestAnimationFrame(tick);
          };

          edgeRaf.current = requestAnimationFrame(tick);
        });
      })
      .onUpdate((event) => {
        if (!isDraggingRef.current) return;
        const dx = event.absoluteX - pointer.current.startX;
        const dy = event.absoluteY - pointer.current.startY;
        pointer.current.y = event.absoluteY;
        pointer.current.translationX = dx;
        pointer.current.translationY = dy;
        pointer.current.maxTravel = Math.max(pointer.current.maxTravel, travelOf(dx, dy));
        const scrollDelta = latest.current.sortScroll.metrics.current.y - pointer.current.startScroll;
        updateSnap(dx, resizing.current ? dy : dy + scrollDelta);
      })
      .onEnd((_event, success) => {
        stopEdgeScroll();
        unlockScroll();
        finishGuard();
        if (!isDraggingRef.current) return;
        isDraggingRef.current = false;
        const l = latest.current;
        if (l.activeDragRef.current === l.barId) l.activeDragRef.current = null;
        const target = lastSnapRef.current;
        dragging.set(false);
        dragX.set(withSpring(0, { damping: 20, stiffness: 280 }));
        dragY.set(withSpring(0, { damping: 20, stiffness: 280 }));
        l.onDragPreview(null);
        if (resizing.current) {
          if (success && pointer.current.maxTravel >= 4 && target !== l.actualDuration) l.onResize(l.task, target);
        } else if (success && target !== l.start) {
          l.onRescheduleTime?.(l.task, target);
        }
      })
      .onFinalize(() => {
        clearHold();
        stopEdgeScroll();
        unlockScroll();
        finishGuard();
        const l = latest.current;
        if (l.activeDragRef.current === l.barId) l.activeDragRef.current = null;
        if (isDraggingRef.current) {
          isDraggingRef.current = false;
          dragging.set(false);
          dragX.set(withSpring(0, { damping: 20, stiffness: 280 }));
          dragY.set(withSpring(0, { damping: 20, stiffness: 280 }));
          l.onDragPreview(null);
        }
      });
  }, [dragEnabled, clearHold, stopEdgeScroll, lockScroll, unlockScroll, finishGuard, dragX, dragY, dragging]);
  /* eslint-enable react-hooks/refs */

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }, { scale: dragging.value ? 1.03 : 1 }],
    zIndex: dragging.value ? 30 : preview ? 2 : completed ? 1 : 4,
    opacity: dragging.value ? 0.94 : completed ? 0.55 : preview ? 0.85 : 1,
  }));

  const isPastDue = !completed && !preview && isTimelinePastDue(dayOrder, start, nowMinutes, isPostMidnightLogicalToday);
  const rangeLabel = formatRangeLabel(start, actualDuration, timeFormat);
  const showCheckbox = !preview && isFirst && widthPct >= 33;
  const showPreviewIcon = !!preview && isFirst && widthPct >= 30;
  const showTime = isFirst && widthPct >= 45;
  const compactBar = widthPct < 28;

  // The block wears its priority: a 3px edge and a faint wash in the priority colour. 없음 stays neutral (the grey
  // `control` edge on `surfaceMuted`), like its checkbox: with the blue accent an accent block would read as 낮음. A
  // time already past shows in its red time label, not the edge, so red on the edge always means 높음.
  // Future repeat previews sit quietly in dashed neutral surface so real scheduled commitments stay primary.
  const tone = priorityTone(colors, task.priority);
  const edgeColor = completed ? colors.border : tone.mark;
  const wash = preview || completed ? colors.surface : task.priority < 4 ? tone.soft : colors.surfaceMuted;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          styles.barWrap,
          {
            top: topOffset + track * EXTRA_TRACK_HEIGHT,
            height: trackHeight,
            left: `${leftPct}%`,
            width: `${widthPct}%`,
          },
          animatedStyle,
        ]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={(preview ? '반복 예정 ' : completed ? '완료됨 ' : '') + rangeLabel + ' ' + task.title}
          accessibilityHint={resizable ? '길게 눌러 이동하거나 오른쪽 끝을 끌어 소요 시간을 조절할 수 있습니다' : !completed && !preview && onRescheduleTime ? '누르면 빠른 조작, 길게 눌러 옮기면 시간을 바꿀 수 있습니다' : undefined}
          onPress={() => {
            if (pressBlocked()) return;
            haptic.tap();
            if (completed || preview) {
              router.push({ pathname: '/task/[id]', params: { id: task.id } });
            } else {
              onTapTask(task);
            }
          }}
          style={({ pressed }) => [
            styles.barInner,
            compactBar && styles.barInnerCompact,
            {
              backgroundColor: wash,
              borderColor: colors.border,
              borderStyle: preview ? 'dashed' : 'solid',
              borderWidth: preview ? 1 : StyleSheet.hairlineWidth,
              borderLeftWidth: preview ? 1 : isFirst ? 3 : StyleSheet.hairlineWidth,
              borderLeftColor: preview ? colors.control : isFirst ? edgeColor : colors.border,
              borderTopLeftRadius: isFirst ? radius.sm : 2,
              borderBottomLeftRadius: isFirst ? radius.sm : 2,
              borderTopRightRadius: isLast ? radius.sm : 2,
              borderBottomRightRadius: isLast ? radius.sm : 2,
              opacity: pressed ? 0.72 : 1,
            },
          ]}>
          {showCheckbox ? (
            <Checkbox
              checked={!!completed}
              done={!!completed}
              size={16}
              priority={task.priority}
              canPress={() => !pressBlocked()}
              onPress={() => {
                if (completed) {
                  if (undoable) onUncomplete(task, occurrenceDueAt ?? null);
                } else {
                  onComplete(task);
                }
              }}
              label={task.title + (completed ? ' 완료 취소' : ' 완료')} />
          ) : showPreviewIcon ? (
            <Icon name="repeat" size={11} color={colors.textFaint} />
          ) : null}
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              (compactBar ? type.caption : type.small) as TextStyle,
              {
                color: completed ? colors.textFaint : preview ? colors.textMuted : isFirst ? colors.text : colors.textMuted,
                flex: 1,
              },
              taskTitleFace,
              completed && styles.struck,
            ]}>
            {isFirst && !completed && !preview && mark ? <Text style={[styles.mark, { color: tone.text }]}>{mark + ' '}</Text> : null}
            {isFirst ? task.title : `${task.title} (이어짐)`}
          </Text>
          {showTime && (!resizable || barWidth >= 195) ? (
            <Txt variant="caption" tone={isPastDue ? 'danger' : 'faint'} tabular numberOfLines={1}>
              {`${formatTime(start, timeFormat)}`}
            </Txt>
          ) : null}
          {resizable ? <View pointerEvents="none" style={{ width: 3, height: 15, borderRadius: 2, backgroundColor: tone.mark }} /> : null}
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * A day laid out as a horizontal 60-minute-per-row time grid (00–60 min across each hour row):
 * every task and focus bar spans strictly its exact minute interval (e.g. 12:10–12:40 -> 16.7%–66.7% of hour 12).
 */
export function Timeline({
  tasks, sessions, timeZone, day, overdueCount = 0, completedToday = [], repeatPreviews = [], onComplete, onAddAt, onRescheduleTime,
  onPlanOverdue, onMoveOverdueToday, onDeleteOverdue, onPickOverdue, onSchedule, onQuickAdd, onQuickMenu, keyboardActive = false,
}: {
  tasks: Task[];
  sessions: FocusSession[];
  timeZone: string;
  overdueCount?: number;
  completedToday?: DoneToday[];
  repeatPreviews?: Task[];
  /** The day shown (할 일 on another day); today when left out. Only today has the now line. */
  day?: Temporal.PlainDate;
  onComplete: (task: Task) => void;
  onAddAt: (minutes: number) => void;
  onRescheduleTime?: (task: Task, minutes: number) => void;
  onSchedule: (task: Task) => void;
  onQuickAdd?: () => void;
  onQuickMenu?: () => void;
  onPlanOverdue?: () => void;
  onMoveOverdueToday?: () => void;
  onDeleteOverdue?: () => void;
  onPickOverdue?: () => void;
  keyboardActive?: boolean;
}) {
  const { colors, taskTitleFace } = useTheme();
  const { keyboardMode } = useKeyboard();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const flow = useTaskFlow();
  const taskActions = useTaskActions();
  const startTaskFocus = useStartTaskFocus();
  const { focusable } = useTaskKinds();
  const { byId: openById } = useTaskIndex();
  const mayPlace = usePlacementGuard();
  const { data: completedAll } = useCompletedTasks();
  const { data: habits } = useHabits();
  const deleteFocus = useDeleteFocus();

  const {
    ref: scroll,
    context: sortScroll,
    scrollEnabled,
    onScroll: onSortScroll,
    onLayout: onSortLayout,
    onContentSizeChange,
  } = useSortScroll(undefined, { edgeInsets: { bottom: 56 } });
  const activeDragRef = useRef<string | null>(null);
  const scrolledDayRef = useRef<string | null>(null);
  const minute = useMinute();
  const nowInstant = useMemo(() => Temporal.Instant.fromEpochMilliseconds(minute * 60_000), [minute]);
  const now = useMemo(() => nowInstant.toZonedDateTimeISO(timeZone), [nowInstant, timeZone]);
  const todayDay = useMemo(() => logicalToday(timeZone, dayStartHour, nowInstant), [timeZone, dayStartHour, nowInstant]);
  const logicalDay = day ?? todayDay;
  const logicalDayKey = logicalDay.toString();
  const dayOrder = Temporal.PlainDate.compare(logicalDay, todayDay);
  const showsNow = dayOrder === 0;
  const isPostMidnightLogicalToday = showsNow && Temporal.PlainDate.compare(now.toPlainDate(), todayDay) > 0;
  const nowMinutes = now.hour * 60 + now.minute;

  const [allDayExpanded, setAllDayExpanded] = useState(false);
  const [earlyExpandedForDay, setEarlyExpandedForDay] = useState<string | null>(null);
  const earlyExpanded = earlyExpandedForDay === logicalDayKey;
  const setEarlyExpanded = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setEarlyExpandedForDay((current) => {
      const wasOpen = current === logicalDayKey;
      const open = typeof next === 'function' ? next(wasOpen) : next;
      return open ? logicalDayKey : null;
    });
  }, [logicalDayKey]);
  const pendingScrollRef = useRef<{ dayKey: string; minutes: number; animated: boolean } | null>(null);
  const [pickedFocus, setPickedFocus] = useState<FocusBlock | null>(null);
  const [confirmFocusDelete, setConfirmFocusDelete] = useState<FocusBlock | null>(null);
  const [confirmAllDayRepeat, setConfirmAllDayRepeat] = useState<Task | null>(null);
  const [pickedTaskId, setPickedTaskId] = useState<string | null>(null);
  // A task without a time, on its way to the first free slot.
  const [placing, setPlacing] = useState<{ task: Task; minutes: number } | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const selectedSlotRef = useRef<number | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [scrollY, setScrollY] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  const [laneWidth, setLaneWidth] = useState(320);

  const pickedTask = useMemo(
    () => (pickedTaskId ? tasks.find((task) => task.id === pickedTaskId) ?? null : null),
    [pickedTaskId, tasks],
  );

  const titleByTaskId = useMemo(() => {
    const map = new Map<string, string>();
    openById.forEach((task, id) => map.set(id, task.title));
    for (const task of completedAll ?? []) {
      if (!map.has(task.id)) map.set(task.id, task.title);
    }
    for (const item of completedToday) {
      if (!map.has(item.completion.task.id)) map.set(item.completion.task.id, item.completion.task.title);
    }
    return map;
  }, [openById, completedAll, completedToday]);

  const nameByHabitId = useMemo(
    () => new Map((habits ?? []).map((habit) => [habit.id, habit.name])),
    [habits],
  );

  const placed = useMemo(() => {
    const openIds = new Set(tasks.map((t) => t.id));
    const entries: PlaceEntry[] = tasks.map((task) => ({ task }));
    for (const { completion, undoable } of completedToday) {
      const { task } = completion;
      if (openIds.has(task.id) || task.all_day) continue;
      const effectiveDueAt = completion.occurrence_due_at ?? task.due_at;
      if (!effectiveDueAt) continue;
      const effectiveTask = effectiveDueAt === task.due_at ? task : { ...task, due_at: effectiveDueAt };
      const d = dueDate(effectiveTask);
      if (!d || Temporal.PlainDate.compare(d, logicalDay) !== 0) continue;
      entries.push({ task: effectiveTask, completed: true, undoable, occurrenceDueAt: completion.occurrence_due_at });
    }
    for (const task of repeatPreviews) {
      if (openIds.has(task.id)) continue;
      const previewStart = previewStartMinutes(task, dueMinutes(task));
      if (previewStart === null) continue;
      entries.push({ task, preview: true, startOverride: previewStart });
    }
    return place(entries);
  }, [tasks, completedToday, repeatPreviews, logicalDay]);

  const occupiedForAutoPlace = useMemo(() => placed.filter((item) => !item.completed), [placed]);
  // Look ahead only on demand. Project scheduled repeats even before the current occurrence is complete.
  const canUseSlot = (task: Task, date: Temporal.PlainDate, slot: number) =>
    mayPlace(task, date) && placementFits(date, slot, task.duration_minutes ?? DEFAULT_BLOCK_MINUTES,
      task.timezone, dayStartHour, Temporal.Now.instant());
  const offerAnotherDay = (task: Task) => {
    const target = logicalDay.add({ days: 1 });
    if (dayOrder >= 0 && !task.recurrence_rule) {
      const open = [...openById.values()].filter((item) => item.id !== task.id && !item.all_day);
      const entries: PlaceEntry[] = open.filter((item) => dueDate(item)?.equals(target)).map((item) => ({ task: item }));
      for (const item of repeatsOn(open, target, nextOccurrence)) {
        const start = previewStartMinutes(item, dueMinutes(item));
        if (start !== null) entries.push({ task: item, startOverride: start });
      }
      const slot = findNextFreeSlot(place(entries), FUTURE_AUTO_PLACE_START, task.duration_minutes ?? DEFAULT_BLOCK_MINUTES, 0);
      if (slot !== null && canUseSlot(task, target, slot)) {
        const label = (dayOrder === 0 ? '내일' : target.month + '/' + target.day) + ' ' + formatTime(slot, timeFormat);
        showToast('빈 시간이 부족해요.', {
          actionLabel: label + ' 이동',
          onAction: () => {
            if (canUseSlot(task, target, slot)) flow.reschedule(task, target, slot);
            else showToast('시간이나 시작 조건이 바뀌었어요. 다시 확인해 주세요.', { why: 'blocked' });
          },
        });
        return;
      }
    }
    showToast(dayOrder < 0 ? '이미 지난 날짜예요.' : '이날은 남은 빈 시간이 부족해요.', {
      actionLabel: '날짜 변경', onAction: () => onSchedule(task),
    });
  };
  const allDay = useMemo(() => tasks.filter((task) => task.all_day), [tasks]);
  const shownAllDay = allDayExpanded ? allDay : allDay.slice(0, 2);
  const hiddenAllDay = allDay.length - shownAllDay.length;

  const focusBlocks = useMemo<FocusBlock[]>(() => sessions.flatMap((session) => {
    if (session.status !== 'completed' || !session.ended_at) return [];
    const start = Temporal.Instant.from(session.started_at).toZonedDateTimeISO(timeZone);
    if (Temporal.PlainDate.compare(start.toPlainDate(), logicalDay) !== 0) return [];
    const totalMinutes = Temporal.Instant.from(session.started_at).until(Temporal.Instant.from(session.ended_at)).total('minutes');
    const minutes = Math.max(5, totalMinutes);
    const end = Temporal.Instant.from(session.ended_at).toZonedDateTimeISO(timeZone);
    const label = session.task_id
      ? (titleByTaskId.get(session.task_id) ?? '집중')
      : session.habit_id
        ? (nameByHabitId.get(session.habit_id) ?? '습관 집중')
        : '집중';
    return [{
      id: session.id,
      start: start.hour * 60 + start.minute,
      minutes,
      end: end.hour * 60 + end.minute,
      spent: Math.round(totalMinutes),
      label,
    }];
  }), [sessions, timeZone, logicalDay, titleByTaskId, nameByHabitId]);

  const dailySummary = useMemo(() => {
    const scheduledMinutes = estimatedTimelineMinutes(placed);
    const focusMinutes = focusBlocks.reduce((sum, block) => sum + Math.max(0, block.spent), 0);
    const parts: string[] = [];
    if (scheduledMinutes > 0) parts.push(`예정 ${formatDurationMinutes(scheduledMinutes)}`);
    if (focusMinutes > 0) parts.push(`집중 ${formatDurationMinutes(focusMinutes)}`);
    return parts.join(' · ');
  }, [placed, focusBlocks]);

  const taskSlicesByHour = useMemo(() => {
    const byHour = new Map<number, TaskSlice[]>();
    for (const entry of placed) {
      for (const slice of sliceIntervalByHour(entry.start, entry.duration)) {
        const list = byHour.get(slice.hour) ?? [];
        list.push({ ...slice, entry });
        byHour.set(slice.hour, list);
      }
    }
    const tracked = new Map<number, TrackedItem<TaskSlice>[]>();
    byHour.forEach((list, hour) => {
      tracked.set(hour, assignRowTracks(list));
    });
    return tracked;
  }, [placed]);

  const focusSlicesByHour = useMemo(() => {
    const byHour = new Map<number, FocusSlice[]>();
    for (const block of focusBlocks) {
      const slices = sliceIntervalByHour(block.start, block.minutes);
      let labelIndex = 0;
      let maxWidth = 0;
      slices.forEach((slice, index) => {
        if (slice.widthPct > maxWidth) {
          maxWidth = slice.widthPct;
          labelIndex = index;
        }
      });
      const chosenLabelIdx = maxWidth >= 20 ? labelIndex : 0;
      slices.forEach((slice, index) => {
        const list = byHour.get(slice.hour) ?? [];
        list.push({ ...slice, block, showLabel: index === chosenLabelIdx });
        byHour.set(slice.hour, list);
      });
    }
    const tracked = new Map<number, TrackedItem<FocusSlice>[]>();
    byHour.forEach((list, hour) => {
      tracked.set(hour, assignRowTracks(list));
    });
    return tracked;
  }, [focusBlocks]);

  const activeSlot = keyboardActive && keyboardMode ? selectedSlot : null;
  const hasEarlyContent = useMemo(
    () => placed.some((item) => item.start < EARLY_END_HOUR * 60)
      || focusBlocks.some((block) => block.start < EARLY_END_HOUR * 60)
      || (showsNow && !isPostMidnightLogicalToday && nowMinutes < EARLY_END_HOUR * 60)
      || (activeSlot !== null && activeSlot < EARLY_END_HOUR * 60),
    [placed, focusBlocks, showsNow, isPostMidnightLogicalToday, nowMinutes, activeSlot],
  );
  const startHour = !hasEarlyContent && !earlyExpanded ? EARLY_END_HOUR : 0;
  const showEarlyToggle = !hasEarlyContent;
  const gridOffsetTop = showEarlyToggle ? EARLY_BANNER_HEIGHT : 0;

  const visibleHours = useMemo(
    () => Array.from({ length: 24 - startHour }, (_, index) => startHour + index),
    [startHour],
  );

  const heightsByHour = useMemo(() => {
    const map = new Map<number, number>();
    for (const hour of visibleHours) {
      const taskTracks = taskSlicesByHour.get(hour)?.[0]?.trackCount ?? 0;
      const focusTracks = focusSlicesByHour.get(hour)?.[0]?.trackCount ?? 0;
      map.set(hour, hourRowHeight(taskTracks, focusTracks));
    }
    return map;
  }, [visibleHours, taskSlicesByHour, focusSlicesByHour]);

  const { offsets: hourOffsets } = useMemo(
    () => computeHourOffsets(visibleHours, heightsByHour),
    [visibleHours, heightsByHour],
  );

  const updateSlot = useCallback((next: number | null) => {
    selectedSlotRef.current = next;
    setSelectedSlot(next);
  }, []);

  const yForMinutes = useCallback(
    (minutes: number) => {
      const hour = Math.max(startHour, Math.min(23, Math.floor(minutes / 60)));
      const offset = hourOffsets.get(hour) ?? (hour - startHour) * BASE_HOUR_HEIGHT;
      return gridOffsetTop + offset;
    },
    [gridOffsetTop, hourOffsets, startHour],
  );

  const scrollToMinutes = useCallback((minutes: number, animated = true) => {
    if (minutes < startHour * 60) {
      pendingScrollRef.current = { dayKey: logicalDayKey, minutes, animated };
      setEarlyExpanded(true);
      return;
    }
    const y = Math.max(0, yForMinutes(minutes) - BASE_HOUR_HEIGHT * 1.5);
    scroll.current?.scrollTo({ y, animated });
  }, [logicalDayKey, scroll, setEarlyExpanded, startHour, yForMinutes]);

  // Complete a scroll to an early hour once the 0..5 rows mount and their offsets are computed.
  useEffect(() => {
    const pending = pendingScrollRef.current;
    if (!pending) return;
    if (pending.dayKey !== logicalDayKey) {
      pendingScrollRef.current = null;
      return;
    }
    if (pending.minutes < startHour * 60) return;
    pendingScrollRef.current = null;
    const y = Math.max(0, yForMinutes(pending.minutes) - BASE_HOUR_HEIGHT * 1.5);
    requestAnimationFrame(() => {
      scroll.current?.scrollTo({ y, animated: pending.animated });
    });
  }, [logicalDayKey, startHour, yForMinutes, scroll]);

  const initialScrollMinutes = useMemo(() => {
    if (showsNow) return isPostMidnightLogicalToday ? FUTURE_AUTO_PLACE_START : nowMinutes;
    const starts: number[] = [
      ...placed.map((item) => item.start),
      ...focusBlocks.map((block) => block.start),
    ];
    return starts.length > 0 ? Math.min(...starts) : FUTURE_AUTO_PLACE_START;
  }, [showsNow, isPostMidnightLogicalToday, nowMinutes, placed, focusBlocks]);

  useEffect(() => {
    if (viewportH <= 0 || scrolledDayRef.current === logicalDayKey) return;
    scrolledDayRef.current = logicalDayKey;
    scrollToMinutes(initialScrollMinutes, false);
  }, [logicalDayKey, viewportH, initialScrollMinutes, scrollToMinutes]);

  const handleUncomplete = useCallback((task: Task, occurrenceDueAt: string | null) => {
    flow.uncomplete(task, occurrenceDueAt);
    haptic.tap();
    showToast(`‘${task.title}’${josa(task.title, '을/를')} 할 일로 되돌렸습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        const current = openTasks.find((item) => item.id === task.id);
        if (current) taskActions.complete(current, task.completed_at);
      },
    });
  }, [flow, taskActions]);

  const handleKey = useCallback((event: HardwareKeyEvent): boolean => {
    if (event.editing || event.modal) return false;

    if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) {
      const current = selectedSlotRef.current;
      const next = current === null ? nearestHalfHour(nowMinutes) : clampSlot(current + 30);
      updateSlot(next);
      scrollToMinutes(next);
      return true;
    }
    if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) {
      const current = selectedSlotRef.current;
      const next = current === null ? nearestHalfHour(nowMinutes) : clampSlot(current - 30);
      updateSlot(next);
      scrollToMinutes(next);
      return true;
    }
    if (matchesCombo(event, 'enter')) {
      const current = selectedSlotRef.current;
      if (current !== null) {
        if (!event.repeat) {
          haptic.tap();
          onAddAt(current);
        }
        return true;
      }
      return false;
    }
    if (matchesCombo(event, 't')) {
      if (!event.repeat) {
        haptic.tap();
        const target = nearestHalfHour(nowMinutes);
        updateSlot(target);
        scrollToMinutes(nowMinutes);
      }
      return true;
    }
    if (matchesCombo(event, 'escape')) {
      if (selectedSlotRef.current !== null) {
        if (!event.repeat) updateSlot(null);
        return true;
      }
      return false;
    }
    return false;
  }, [nowMinutes, onAddAt, scrollToMinutes, updateSlot]);

  useKeyHandler(handleKey, {
    enabled: keyboardActive && !pickedFocus && !pickedTask && !placing && !confirmFocusDelete && !confirmAllDayRepeat,
    priority: KEY_PRIORITY.screen,
  });

  const nowY = yForMinutes(nowMinutes);
  const nowRowH = heightsByHour.get(now.hour) ?? BASE_HOUR_HEIGHT;
  const nowOffscreen = viewportH > 0 && (nowY + nowRowH < scrollY + 16 || nowY > scrollY + viewportH - 32);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onSortScroll(event);
    setScrollY(event.nativeEvent.contentOffset.y);
  }, [onSortScroll]);

  const shiftPickedStart = (deltaMinutes: number) => {
    if (!pickedTask) return;
    const current = dueMinutes(pickedTask);
    if (current === null) return;
    const next = Math.max(0, Math.min(24 * 60 - SNAP_MINUTES, current + deltaMinutes));
    if (next === current) return;
    haptic.tap();
    if (onRescheduleTime) {
      onRescheduleTime(pickedTask, next);
    } else {
      flow.reschedule(pickedTask, logicalDay, next);
    }
  };

  const resizeTask = (task: Task, minutes: number) => {
    flow.update(task.id, { duration_minutes: minutes });
    showToast('소요 시간 · ' + formatDurationMinutes(minutes), {
      actionLabel: '실행 취소',
      onAction: () => flow.update(task.id, { duration_minutes: task.duration_minutes }),
    });
  };

  const setPickedDuration = (minutes: number) => {
    if (!pickedTask) return;
    const clamped = Math.max(5, Math.min(480, minutes));
    haptic.tap();
    flow.update(pickedTask.id, { duration_minutes: clamped });
  };

  const executeMoveToAllDay = (target: Task, isRecurringSeries: boolean) => {
    haptic.tap();
    const undo = flow.reschedule(target, logicalDay, null, { silent: true });
    showToast(
      isRecurringSeries
        ? `반복 할 일 ‘${target.title}’의 일정을 종일로 바꿨습니다.`
        : `‘${target.title}’${josa(target.title, '을/를')} 종일 할 일로 옮겼습니다.`,
      {
        actionLabel: '실행 취소',
        onAction: undo,
      },
    );
  };

  const movePickedToAllDay = () => {
    if (!pickedTask) return;
    const target = pickedTask;
    setPickedTaskId(null);
    // Moving a repeating task to all-day clears `recurrence_local_time` across its series, so confirm first.
    if (target.recurrence_rule) {
      setConfirmAllDayRepeat(target);
      return;
    }
    executeMoveToAllDay(target, false);
  };

  const startFocusForPicked = () => {
    if (!pickedTask) return;
    setPickedTaskId(null);
    startTaskFocus(pickedTask);
  };

  const pickedStart = pickedTask ? dueMinutes(pickedTask) : null;
  const pickedDuration = pickedTask?.duration_minutes ?? DEFAULT_BLOCK_MINUTES;

  return (
    <View style={{ flex: 1 }}>
      {overdueCount > 0 && onPlanOverdue && onMoveOverdueToday ? (
        <OverdueBar
          count={overdueCount} separator
          onSpread={onPlanOverdue} spreadLabel={`기한이 지난 할 일 ${overdueCount}개 일정 분산`}
          onMoveToday={onMoveOverdueToday} moveTodayLabel="기한 지난 할 일 모두 오늘로 옮기기"
          onDeleteAll={onDeleteOverdue} onPickDelete={onPickOverdue} />
      ) : null}

      {dailySummary || onQuickAdd ? (
        <View style={[styles.summaryStrip, { borderBottomColor: colors.border }]}>
          <Txt variant="caption" tone="muted" tabular numberOfLines={1} style={{ flex: 1 }}>{dailySummary}</Txt>
          {onQuickAdd ? (
            <Pressable accessibilityRole="button" accessibilityLabel="할 일 빠른 추가" onPress={onQuickAdd} onLongPress={onQuickMenu}
              style={({ pressed }) => ({ minHeight: 40, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.6 : 1 })}>
              <Icon name="plus" size={16} color={colors.accentText} />
              <Txt variant="smallStrong" tone="accent">할 일 추가</Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {allDay.length ? (
        <View style={[styles.allDay, { borderBottomColor: colors.border }]}>
          <Txt variant="caption" tone="faint" tabular style={{ width: GUTTER - space.sm, paddingTop: 8 }}>종일 {allDay.length}</Txt>
          <View style={{ flex: 1, gap: 6 }}>
            {shownAllDay.map((task) => (
              <Pressable
                key={task.id} accessibilityRole="button" accessibilityLabel={task.title}
                onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}
                style={[styles.allDayItem, { backgroundColor: colors.surfaceMuted }]}>
                <Checkbox checked={false} size={18} priority={task.priority} onPress={() => onComplete(task)} label={task.title + ' 완료'} />
                <Text numberOfLines={1} style={[type.small as TextStyle, taskTitleFace, { color: colors.text, flex: 1 }]}>
                  {task.priority < 4 ? <Text style={[styles.mark, { color: priorityTone(colors, task.priority).text }]}>{priorityMark(task.priority) + ' '}</Text> : null}
                  {task.title}
                </Text>
                {task.duration_minutes ? (
                  <Txt variant="caption" tone="faint" tabular>{formatDurationMinutes(task.duration_minutes)}</Txt>
                ) : null}
                {onRescheduleTime ? (
                  <IconButton
                    name="clock" label={task.title + ' 시간 정하기'} size={14} color={colors.textMuted}
                    onPress={() => {
                      if (!mayPlace(task, logicalDay)) {
                        showToast('먼저 할 일을 마친 뒤 배치해 주세요.', { why: 'blocked' });
                        return;
                      }
                      const searchFrom = dayOrder === 0 ? nowMinutes : FUTURE_AUTO_PLACE_START;
                      const buffer = dayOrder === 0 ? 5 : 0;
                      const slot = dayOrder < 0 || isPostMidnightLogicalToday ? null : findNextFreeSlot(
                        occupiedForAutoPlace,
                        searchFrom,
                        task.duration_minutes ?? DEFAULT_BLOCK_MINUTES,
                        buffer,
                      );
                      if (slot === null || !canUseSlot(task, logicalDay, slot)) {
                        offerAnotherDay(task);
                        return;
                      }
                      haptic.tap();
                      setPlacing({ task, minutes: slot });
                    }}
                    style={{ width: 28, height: 28 }} />
                ) : null}
              </Pressable>
            ))}
            {allDay.length > 2 ? (
              <Pressable
                hitSlop={6}
                onPress={() => {
                  haptic.tap();
                  setAllDayExpanded((open) => !open);
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 }}>
                <Icon name={allDayExpanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textFaint} />
                <Txt variant="caption" tone="muted" tabular style={{ fontWeight: '600' }}>
                  {allDayExpanded ? '종일 할 일 접기' : `종일 할 일 ${hiddenAllDay}개 더 보기`}
                </Txt>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Box-less 60-minute horizontal ruler header (00, 10, 20, 30, 40, 50) */}
      <View style={[styles.rulerRow, { borderBottomColor: colors.border }]}>
        <View style={styles.gutterCol}>
          <Txt variant="caption" tone="faint">시간</Txt>
        </View>
        <View
          style={styles.rulerTrack}
          onLayout={(event) => {
            const w = event.nativeEvent.layout.width;
            if (w > 0) setLaneWidth(w);
          }}>
          {MINUTE_MARKS.map((mark) => (
            <View key={mark} style={styles.rulerCell}>
              <Txt variant="caption" tone="faint" tabular>{String(mark).padStart(2, '0')}</Txt>
            </View>
          ))}
        </View>
      </View>

      <View style={{ flex: 1, position: 'relative' }}>
        <ScrollView
          ref={scroll}
          scrollEnabled={scrollEnabled}
          contentContainerStyle={{ paddingBottom: FAB_CLEARANCE }}
          onScroll={handleScroll}
          onContentSizeChange={onContentSizeChange}
          scrollEventThrottle={16}
          onLayout={(event) => {
            onSortLayout(event);
            const h = event.nativeEvent.layout.height;
            if (h > 0) setViewportH(h);
          }}>
          {showEarlyToggle ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={earlyExpanded ? '새벽 0~6시 접기' : '새벽 0~6시 펼치기'}
              onPress={() => {
                haptic.tap();
                setEarlyExpanded((open) => !open);
              }}
              style={({ pressed }) => [
                styles.earlyToggle,
                { borderBottomColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
              ]}>
              <Icon name="moon" size={13} color={colors.textFaint} />
              <Txt variant="caption" tone="muted" style={{ fontWeight: '600' }}>
                {earlyExpanded ? '새벽 0~6시 접기' : '새벽 0~6시 펼치기'}
              </Txt>
              <Icon name={earlyExpanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.textFaint} />
            </Pressable>
          ) : null}

          {visibleHours.map((hour) => {
            const rowHeight = heightsByHour.get(hour) ?? BASE_HOUR_HEIGHT;
            const trackedTasks = taskSlicesByHour.get(hour) ?? [];
            const trackedFocus = focusSlicesByHour.get(hour) ?? [];
            const isNowHour = showsNow && !isPostMidnightLogicalToday && hour === now.hour;
            const isDragSourceHour = dragPreview?.sourceHour === hour;
            const hasTasks = trackedTasks.length > 0;
            const taskBarHeight = 32;
            const taskTopOffset = trackedFocus.length > 0 ? 6 : Math.max(6, (BASE_HOUR_HEIGHT - taskBarHeight) / 2);

            return (
              <View
                key={hour}
                style={[styles.hourRow, { height: rowHeight, borderBottomColor: colors.border }, isDragSourceHour && styles.hourRowDragging]}>
                <View style={styles.gutterCol}>
                  {isNowHour ? (
                    <View style={[styles.nowHourPill, { backgroundColor: colors.text }]}>
                      <Text numberOfLines={1} style={[styles.nowHourText, { color: colors.background }]}>
                        {hourLabel(hour, timeFormat)}
                      </Text>
                    </View>
                  ) : (
                    <Txt variant="caption" tone="faint" tabular numberOfLines={1}>
                      {hourLabel(hour, timeFormat)}
                    </Txt>
                  )}
                </View>

                <View style={styles.hourGrid}>
                  {/* Six 10-minute background grid cells (00, 10, 20, 30, 40, 50) */}
                  <View style={styles.slotRow}>
                    {MINUTE_MARKS.map((mark, index) => {
                      const slotMinutes = hour * 60 + mark;
                      const slotSelected = activeSlot !== null && activeSlot >= slotMinutes && activeSlot < slotMinutes + 10;
                      const isHalfHour = mark === 30;
                      return (
                        <Pressable
                          key={mark}
                          accessibilityRole="button"
                          accessibilityLabel={formatTime(slotMinutes, timeFormat) + '에 할 일 추가'}
                          onPress={() => onAddAt(slotMinutes)}
                          style={({ pressed }) => [
                            styles.slotCell,
                            index > 0 && {
                              borderLeftWidth: StyleSheet.hairlineWidth,
                              borderLeftColor: colors.border,
                              opacity: isHalfHour ? 0.85 : 0.45,
                            },
                            pressed && { backgroundColor: colors.surfaceMuted, opacity: 1 },
                            slotSelected && { backgroundColor: colors.accentSoft, opacity: 1 },
                          ]} />
                      );
                    })}
                  </View>

                  {/* Focus sessions placed strictly on their exact minute span with non-overlapping tracks */}
                  {trackedFocus.map(({ item: slice, track, trackCount }) => {
                    const { block, leftPct, widthPct, isFirst, isLast, showLabel } = slice;
                    const stacked = hasTasks || trackCount > 1;
                    const barHeight = stacked ? FOCUS_STRIP_HEIGHT : 26;
                    const focusBottom = stacked
                      ? (hasTasks ? 4 : 6) + track * (FOCUS_STRIP_HEIGHT + 4)
                      : Math.max(8, (rowHeight - barHeight) / 2);
                    return (
                      <Pressable
                        key={`${block.id}:${hour}`}
                        accessibilityRole="button"
                        accessibilityLabel={`집중 기록 ${block.label} ${formatTime(block.start, timeFormat)}, ${block.spent}분`}
                        onPress={() => {
                          haptic.tap();
                          setPickedFocus(block);
                        }}
                        style={({ pressed }) => [
                          styles.focusBar,
                          {
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            bottom: focusBottom,
                            height: barHeight,
                            backgroundColor: colors.accentRamp[0],
                            borderLeftWidth: isFirst ? 2 : 0,
                            borderLeftColor: colors.accent,
                            borderTopLeftRadius: isFirst ? 5 : 1,
                            borderBottomLeftRadius: isFirst ? 5 : 1,
                            borderTopRightRadius: isLast ? 5 : 1,
                            borderBottomRightRadius: isLast ? 5 : 1,
                            opacity: pressed ? 0.72 : 1,
                          },
                        ]}>
                        {showLabel ? (
                          <View style={styles.focusRow}>
                            {widthPct >= 20 ? <Icon name="clock" size={10} color={colors.accentText} /> : null}
                            <Txt variant="caption" tone="accent" numberOfLines={1} style={{ flex: 1 }}>
                              {block.label}
                            </Txt>
                            {widthPct >= 45 && block.spent >= 1 ? (
                              <Txt variant="caption" tone="accent" tabular>{block.spent}분</Txt>
                            ) : null}
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })}

                  {/* Scheduled tasks & repeat previews placed strictly on their exact minute span */}
                  {trackedTasks.map(({ item: slice, track }) => (
                    <HorizontalTaskBar
                      key={`${slice.entry.preview ? 'preview:' : slice.entry.completed ? 'done:' : ''}${slice.entry.task.id}:${hour}`}
                      slice={slice}
                      track={track}
                      trackHeight={taskBarHeight}
                      topOffset={taskTopOffset}
                      laneWidth={laneWidth}
                      visibleHours={visibleHours}
                      hourOffsets={hourOffsets}
                      heightsByHour={heightsByHour}
                      sortScroll={sortScroll}
                      activeDragRef={activeDragRef}
                      dayOrder={dayOrder}
                      nowMinutes={nowMinutes}
                      isPostMidnightLogicalToday={isPostMidnightLogicalToday}
                      startHour={startHour}
                      timeFormat={timeFormat}
                      onComplete={onComplete}
                      onUncomplete={handleUncomplete}
                      onTapTask={(task) => setPickedTaskId(task.id)}
                      onRescheduleTime={onRescheduleTime}
                      onResize={resizeTask}
                      onDragPreview={setDragPreview} />
                  ))}

                  {/* Vertical current-time indicator at exact minute position inside current hour */}
                  {isNowHour ? (
                    <View
                      pointerEvents="none"
                      style={[styles.nowLineWrap, { left: `${(now.minute / 60) * 100}%` }]}>
                      <View style={[styles.nowDot, { backgroundColor: colors.text }]} />
                      <View style={[styles.nowLine, { backgroundColor: colors.text }]} />
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </ScrollView>

        {dragPreview ? (
          <View
            pointerEvents="none"
            style={[
              styles.dragBanner,
              { backgroundColor: colors.text },
              elevation(colors, 2),
            ]}>
            <Text numberOfLines={1} style={[styles.dragBannerText, { color: colors.background }]}>
              {`${formatRangeLabel(dragPreview.start, dragPreview.duration, timeFormat)} · ${dragPreview.title}`}
            </Text>
          </View>
        ) : null}

        {showsNow && !isPostMidnightLogicalToday && nowOffscreen && !dragPreview ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="현재 시간으로 이동"
            onPress={() => {
              haptic.tap();
              scrollToMinutes(nowMinutes, true);
            }}
            style={({ pressed }) => [
              styles.jumpNowPill,
              { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.78 : 1 },
              elevation(colors, 1),
            ]}>
            <Icon name="clock" size={13} color={colors.accentText} />
            <Txt variant="smallStrong" tone="accent">지금</Txt>
          </Pressable>
        ) : null}
      </View>

      <Sheet visible={!!pickedFocus} onClose={() => setPickedFocus(null)} title={pickedFocus?.label ?? '집중 기록'}>
        {pickedFocus ? (
          <View style={{ gap: space.sm }}>
            <Txt tone="muted" tabular style={{ marginBottom: space.md }}>
              {formatTime(pickedFocus.start, timeFormat) + ' ~ ' + formatTime(pickedFocus.end, timeFormat) + ' · ' + (pickedFocus.spent < 1 ? '1분 미만' : pickedFocus.spent + '분')}
            </Txt>
            <Button
              label="이 기록 삭제" kind="danger" icon="trash-2"
              onPress={() => {
                setConfirmFocusDelete(pickedFocus);
                setPickedFocus(null);
              }} />
            <Button label="닫기" kind="secondary" onPress={() => setPickedFocus(null)} />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={!!pickedTask} onClose={() => setPickedTaskId(null)} title={pickedTask?.title}>
        {pickedTask ? (
          <PlainScroll style={{ flexShrink: 1 }} contentContainerStyle={{ gap: space.md }} showsVerticalScrollIndicator={false}>
            {pickedStart !== null ? (
              <Txt variant="small" tone="muted" tabular>
                {formatRangeLabel(pickedStart, pickedDuration, timeFormat)}
              </Txt>
            ) : null}

            <View style={{ gap: 6 }}>
              <Txt variant="caption" tone="muted">시작 시간 조절</Txt>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Chip label="-30분" onPress={() => shiftPickedStart(-30)} style={{ flex: 1, justifyContent: 'center' }} />
                <Chip label="-10분" onPress={() => shiftPickedStart(-10)} style={{ flex: 1, justifyContent: 'center' }} />
                <Chip label="+10분" onPress={() => shiftPickedStart(10)} style={{ flex: 1, justifyContent: 'center' }} />
                <Chip label="+30분" onPress={() => shiftPickedStart(30)} style={{ flex: 1, justifyContent: 'center' }} />
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Txt variant="caption" tone="muted">소요 시간</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {DURATION_PRESETS.map((mins) => (
                  <Chip
                    key={mins}
                    label={formatDurationMinutes(mins)}
                    selected={pickedDuration === mins}
                    onPress={() => setPickedDuration(mins)} />
                ))}
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Txt variant="caption" tone="muted">우선순위</Txt>
              <PriorityPicker
                value={pickedTask.priority}
                onChange={(priority) => {
                  haptic.tap();
                  flow.update(pickedTask.id, { priority });
                }} />
            </View>

            <View>
              {focusable.has(pickedTask.id) && (
                <Row icon="play" label="집중 시작" detail={formatDurationMinutes(pickedDuration)} onPress={startFocusForPicked} />
              )}
              <Row
                icon="check" label="완료"
                onPress={() => {
                  const target = pickedTask;
                  setPickedTaskId(null);
                  onComplete(target);
                }} />
              <Row
                icon="calendar" label="일정 변경"
                onPress={() => {
                  const target = pickedTask;
                  setPickedTaskId(null);
                  onSchedule(target);
                }} />
              <Row
                icon="slash" label="종일로 빼기"
                detail={pickedTask.recurrence_rule ? '반복 전체' : undefined}
                onPress={movePickedToAllDay} />
              <Row
                icon="maximize-2" label="자세히 보기"
                onPress={() => {
                  const id = pickedTask.id;
                  setPickedTaskId(null);
                  router.push({ pathname: '/task/[id]', params: { id } });
                }} />
              <Row
                icon="trash-2" label="삭제" tone="danger"
                onPress={() => {
                  const target = pickedTask;
                  setPickedTaskId(null);
                  flow.remove(target);
                }} />
            </View>
          </PlainScroll>
        ) : null}
      </Sheet>

      <ScheduleSheet
        task={placing?.task ?? null} startAt={placing?.minutes} onClose={() => setPlacing(null)}
        onPick={(task, date, minutes, options) => {
          flow.reschedule(task, date, minutes, options);
          if (typeof minutes === 'number' && date?.equals(logicalDay)) scrollToMinutes(minutes);
        }} />
      <ConfirmSheet
        visible={!!confirmAllDayRepeat && !pickedTask}
        title="반복 일정의 시간을 비울까요?"
        message={confirmAllDayRepeat ? `‘${confirmAllDayRepeat.title}’의 앞으로 반복되는 일정도 모두 종일 할 일로 바뀝니다.` : undefined}
        confirmLabel="종일로 변경"
        confirmKind="primary"
        icon="calendar"
        onConfirm={() => {
          if (!confirmAllDayRepeat) return;
          executeMoveToAllDay(confirmAllDayRepeat, true);
        }}
        onClose={() => setConfirmAllDayRepeat(null)} />

      {/* A focus record is deleted on the server for good, so it asks first. */}
      <ConfirmSheet
        visible={!!confirmFocusDelete && !pickedFocus}
        title="집중 기록을 삭제할까요?"
        message="집중 합계에서도 빠지며 되돌릴 수 없습니다."
        onConfirm={() => {
          if (!confirmFocusDelete) return;
          deleteFocus.mutate(confirmFocusDelete.id);
          sayDone('집중 기록을 삭제했습니다.');
        }}
        onClose={() => setConfirmFocusDelete(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  summaryStrip: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, minHeight: 30, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  allDay: { flexDirection: 'row', paddingHorizontal: space.lg, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  allDayItem: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.sm, paddingLeft: space.sm, paddingRight: 4, minHeight: 34 },
  rulerRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingLeft: space.sm, paddingRight: space.lg, height: 26,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  gutterCol: { width: GUTTER, paddingRight: space.sm, alignItems: 'flex-end', justifyContent: 'center' },
  rulerTrack: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  rulerCell: { flex: 1, paddingLeft: 2 },
  earlyToggle: {
    height: EARLY_BANNER_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  hourRow: {
    flexDirection: 'row', paddingLeft: space.sm, paddingRight: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth, zIndex: 0,
  },
  hourRowDragging: { zIndex: 20 },
  hourGrid: { flex: 1, position: 'relative' },
  slotRow: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, flexDirection: 'row' },
  slotCell: { flex: 1, height: '100%' },
  barWrap: { position: 'absolute', paddingHorizontal: 1 },
  barInner: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 7, overflow: 'hidden',
  },
  barInnerCompact: { paddingHorizontal: 4, gap: 3 },
  struck: { textDecorationLine: 'line-through' },
  focusBar: {
    position: 'absolute', justifyContent: 'center', paddingHorizontal: 5, overflow: 'hidden', zIndex: 2,
  },
  focusRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  nowHourPill: {
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 9, alignItems: 'center', justifyContent: 'center',
  },
  nowHourText: { fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
  nowLineWrap: {
    position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1, alignItems: 'center', zIndex: 10,
  },
  nowDot: { width: 6, height: 6, borderRadius: 3, marginTop: -2 },
  nowLine: { flex: 1, width: 1.5 },
  dragBanner: {
    position: 'absolute', top: space.sm, alignSelf: 'center', maxWidth: '88%',
    borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 6,
  },
  dragBannerText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  jumpNowPill: {
    position: 'absolute', top: space.sm, right: space.lg,
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.pill,
    paddingHorizontal: space.md, minHeight: 34,
  },
  mark: priorityMarkStyle,
});
