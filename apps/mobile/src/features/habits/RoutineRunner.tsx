import { HabitSteps } from '@/features/habitSteps/HabitSteps';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFocusStatus } from '@/features/focus/runtime';
import { blockHabitRun, taskRun, trackHabitModal } from '@/features/taskRun/store';
import { ToastHost } from '@/components/ToastHost';
import { Button, Card, Chip, Divider, Icon, IconButton, ProgressBar, Txt } from '@/components/ui';
import { requireHabitDay, requireHabitHistory, useHabitActions, useHabitDetails, useHabits } from '@/data/habits';
import { PomodoroBreakPopup, showBreakPopup } from '@/features/focus/PomodoroBreakPopup';
import { useFocusPrefs } from '@/features/focus/prefs';
import { setRoutineRunnerLongBreak } from '@/features/focusGuard/longBreakStore';
import { guard } from '@/features/focusGuard/settings';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import type { PomodoroSubject } from '@/features/routineRun/durations';
import type { LongBreakRule } from '@/features/routineRun/plan';
import {
  buildStopSummaryToast, clearGroupProgress, getGroupProgressToday, getHabitProgressToday,
  groupPlannedByItem, groupPlannedTotalSlots, habitPlannedTotalSets, recordGroupSlotDone, recordHabitSetDone,
  rotationItemKey,
} from '@/features/routineRun/pomodoroProgress';
import type { PomodoroRotationGroup } from '@/features/routineRun/rotationsModel';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, formatDuration, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import { say } from '@/lib/say';
import type { Habit, HabitLog } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { checkInMessage, routineCompletion } from './checkIn';
import { habitLook } from './display';
import { dayMet, periodProgress } from './goal';
import { HabitAvatar } from './HabitAvatar';
import { habitPriority } from '@/features/habits/priority';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { type HabitMeta, type HabitTimeOfDay, useHabitMetaMap } from './habitMeta';
import {
  activePomodoroSubject, advanceTimerPhase, defaultTimerFor, keepsGoing, nextPomodoroSubject, phaseDurationSeconds,
  rotationTimerFor, type TimerMode, timerPhaseLabel,
} from './routineTimer';

export interface RoutineRunnerItem {
  parent?: string;
  habit: Habit;
  logs: HabitLog[];
  meta?: HabitMeta;
  date: string;
}

export interface RoutineRunnerProps {
  visible: boolean;
  /** Temporarily hide the modal and its shortcuts while keeping the live session mounted. */
  covered?: boolean;
  group?: HabitTimeOfDay | null;
  title?: string;
  items?: RoutineRunnerItem[];
  rotation?: PomodoroRotationGroup | null;
  initialRepeatAll?: boolean;
  onClose: () => void;
}

interface BetweenHabitRest {
  nextIndex: number;
  wrapped: boolean;
  nextName: string;
  fallbackMode: TimerMode | null;
  isLong?: boolean;
}

const wholeSeconds = (ms: number) => ms - (ms % 1000);

const TIMER_PRESETS: readonly { label: string; mode: TimerMode }[] = [
  { label: '1분', mode: { kind: 'countdown', totalSeconds: 60 } },
  { label: '3분', mode: { kind: 'countdown', totalSeconds: 180 } },
  { label: '5분', mode: { kind: 'countdown', totalSeconds: 300 } },
  { label: '10분', mode: { kind: 'countdown', totalSeconds: 600 } },
  { label: '20분', mode: { kind: 'countdown', totalSeconds: 1200 } },
  { label: '스톱워치', mode: { kind: 'stopwatch' } },
];

function isExcusedItem(item: RoutineRunnerItem): boolean {
  const log = item.logs.find(l => l.log_date === item.date);
  return log?.status === 'skipped' || log?.status === 'frozen';
}

function isSettledItem(item: RoutineRunnerItem): boolean {
  const log = item.logs.find(l => l.log_date === item.date);
  return dayMet(item.habit, log);
}

/**
 * Whether a step can be done now: it is not skipped or rested today, and the habit it follows is out of the way:
 * done, skipped or rested today, skipped in this run (`skipped`), or not part of the run. A skipped habit does not
 * hold up the ones after it, as in the app-linked run (routineRun/plan.ts).
 */
function canRun(item: RoutineRunnerItem, items: RoutineRunnerItem[], justCompleted?: string, skipped?: ReadonlySet<string>): boolean {
  const log = item.logs.find(l => l.log_date === item.date);
  if (log && log.status !== 'completed') return false;
  if (!item.parent || item.parent === justCompleted || skipped?.has(item.parent)) return true;
  const parent = items.find(i => i.habit.id === item.parent);
  if (!parent || isSettledItem(parent)) return true;
  const parentLog = parent.logs.find(l => l.log_date === parent.date);
  return parentLog?.status === 'skipped' || parentLog?.status === 'frozen';
}

function isRotationTimerMode(
  mode: TimerMode | null,
): mode is Extract<TimerMode, { kind: 'pomodoro' }> & { subjects: readonly PomodoroSubject[] } {
  return !!mode && mode.kind === 'pomodoro' && Array.isArray(mode.subjects) && mode.subjects.length >= 2;
}

/**
 * Distraction-free step-by-step runner for a time-of-day routine, repeat-all multi-habit loops, or interleaved
 * multi-subject Pomodoro rotations. Keeps strictly one filled accent button on screen.
 */
export function RoutineRunner({
  visible,
  covered = false,
  group = null,
  title,
  items = [],
  rotation = null,
  initialRepeatAll = false,
  onClose,
}: RoutineRunnerProps) {
  const run = taskRun.useValue();
  const { running } = useFocusStatus();
  const blocked = !!running?.task_id || (!!run && run.index < run.steps.length);
  useEffect(() => {
    if (visible && blocked && blockHabitRun()) onClose();
  }, [blocked, visible, onClose]);
  if (!visible || blocked || (!group && !rotation)) return null;
  return (
    <RoutineRunnerBody
      covered={covered}
      group={group ?? 'anytime'}
      title={title ?? rotation?.name ?? '번갈아 집중'}
      items={items}
      rotation={rotation}
      initialRepeatAll={initialRepeatAll}
      onClose={onClose}
    />
  );
}

function RoutineRunnerBody({
  covered,
  group,
  title,
  items,
  rotation,
  initialRepeatAll,
  onClose,
}: {
  covered: boolean;
  group: HabitTimeOfDay;
  title: string;
  items: RoutineRunnerItem[];
  rotation: PomodoroRotationGroup | null;
  initialRepeatAll: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { column } = useLayout();
  useEffect(trackHabitModal, []);
  const { dayStartHour, startOfWeek } = usePersonalPrefs();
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
  const { data: allHabits } = useHabits();
  const habitMeta = useHabitMetaMap();
  const actions = useHabitActions();

  const isStandaloneRotation = !!rotation;

  // Callers re-sort their items on every check-in (settled habits sink), so steps follow the order the
  // runner opened with; fresh logs still come from the latest `items`.
  const [openOrder] = useState(() => items.map((item) => item.habit.id));
  const orderedItems = useMemo(() => {
    const byId = new Map(items.map((item) => [item.habit.id, item]));
    const ordered = openOrder.flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
    const known = new Set(openOrder);
    return [...ordered, ...items.filter((item) => !known.has(item.habit.id))];
  }, [items, openOrder]);

  const [initialActive] = useState(() => items.filter((item) => !isExcusedItem(item)));
  const [initialStepIndex] = useState(() => {
    const firstOpen = initialActive.findIndex((item) => !isSettledItem(item) && canRun(item, items));
    return firstOpen >= 0 ? firstOpen : 0;
  });
  const [stepIndex, setStepIndex] = useState(initialStepIndex);
  const [currentHabitId, setCurrentHabitId] = useState<string | null>(() => initialActive[initialStepIndex]?.habit.id ?? null);
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set());
  const [repeatAll, setRepeatAll] = useState(initialRepeatAll);
  const [cycleCount, setCycleCount] = useState(1);
  const [betweenHabitRest, setBetweenHabitRest] = useState<BetweenHabitRest | null>(null);
  const [repeatFocusSeconds, setRepeatFocusSeconds] = useState(0);
  const todayKey = logicalToday(deviceTimeZone(), dayStartHour).toString();
  const [completedFocusSlots, setCompletedFocusSlots] = useState(() => {
    if (!rotation) return 0;
    const progress = getGroupProgressToday(todayKey, rotation);
    if (rotation.repeatMode === 'cycles' && progress.isComplete) {
      const linkedIds = rotation.items.flatMap((item) => (item.habitId ? [item.habitId] : []));
      clearGroupProgress(todayKey, rotation.id, linkedIds);
      return 0;
    }
    return progress.completedSlots;
  });

  const [finished, setFinished] = useState(() => {
    if (isStandaloneRotation) return !rotationTimerFor({ ...rotation, longBreak: longBreakRule });
    if (initialRepeatAll && initialActive.length >= 2) return false;
    return initialActive.length === 0 || !initialActive.some((item) => !isSettledItem(item) && canRun(item, items));
  });

  // Built-in step timer state (supports countdown, stopwatch, single Pomodoro, and multi-subject rotation Pomodoro).
  const [timerMode, setTimerMode] = useState<TimerMode | null>(() => {
    if (rotation) {
      return rotationTimerFor({ ...rotation, longBreak: longBreakRule, startSlot: completedFocusSlots });
    }
    const startItem = initialActive[initialStepIndex];
    if (!startItem) return null;
    const totalSets = habitPlannedTotalSets(startItem.meta?.pomodoro);
    const doneSets = totalSets
      ? (getHabitProgressToday(startItem.date, startItem.habit.id, totalSets)?.completedSets ?? 0)
      : 0;
    const isMulti = (startItem.meta?.pomodoro?.subjects?.length ?? 0) >= 2;
    return defaultTimerFor(startItem.meta, {
      longBreak: longBreakRule,
      ...(doneSets > 0 ? (isMulti ? { startSlot: doneSets } : { startRound: doneSets + 1 }) : {}),
    });
  });
  const [timerRunning, setTimerRunning] = useState(false);
  /** Messages stay above it: one over 이번만 건너뛰기 took the tap, and the running timer then checked the habit. */
  // Set when a step ends (`keepsGoing`); a step picked by hand starts from rest again.
  const going = useRef(false);
  // Whole seconds while the timer runs, so the runner renders once a second. The ref keeps the rest for 재개.
  const [elapsedMs, setElapsedMs] = useState(0);
  const exactElapsed = useRef(0);

  // Exclude habits already marked skipped or frozen today so progress and primary button labels stay accurate.
  const states = useMemo(() => orderedItems.flatMap((item) => {
    const todayLog = item.logs.find((log) => log.log_date === item.date);
    if (todayLog?.status === 'skipped' || todayLog?.status === 'frozen') return [];
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const progress = periodProgress(item.habit, item.logs, item.date, startOfWeek);
    const settled = dayMet(item.habit, todayLog);
    return [{ item, todayLog, todayCount, progress, settled }];
  }), [orderedItems, startOfWeek]);

  // Keep fresh logs loaded for any habit referenced by a rotation subject so check-ins check today's target accurately.
  const linkedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    if (rotation) {
      for (const item of rotation.items) {
        if (item.habitId) ids.add(item.habitId);
      }
    }
    if (isRotationTimerMode(timerMode)) {
      for (const item of timerMode.subjects) {
        if (item.habitId) ids.add(item.habitId);
      }
    }
    return ids;
  }, [rotation, timerMode]);

  const linkedHabits = useMemo(
    () => (allHabits ?? []).filter((habit) => !habit.archived_at && linkedHabitIds.has(habit.id)),
    [allHabits, linkedHabitIds],
  );
  const linkedDetails = useHabitDetails(linkedHabits);

  const isLinkedHabitMetToday = (habitId?: string): boolean => {
    if (!habitId) return false;
    const inStates = states.find((entry) => entry.item.habit.id === habitId);
    if (inStates) return inStates.settled;
    const habit = linkedHabits.find((item) => item.id === habitId);
    if (!habit) return false;
    const date = logicalToday(habit.timezone, dayStartHour).toString();
    const log = linkedDetails.get(habit.id)?.logs.find((item) => item.log_date === date);
    return dayMet(habit, log);
  };

  const checkInLinkedSubject = (subject: PomodoroSubject, completedForSubject?: number, totalForSubject?: number) => {
    const habitId = subject.habitId;
    if (!habitId) return;
    const inStates = states.find((entry) => entry.item.habit.id === habitId);
    const habit = inStates?.item.habit ?? linkedHabits.find((item) => item.id === habitId);
    if (!habit || habit.archived_at) return;
    const date = inStates?.item.date ?? logicalToday(habit.timezone, dayStartHour).toString();
    const logs = requireHabitHistory(habit.id, date);
    if (!logs) return;
    const todayLog = logs.find((item) => item.log_date === date);
    if (dayMet(habit, todayLog)) return;
    if (todayLog?.status === 'skipped' || todayLog?.status === 'frozen') return;
    // Defer single-count completion until all finite planned sets for this habit in the group are done.
    if (
      habit.cadence === 'daily'
      && habit.target_count === 1
      && totalForSubject !== undefined
      && totalForSubject > 1
      && completedForSubject !== undefined
      && completedForSubject < totalForSubject
    ) {
      return;
    }
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const nextCount = habit.cadence === 'weekly' ? 1 : Math.min(habit.target_count, todayCount + 1);
    actions.setLog({ habitId: habit.id, date, status: 'completed', count: nextCount }, false);
  };

  const resetTimer = () => {
    setBetweenHabitRest(null);
    setTimerMode(null);
    setTimerRunning(false);
    setElapsedMs(0);
  };

  const initTimerFor = (
    meta?: HabitMeta,
    autoStart = false,
    fallbackMode: TimerMode | null = null,
    habitRef?: { id: string; date: string },
  ) => {
    const totalSets = habitPlannedTotalSets(meta?.pomodoro);
    const doneSets = habitRef && totalSets
      ? (getHabitProgressToday(habitRef.date, habitRef.id, totalSets)?.completedSets ?? 0)
      : 0;
    const isMulti = (meta?.pomodoro?.subjects?.length ?? 0) >= 2;
    const nextMode = defaultTimerFor(meta, {
      longBreak: longBreakRule,
      ...(doneSets > 0 ? (isMulti ? { startSlot: doneSets } : { startRound: doneSets + 1 }) : {}),
    }) ?? fallbackMode;
    setBetweenHabitRest(null);
    setTimerMode(nextMode);
    setElapsedMs(0);
    setTimerRunning(autoStart && !!nextMode);
  };

  const phaseSeconds = phaseDurationSeconds(timerMode);
  const totalElapsedSeconds = Math.floor(elapsedMs / 1000);
  const countdownRemaining = phaseSeconds !== null ? Math.max(0, phaseSeconds - totalElapsedSeconds) : 0;
  const countdownDone = phaseSeconds !== null && countdownRemaining === 0 && elapsedMs > 0;
  const pomodoroLabel = timerPhaseLabel(timerMode);

  const isRotationTimer = isRotationTimerMode(timerMode);
  const rotationSubjects = isRotationTimer ? timerMode.subjects : null;
  const activeSubject = activePomodoroSubject(timerMode);
  const nextSubject = nextPomodoroSubject(timerMode);
  const activeSubjectIdx = isRotationTimer
    ? (((timerMode.subjectIndex ?? 0) % timerMode.subjects.length) + timerMode.subjects.length) % timerMode.subjects.length
    : 0;

  // Anchor to `currentHabitId` so background log updates or external skips never silently shift to a different habit.
  const resolvedIndex = currentHabitId ? states.findIndex((entry) => entry.item.habit.id === currentHabitId) : -1;
  const safeIndex = resolvedIndex >= 0
    ? resolvedIndex
    : Math.max(0, Math.min(stepIndex, Math.max(0, states.length - 1)));
  const current = states[safeIndex];
  const activeGroup = !finished && (isStandaloneRotation || current) ? group : '';

  useEffect(() => {
    guard?.setRoutine(activeGroup);
    return () => guard?.setRoutine('');
  }, [activeGroup]);

  const doneCount = states.filter((entry) => entry.settled).length;
  const remainingCount = states.filter((entry) => !entry.settled && !skippedIds.has(entry.item.habit.id)).length;
  const canToggleRepeatAll = !isStandaloneRotation && states.length >= 2;
  const nextRepeatHabit = canToggleRepeatAll && repeatAll
    ? states[(safeIndex + 1) % states.length]?.item.habit
    : undefined;

  const completion = current && routineCompletion(current.item.habit, current.todayCount, !nextRepeatHabit && remainingCount <= 1);

  const clearSkippedId = (habitId: string) => {
    setSkippedIds((prev) => {
      if (!prev.has(habitId)) return prev;
      const next = new Set(prev);
      next.delete(habitId);
      return next;
    });
  };

  const selectStepAt = (index: number, options?: { autoStart?: boolean; fallbackMode?: TimerMode | null }) => {
    const entry = states[index];
    if (!entry) return;
    setStepIndex(index);
    setCurrentHabitId(entry.item.habit.id);
    initTimerFor(entry.item.meta, options?.autoStart ?? false, options?.fallbackMode ?? null, {
      id: entry.item.habit.id,
      date: entry.item.date,
    });
  };

  const advanceRepeatAll = (fromIndex: number, autoStart: boolean, fallbackMode: TimerMode | null = null) => {
    if (states.length === 0) return;
    const nextIndex = (fromIndex + 1) % states.length;
    if (nextIndex === 0) setCycleCount((prev) => prev + 1);
    selectStepAt(nextIndex, { autoStart, fallbackMode });
  };

  const finishBetweenHabitRest = () => {
    if (!betweenHabitRest) return;
    const pending = betweenHabitRest;
    setBetweenHabitRest(null);
    if (pending.wrapped) setCycleCount((prev) => prev + 1);
    selectStepAt(pending.nextIndex, { autoStart: true, fallbackMode: pending.fallbackMode });
    say(`${pending.isLong ? '긴 휴식' : '휴식'} 끝 · ‘${pending.nextName}’ 시작해요.`);
  };

  /** To the next step after this one was done or skipped, with its own timer (if it has one) carried on. */
  const moveOnTo = (index: number) => {
    going.current = keepsGoing({ hasTimer: !!timerMode, running: timerRunning, going: going.current });
    selectStepAt(index, { autoStart: going.current });
  };

  const findNextStep = (fromIndex: number, justCompletedId?: string, nextSkipped?: Set<string>): number => {
    const skipSet = nextSkipped ?? skippedIds;
    const isPending = (index: number) => {
      const entry = states[index];
      if (!entry) return false;
      const id = entry.item.habit.id;
      if (id === justCompletedId) return false;
      if (entry.settled || !canRun(entry.item, orderedItems, justCompletedId, skipSet)) return false;
      if (skipSet.has(id)) return false;
      return true;
    };
    for (let i = fromIndex + 1; i < states.length; i += 1) {
      if (isPending(i)) return i;
    }
    for (let i = 0; i < fromIndex; i += 1) {
      if (isPending(i)) return i;
    }
    return -1;
  };

  const jumpTo = (index: number) => {
    if (index < 0 || index >= states.length) return;
    if (!repeatAll && !canRun(states[index].item, orderedItems, undefined, skippedIds)) return;
    haptic.tap();
    setFinished(false);
    going.current = false;
    selectStepAt(index);
  };

  const jumpToSubject = (index: number) => {
    if (!isRotationTimerMode(timerMode)) return;
    if (index < 0 || index >= timerMode.subjects.length) return;
    haptic.tap();
    setFinished(false);
    const wasRest = timerMode.phase === 'rest';
    setTimerMode({
      ...timerMode,
      phase: 'focus',
      subjectIndex: index,
      ...(timerMode.isLongRest !== undefined ? { isLongRest: false } : {}),
    });
    setElapsedMs(0);
    if (wasRest) setTimerRunning(true);
  };

  const jumpNextSubject = () => {
    if (!isRotationTimerMode(timerMode)) return;
    const upcoming = nextPomodoroSubject(timerMode);
    if (!upcoming) {
      haptic.success();
      if (isStandaloneRotation) {
        setTimerRunning(false);
        setFinished(true);
      } else {
        completeCurrent();
      }
      return;
    }
    const len = timerMode.subjects.length;
    const isLast = activeSubjectIdx === len - 1;
    const nextIdx = isLast ? 0 : activeSubjectIdx + 1;
    const nextCycle = isLast ? (timerMode.cycle ?? 1) + 1 : (timerMode.cycle ?? 1);
    haptic.tap();
    setTimerMode({
      ...timerMode,
      phase: 'focus',
      round: timerMode.round + 1,
      subjectIndex: nextIdx,
      cycle: nextCycle,
      ...(timerMode.isLongRest !== undefined ? { isLongRest: false } : {}),
    });
    setElapsedMs(0);
    say(`‘${upcoming.name}’ 과목으로 넘어갔어요.`);
  };

  const checkInCurrentIfNeeded = () => {
    if (!current) return;
    const { habit, date } = current.item;
    const latest = requireHabitDay(habit, date);
    if (!latest) return false;
    const { todayLog, progress } = latest;
    const settled = dayMet(habit, todayLog);
    clearSkippedId(habit.id);
    if (!settled) {
      const prevStatus = todayLog?.status ?? null;
      const prevCount = todayLog?.count ?? 0;
      const targetCount = completion.count;
      haptic.success();
      actions.setLog({ habitId: habit.id, date, status: 'completed', count: targetCount }, false);
      showToast(checkInMessage(habit, progress, targetCount), {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
        },
      });
    } else {
      haptic.tap();
    }
  };

  const completeCurrent = () => {
    if (betweenHabitRest) {
      haptic.tap();
      finishBetweenHabitRest();
      return;
    }
    if (!current) return;
    const wasRunning = timerRunning;
    const prevMode = timerMode;
    if (checkInCurrentIfNeeded() === false) return;
    if (repeatAll && states.length >= 2) {
      const nextEntry = states[(safeIndex + 1) % states.length];
      const nextDefault = defaultTimerFor(nextEntry?.item.meta, { longBreak: longBreakRule });
      const shouldAutoStart = wasRunning || nextDefault?.kind === 'pomodoro';
      const fallback = wasRunning && prevMode?.kind === 'countdown' ? prevMode : null;
      advanceRepeatAll(safeIndex, shouldAutoStart, fallback);
      return;
    }
    const { habit } = current.item;
    const nextSkipped = skippedIds.has(habit.id) ? new Set([...skippedIds].filter((id) => id !== habit.id)) : skippedIds;
    const next = findNextStep(safeIndex, habit.id, nextSkipped);
    if (next >= 0) {
      moveOnTo(next);
    } else {
      resetTimer();
      setFinished(true);
    }
  };

  const onPhaseElapsed = useEffectEvent((activeMode: TimerMode) => {
    if (betweenHabitRest) {
      haptic.success();
      showBreakPopup({
        event: 'end',
        long: betweenHabitRest.isLong,
        detail: betweenHabitRest.nextName ? `‘${betweenHabitRest.nextName}’ 시작` : undefined,
      });
      finishBetweenHabitRest();
      return;
    }

    const result = advanceTimerPhase(activeMode);
    if (result.completedSubject) {
      setCompletedFocusSlots((count) => count + 1);
      let completedForSubject: number | undefined;
      let totalForSubject: number | undefined;
      if (rotation) {
        const itemKey = rotationItemKey(result.completedSubject);
        const totalSlots = groupPlannedTotalSlots(rotation);
        const totalByItem = groupPlannedByItem(rotation);
        const updated = recordGroupSlotDone({
          date: todayKey,
          groupId: rotation.id,
          itemKey,
          totalSlots,
          totalByItem,
        });
        completedForSubject = updated.groups[rotation.id]?.completedByItem[itemKey];
        totalForSubject = totalByItem?.[itemKey];
        if (result.completedSubject.habitId && totalForSubject && totalForSubject > 1) {
          recordHabitSetDone({
            date: todayKey,
            habitId: result.completedSubject.habitId,
            totalSets: totalForSubject,
          });
        }
      } else if (current) {
        const totalSets = habitPlannedTotalSets(current.item.meta?.pomodoro);
        if (totalSets && totalSets > 1) {
          recordHabitSetDone({ date: current.item.date, habitId: current.item.habit.id, totalSets });
        }
      }
      checkInLinkedSubject(result.completedSubject, completedForSubject, totalForSubject);
    } else if (activeMode.kind === 'pomodoro' && activeMode.phase === 'focus' && current) {
      const totalSets = habitPlannedTotalSets(current.item.meta?.pomodoro);
      if (totalSets && totalSets > 1) {
        recordHabitSetDone({ date: current.item.date, habitId: current.item.habit.id, totalSets });
      }
    }

    if (result.action === 'next_phase') {
      haptic.success();
      if (result.nextMode.kind === 'pomodoro' && result.nextMode.phase === 'rest') {
        const restSeconds = phaseDurationSeconds(result.nextMode) ?? result.nextMode.restSeconds;
        const upcoming = nextPomodoroSubject(result.nextMode);
        showBreakPopup({
          event: 'start',
          long: !!result.nextMode.isLongRest,
          minutes: Math.max(1, Math.round(restSeconds / 60)),
          detail: upcoming ? `다음: ${upcoming.name}` : undefined,
        });
      } else if (activeMode.kind === 'pomodoro' && activeMode.phase === 'rest') {
        const nextSubject = result.nextMode.kind === 'pomodoro' ? activePomodoroSubject(result.nextMode) : null;
        showBreakPopup({
          event: 'end',
          long: !!activeMode.isLongRest,
          detail: nextSubject ? `‘${nextSubject.name}’ 시작` : '다음 집중을 시작해요.',
        });
      }
      setTimerMode(result.nextMode);
      setElapsedMs(0);
      setTimerRunning(true);
      say(result.toast);
      return;
    }

    haptic.success();
    if (isStandaloneRotation) {
      setTimerRunning(false);
      const total = phaseDurationSeconds(activeMode);
      if (total !== null) setElapsedMs(total * 1000);
      setFinished(true);
      say('번갈아 집중을 모두 마쳤어요.');
      return;
    }

    if (repeatAll && states.length >= 2) {
      if (checkInCurrentIfNeeded() === false) return;
      const nextIndex = (safeIndex + 1) % states.length;
      const wrapped = nextIndex === 0;
      const nextName = states[nextIndex]?.item.habit.name ?? '';
      const fallbackMode = activeMode.kind === 'countdown' ? activeMode : null;
      const completedSeconds = activeMode.kind === 'pomodoro' && activeMode.phase === 'focus'
        ? (activeMode.accumulatedFocusSeconds ?? 0) + (phaseDurationSeconds(activeMode) ?? activeMode.focusSeconds)
        : activeMode.kind === 'countdown' && activeMode.totalSeconds >= 600
          ? activeMode.totalSeconds
          : 0;
      const thresholdSec = focusPrefs.focusMinutes * focusPrefs.roundsBeforeLongBreak * 60;
      const longRestSec = focusPrefs.longBreakMinutes * 60;
      const nextAccumulated = repeatFocusSeconds + completedSeconds;
      if (completedSeconds >= 600 && thresholdSec > 0 && longRestSec > 0 && nextAccumulated >= thresholdSec) {
        setRepeatFocusSeconds(0);
        setBetweenHabitRest({ nextIndex, wrapped, nextName, fallbackMode, isLong: true });
        setTimerMode({ kind: 'countdown', totalSeconds: longRestSec });
        setElapsedMs(0);
        setTimerRunning(true);
        showBreakPopup({
          event: 'start',
          long: true,
          minutes: focusPrefs.longBreakMinutes,
          detail: nextName ? `다음: ${nextName}` : undefined,
        });
        return;
      }
      if (completedSeconds >= 600) {
        setRepeatFocusSeconds(nextAccumulated);
      }
      if (activeMode.kind === 'pomodoro' && activeMode.phase === 'focus' && activeMode.restSeconds > 0) {
        setBetweenHabitRest({ nextIndex, wrapped, nextName, fallbackMode, isLong: false });
        setTimerMode({ kind: 'countdown', totalSeconds: activeMode.restSeconds });
        setElapsedMs(0);
        setTimerRunning(true);
        showBreakPopup({
          event: 'start',
          long: false,
          minutes: Math.max(1, Math.round(activeMode.restSeconds / 60)),
          detail: nextName ? `다음: ${nextName}` : undefined,
        });
        return;
      }
      advanceRepeatAll(safeIndex, true, fallbackMode);
      return;
    }

    setTimerRunning(false);
    const total = phaseDurationSeconds(activeMode);
    if (total !== null) setElapsedMs(total * 1000);
    if (current && !current.settled) completeCurrent();
  });

  const readElapsed = useEffectEvent(() => (
    wholeSeconds(exactElapsed.current) === elapsedMs ? exactElapsed.current : elapsedMs));
  useEffect(() => {
    if (!timerRunning || !timerMode) return;
    const start = Date.now() - readElapsed();
    const limitSeconds = phaseDurationSeconds(timerMode);
    const tick = () => {
      const elapsed = Math.max(0, Date.now() - start);
      if (limitSeconds !== null && elapsed >= limitSeconds * 1000) {
        clearInterval(timer);
        onPhaseElapsed(timerMode);
      } else {
        exactElapsed.current = elapsed;
        setElapsedMs(wholeSeconds(elapsed));
      }
    };
    const timer = setInterval(tick, 250);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      appSub.remove();
    };
  }, [timerRunning, timerMode]);

  const incrementCurrent = () => {
    if (!current) return;
    const { habit, date } = current.item;
    if (habit.cadence !== 'daily' || habit.target_count <= 1) return;
    const latest = requireHabitDay(habit, date);
    if (!latest || latest.todayCount >= habit.target_count) return;
    const { todayLog, todayCount } = latest;
    const prevStatus = todayLog?.status ?? null;
    const prevCount = todayLog?.count ?? 0;
    const nextCount = todayCount + 1;
    const reaches = nextCount >= habit.target_count;
    if (reaches) {
      haptic.success();
      clearSkippedId(habit.id);
    } else {
      haptic.light();
    }
    actions.setLog({ habitId: habit.id, date, status: 'completed', count: nextCount }, false);
    showToast(
      reaches ? `‘${habit.name}’ 오늘 목표를 달성했어요.` : `‘${habit.name}’ ${nextCount}/${habit.target_count}회 기록했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
        },
      },
    );
    if (reaches) {
      if (repeatAll && states.length >= 2) {
        advanceRepeatAll(safeIndex, timerRunning);
        return;
      }
      const nextSkipped = skippedIds.has(habit.id) ? new Set([...skippedIds].filter((id) => id !== habit.id)) : skippedIds;
      const next = findNextStep(safeIndex, habit.id, nextSkipped);
      if (next >= 0) {
        moveOnTo(next);
      } else {
        resetTimer();
        setFinished(true);
      }
    }
  };

  const skipCurrent = () => {
    if (betweenHabitRest) {
      haptic.tap();
      finishBetweenHabitRest();
      return;
    }
    if (!current) return;
    haptic.tap();
    if (repeatAll && states.length >= 2) {
      advanceRepeatAll(safeIndex, false);
      return;
    }
    const nextSkipped = new Set(skippedIds);
    nextSkipped.add(current.item.habit.id);
    setSkippedIds(nextSkipped);
    const next = findNextStep(safeIndex, undefined, nextSkipped);
    if (next >= 0) {
      moveOnTo(next);
    } else {
      resetTimer();
      setFinished(true);
    }
  };

  const selectTimerPreset = (mode: TimerMode) => {
    haptic.tap();
    setBetweenHabitRest(null);
    const same = timerMode
      && timerMode.kind === mode.kind
      && (mode.kind === 'stopwatch'
        || (mode.kind === 'countdown' && timerMode.kind === 'countdown' && timerMode.totalSeconds === mode.totalSeconds));
    if (same) {
      resetTimer();
      return;
    }
    setTimerMode(mode);
    setElapsedMs(0);
    setTimerRunning(true);
  };

  const selectHabitPomodoro = () => {
    if (!current) return;
    const preset = defaultTimerFor(current.item.meta, { longBreak: longBreakRule });
    if (!preset || preset.kind !== 'pomodoro') return;
    haptic.tap();
    setBetweenHabitRest(null);
    if (timerMode?.kind === 'pomodoro') {
      resetTimer();
      return;
    }
    setTimerMode(preset);
    setElapsedMs(0);
    setTimerRunning(true);
  };

  const skipPomodoroRest = () => {
    if (betweenHabitRest) {
      haptic.tap();
      finishBetweenHabitRest();
      return;
    }
    if (!timerMode || timerMode.kind !== 'pomodoro' || timerMode.phase !== 'rest') return;
    haptic.tap();
    const result = advanceTimerPhase(timerMode);
    if (result.action === 'next_phase') {
      setTimerMode(result.nextMode);
      setElapsedMs(0);
      setTimerRunning(true);
      say(result.toast);
    } else if (isStandaloneRotation) {
      setTimerRunning(false);
      setFinished(true);
    }
  };

  const toggleTimerRunning = () => {
    if (!timerMode) return;
    haptic.tap();
    if (timerRunning) {
      setTimerRunning(false);
    } else {
      if (phaseSeconds !== null && countdownRemaining === 0) {
        setElapsedMs(0);
      }
      setTimerRunning(true);
    }
  };

  const restartTimer = () => {
    if (!timerMode) return;
    haptic.tap();
    setElapsedMs(0);
    setTimerRunning(false);
  };

  const restartStandaloneRotation = () => {
    if (!rotation) return;
    const fresh = rotationTimerFor({ ...rotation, longBreak: longBreakRule });
    if (!fresh) return;
    haptic.tap();
    const linkedIds = rotation.items.flatMap((item) => (item.habitId ? [item.habitId] : []));
    clearGroupProgress(todayKey, rotation.id, linkedIds);
    setCompletedFocusSlots(0);
    setTimerMode(fresh);
    setElapsedMs(0);
    setTimerRunning(true);
    setFinished(false);
  };

  const handleClose = () => {
    if (!finished) {
      if (rotation) {
        const progress = getGroupProgressToday(todayKey, rotation);
        if (progress.completedSlots > 0) {
          const summary = buildStopSummaryToast(progress.completedSlots, progress.remainingSlots);
          if (summary) showToast(summary, { why: 'unseen' });
        }
      } else if (current) {
        const totalSets = habitPlannedTotalSets(current.item.meta?.pomodoro);
        const progress = totalSets ? getHabitProgressToday(current.item.date, current.item.habit.id, totalSets) : null;
        if (progress?.isPartial) {
          const summary = buildStopSummaryToast(progress.completedSets, progress.remainingSets);
          if (summary) showToast(summary, { why: 'unseen' });
        }
      }
    }
    onClose();
  };

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) handleClose();
        return true;
      }
      if (finished) {
        if (matchesCombo(event, 'enter') || matchesCombo(event, 'space')) {
          if (!event.repeat) onClose();
          return true;
        }
        return false;
      }
      if (isStandaloneRotation) {
        if (matchesCombo(event, 'enter') || matchesCombo(event, 'space')) {
          if (!event.repeat) {
            if (timerMode?.kind === 'pomodoro' && timerMode.phase === 'rest') skipPomodoroRest();
            else toggleTimerRunning();
          }
          return true;
        }
        if (matchesCombo(event, 's') || matchesCombo(event, 'arrowright')) {
          if (!event.repeat) jumpNextSubject();
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'enter') || matchesCombo(event, 'space')) {
        if (!event.repeat) completeCurrent();
        return true;
      }
      if (matchesCombo(event, 's')) {
        if (!event.repeat) skipCurrent();
        return true;
      }
      if (matchesCombo(event, 'arrowright')) {
        if (!event.repeat && safeIndex < states.length - 1) jumpTo(safeIndex + 1);
        return true;
      }
      if (matchesCombo(event, 'arrowleft')) {
        if (!event.repeat && safeIndex > 0) jumpTo(safeIndex - 1);
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: !covered },
  );

  const look = current ? habitLook(current.item.habit.name, current.item.meta) : null;
  const subjectPriority = (id?: string) => habitPriority(id ? habitMeta[id] : undefined);
  const activeSubjectLook = activeSubject?.habitId
    ? habitLook(activeSubject.name, habitMeta[activeSubject.habitId])
    : null;
  const hasPomodoroConfig = !!current && defaultTimerFor(current.item.meta)?.kind === 'pomodoro';
  const isMultiDaily = !!current && current.item.habit.cadence === 'daily' && current.item.habit.target_count > 1;
  const isPomodoroRest = timerMode?.kind === 'pomodoro' && timerMode.phase === 'rest';
  const isPomodoroLongRest = isPomodoroRest && timerMode.isLongRest === true;
  const runnerOnLongBreak = !finished && (isPomodoroLongRest || betweenHabitRest?.isLong === true);
  useEffect(() => {
    setRoutineRunnerLongBreak(runnerOnLongBreak);
    return () => setRoutineRunnerLongBreak(false);
  }, [runnerOnLongBreak]);
  const restTitle = isPomodoroLongRest ? '긴 휴식' : '휴식';

  const progressRatio = useMemo(() => {
    if (isStandaloneRotation && isRotationTimerMode(timerMode)) {
      if (finished) return 1;
      if (timerMode.cycles) {
        const len = timerMode.subjects.length;
        const completed = ((timerMode.cycle ?? 1) - 1) * len + activeSubjectIdx + (timerMode.phase === 'rest' ? 1 : 0);
        return completed / (timerMode.cycles * len);
      }
      return phaseSeconds && phaseSeconds > 0 ? 1 - countdownRemaining / phaseSeconds : 0;
    }
    return states.length > 0 ? doneCount / states.length : 0;
  }, [isStandaloneRotation, timerMode, finished, activeSubjectIdx, phaseSeconds, countdownRemaining, states.length, doneCount]);

  const stepCounterText = isStandaloneRotation
    ? (finished ? '완료' : pomodoroLabel)
    : states.length > 0
      ? (finished ? `완료 ${doneCount}/${states.length}` : `${safeIndex + 1} / ${states.length}`)
      : '';

  const primaryLabel = betweenHabitRest
    ? `‘${betweenHabitRest.nextName}’ 바로 시작`
    : current?.settled
      ? (nextRepeatHabit || remainingCount > 0 ? '완료됨 · 다음 습관' : '완료 화면 보기')
      : completion?.label ?? '완료';

  const skipRestButtonLabel = betweenHabitRest
    ? `‘${betweenHabitRest.nextName}’ 바로 시작`
    : nextSubject
      ? `‘${nextSubject.name}’ 바로 시작`
      : isPomodoroLongRest
        ? '긴 휴식 건너뛰기'
        : '휴식 건너뛰기';

  const showFinishedView = finished || (!isStandaloneRotation && !current);

  return (
    <Modal visible={!covered} animationType="slide" onRequestClose={handleClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={[styles.column, column.maxWidth ? { maxWidth: column.maxWidth } : null]}>
            {/* Top bar: title, step counter, optional repeat-all toggle, close */}
            <View style={styles.topBar}>
              <View style={styles.topBarTitle}>
                <Txt variant="eyebrow" tone="muted" accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {title}
                </Txt>
                {stepCounterText ? (
                  <Txt variant="smallStrong" tone="muted" tabular style={styles.stepCounter}>
                    {stepCounterText}
                  </Txt>
                ) : null}
              </View>
              {canToggleRepeatAll && !showFinishedView ? (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="전체 반복"
                  accessibilityState={{ checked: repeatAll }}
                  hitSlop={6}
                  onPress={() => {
                    haptic.tap();
                    setRepeatAll((prev) => !prev);
                  }}
                  style={({ pressed }) => [
                    styles.repeatToggle,
                    {
                      backgroundColor: repeatAll ? colors.accentSoft : pressed ? colors.surfaceMuted : 'transparent',
                      borderColor: repeatAll ? colors.accent : colors.border,
                    },
                  ]}>
                  <Icon name="repeat" size={13} color={repeatAll ? colors.accentText : colors.textFaint} />
                  <Txt variant="metaStrong" tone={repeatAll ? 'accent' : 'muted'}>전체 반복</Txt>
                </Pressable>
              ) : null}
              <IconButton name="x" label="루틴 닫기" onPress={handleClose} color={colors.textMuted} />
            </View>

            <View style={{ paddingHorizontal: space.lg }}>
              <ProgressBar value={progressRatio} height={4} />
            </View>

            {showFinishedView ? (
              <ScrollView contentContainerStyle={styles.doneScroll} showsVerticalScrollIndicator={false}>
                <Txt variant="heading" style={{ textAlign: 'center' }} accessibilityRole="header">
                  {isStandaloneRotation ? '번갈아 집중 완료' : '루틴 완료'}
                </Txt>
                {isStandaloneRotation && completedFocusSlots > 0 ? (
                  <Txt variant="small" tone="muted" tabular>
                    {`총 ${completedFocusSlots}회 집중을 마쳤어요.`}
                  </Txt>
                ) : null}

                {isStandaloneRotation && rotation ? (
                  <View style={{ alignSelf: 'stretch', marginTop: space.lg }}>
                    {rotation.items.map((subject, idx) => {
                      const met = isLinkedHabitMetToday(subject.habitId);
                      const subLook = subject.habitId ? habitLook(subject.name, habitMeta[subject.habitId]) : null;
                      return (
                        <View key={`${subject.habitId ?? subject.name}-${idx}`}>
                          {idx > 0 ? <Divider /> : null}
                          <View style={styles.summaryRow}>
                            <HabitAvatar name={subject.name} emoji={subLook?.emoji} size={28} />
                            <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}
                              accessibilityLabel={taskA11yLabel(subject.name, subjectPriority(subject.habitId))}>
                              <PriorityMark priority={subjectPriority(subject.habitId)} />{subject.name}
                            </Txt>
                            {met ? (
                              <View accessible accessibilityLabel="완료">
                                <Icon name="check" size={16} color={colors.accentText} />
                              </View>
                            ) : (
                              <Txt variant="small" tone="faint" tabular>{`${subject.minutes ?? rotation.focus}분`}</Txt>
                            )}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View style={{ alignSelf: 'stretch', marginTop: space.lg }}>
                    {states.map((entry, idx) => {
                      const entryLook = habitLook(entry.item.habit.name, entry.item.meta);
                      const wasSkipped = skippedIds.has(entry.item.habit.id);
                      return (
                        <View key={entry.item.habit.id}>
                          {idx > 0 ? <Divider /> : null}
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={taskA11yLabel(`${entry.item.habit.name} 단계로 이동`, habitPriority(entry.item.meta))}
                            onPress={() => jumpTo(idx)}
                            style={styles.summaryRow}>
                            <HabitAvatar name={entry.item.habit.name} emoji={entryLook.emoji} size={28} />
                            <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}><PriorityMark priority={habitPriority(entry.item.meta)} />{entry.item.habit.name}</Txt>
                            {entry.settled ? (
                              <View accessible accessibilityLabel="완료">
                                <Icon name="check" size={16} color={colors.accentText} />
                              </View>
                            ) : (
                              <Txt variant="small" tone="faint">{wasSkipped ? '건너뜀' : '미완료'}</Txt>
                            )}
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                )}
              </ScrollView>
            ) : (
              <ScrollView contentContainerStyle={styles.stepScroll} showsVerticalScrollIndicator={false}>
                {/* Step indicators: playlist pills for interleaved Pomodoro OR step dots for standard runs */}
                {isRotationTimer && rotationSubjects ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    // Only as tall as it is: it took up the room a message left, and moved the timer.
                    style={styles.track}
                    contentContainerStyle={styles.trackScroll}
                    accessibilityRole="tablist"
                    accessibilityLabel="번갈아 집중 과목 순서">
                    {rotationSubjects.map((subject, idx) => {
                      const active = idx === activeSubjectIdx && !isPomodoroRest;
                      const met = isLinkedHabitMetToday(subject.habitId);
                      return (
                        <Pressable
                          key={`${subject.habitId ?? subject.name}-${idx}`}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: active }}
                          accessibilityLabel={taskA11yLabel(`${idx + 1}번 ${subject.name}${met ? ', 오늘 완료됨' : ''}`, subjectPriority(subject.habitId))}
                          onPress={() => jumpToSubject(idx)}
                          style={({ pressed }) => [
                            styles.trackPill,
                            {
                              backgroundColor: active
                                ? colors.accentSoft
                                : pressed
                                  ? colors.surfaceMuted
                                  : colors.surface,
                              borderColor: active ? colors.accent : colors.border,
                            },
                          ]}>
                          <Txt variant="metaStrong" tone={active ? 'accent' : 'faint'} tabular>{`${idx + 1}.`}</Txt>
                          <Txt variant="smallStrong" tone={active ? 'accent' : 'muted'} numberOfLines={1} style={styles.trackPillLabel}>
                            <PriorityMark priority={subjectPriority(subject.habitId)} />{subject.name}
                          </Txt>
                          {met ? <Icon name="check" size={12} color={colors.accentText} /> : null}
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <View style={styles.dots} accessibilityRole="tablist" accessibilityLabel="루틴 단계">
                    {states.map((entry, idx) => {
                      const active = idx === safeIndex;
                      const skipped = skippedIds.has(entry.item.habit.id) && !entry.settled;
                      return (
                        <Pressable
                          key={entry.item.habit.id}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: active }}
                          accessibilityLabel={taskA11yLabel(`${idx + 1}단계 ${entry.item.habit.name}${entry.settled ? ', 완료됨' : ''}`, habitPriority(entry.item.meta))}
                          hitSlop={8}
                          onPress={() => jumpTo(idx)}
                          style={[
                            styles.dot,
                            {
                              width: active ? 22 : 8,
                              backgroundColor: entry.settled
                                ? colors.accent
                                : active
                                  ? colors.text
                                  : skipped
                                    ? 'transparent'
                                    : colors.border,
                              borderWidth: skipped ? 1.5 : 0,
                              borderColor: skipped ? colors.control : 'transparent',
                            },
                          ]}
                        />
                      );
                    })}
                  </View>
                )}

                {/* Focal area */}
                {betweenHabitRest ? (
                  <View style={styles.focusArea}>
                    <View style={[styles.restBadge, { backgroundColor: colors.surfaceMuted }]}>
                      <Icon name="coffee" size={32} color={colors.accentText} />
                    </View>
                    <Txt variant="title" style={{ textAlign: 'center', marginTop: space.md }}>
                      {betweenHabitRest.isLong ? '긴 휴식' : '휴식'}
                    </Txt>
                    <View style={[styles.progressPill, { backgroundColor: colors.accentSoft }]}>
                      <Icon name="repeat" size={13} color={colors.accentText} />
                      <Txt variant="smallStrong" tone="accent" tabular>
                        {`${betweenHabitRest.wrapped ? cycleCount + 1 : cycleCount}바퀴 준비`}
                      </Txt>
                    </View>
                    <Txt variant="bodyStrong" tone="muted" style={{ textAlign: 'center' }}>
                      {`다음: ${betweenHabitRest.nextName}`}
                    </Txt>
                  </View>
                ) : isRotationTimer && activeSubject ? (
                  <View style={styles.focusArea}>
                    {isPomodoroRest ? (
                      <>
                        <View style={[styles.restBadge, { backgroundColor: colors.surfaceMuted }]}>
                          <Icon name="coffee" size={32} color={colors.accentText} />
                        </View>
                        <Txt variant="title" style={{ textAlign: 'center', marginTop: space.md }}>{restTitle}</Txt>
                        <View style={[styles.progressPill, { backgroundColor: colors.accentSoft }]}>
                          <Icon name="repeat" size={13} color={colors.accentText} />
                          <Txt variant="smallStrong" tone="accent" tabular>
                            {timerMode.cycles
                              ? `${timerMode.cycle ?? 1}/${timerMode.cycles}바퀴 · ${restTitle}`
                              : `${timerMode.cycle ?? 1}바퀴 · ${restTitle}`}
                          </Txt>
                        </View>
                        {nextSubject ? (
                          <Txt variant="bodyStrong" tone="muted" style={{ textAlign: 'center' }}>
                            다음: <PriorityMark priority={subjectPriority(nextSubject.habitId)} />{nextSubject.name}
                          </Txt>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <HabitAvatar name={activeSubject.name} emoji={activeSubjectLook?.emoji} size={76} />
                        <Txt variant="title" style={{ textAlign: 'center', marginTop: space.md }}
                          accessibilityLabel={taskA11yLabel(activeSubject.name, subjectPriority(activeSubject.habitId))}>
                          <PriorityMark priority={subjectPriority(activeSubject.habitId)} />{activeSubject.name}
                        </Txt>
                        <View style={[styles.progressPill, { backgroundColor: colors.accentSoft }]}>
                          <Icon name="repeat" size={13} color={colors.accentText} />
                          <Txt variant="smallStrong" tone="accent" tabular>{pomodoroLabel}</Txt>
                        </View>
                        {nextSubject ? (
                          <Txt variant="small" tone="muted" style={{ textAlign: 'center' }}>
                            다음: <PriorityMark priority={subjectPriority(nextSubject.habitId)} />{nextSubject.name}
                          </Txt>
                        ) : null}
                      </>
                    )}
                  </View>
                ) : current ? (
                  <View style={styles.focusArea}>
                    <HabitAvatar name={current.item.habit.name} emoji={look?.emoji} size={76} />
                    <Txt variant="title" accessibilityLabel={taskA11yLabel(current.item.habit.name, habitPriority(current.item.meta))}
                      style={{ textAlign: 'center', marginTop: space.md }}>
                      <PriorityMark priority={habitPriority(current.item.meta)} />{current.item.habit.name}
                    </Txt>
                    <HabitSteps habit={current.item.habit} date={current.item.date} checksOnly />
                    {current.item.meta?.quote ? (
                      <Txt variant="body" tone="muted" style={{ textAlign: 'center' }}>
                        “{current.item.meta.quote}”
                      </Txt>
                    ) : null}

                    {/* Progress pill */}
                    <View style={[styles.progressPill, { backgroundColor: current.settled ? colors.accentSoft : colors.surfaceMuted }]}>
                      <Icon
                        name={current.settled ? 'check-circle' : 'circle'}
                        size={14}
                        color={current.settled ? colors.accentText : colors.textMuted}
                      />
                      <Txt variant="smallStrong" tone={current.settled ? 'accent' : 'muted'} tabular>
                        {current.item.habit.cadence === 'weekly'
                          ? `이번 주 ${current.progress}/${current.item.habit.target_count}회`
                          : `${current.progress}/${current.item.habit.target_count}`}
                      </Txt>
                      {isMultiDaily && !current.settled ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${current.item.habit.name} 1회 추가 기록`}
                          hitSlop={6}
                          onPress={incrementCurrent}
                          style={[styles.plusOne, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                          <Txt variant="metaStrong" tone="accent">+1</Txt>
                        </Pressable>
                      ) : null}
                    </View>

                    {canToggleRepeatAll && repeatAll ? (
                      <View style={styles.repeatMetaRow}>
                        <View style={[styles.cycleBadge, { backgroundColor: colors.accentSoft }]}>
                          <Icon name="repeat" size={12} color={colors.accentText} />
                          <Txt variant="metaStrong" tone="accent" tabular>{`${cycleCount}바퀴`}</Txt>
                        </View>
                        {nextRepeatHabit ? (
                          <Txt variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
                            다음: <PriorityMark priority={subjectPriority(nextRepeatHabit.id)} />{nextRepeatHabit.name}
                          </Txt>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {/* Step / Rotation Timer Card */}
                <Card style={styles.timerCard}>
                  <View style={styles.timerHeader}>
                    <Icon name={isRotationTimer ? 'repeat' : 'clock'} size={14} color={isRotationTimer ? colors.accentText : colors.textMuted} />
                    <Txt variant="smallStrong" tone="muted" style={{ flex: 1 }} numberOfLines={1}>
                      {betweenHabitRest
                        ? `${betweenHabitRest.isLong ? '긴 휴식' : '휴식'} · 다음 ${betweenHabitRest.nextName}`
                        : pomodoroLabel
                          ? `뽀모도로 · ${pomodoroLabel}`
                          : '타이머'}
                    </Txt>
                    {timerMode && !isStandaloneRotation ? (
                      <Pressable accessibilityRole="button" accessibilityLabel="타이머 닫기" hitSlop={8} onPress={resetTimer}>
                        <Txt variant="meta" tone="faint">닫기</Txt>
                      </Pressable>
                    ) : null}
                  </View>

                  {!isStandaloneRotation && !betweenHabitRest ? (
                    <View style={styles.presetRow}>
                      {hasPomodoroConfig ? (
                        <Chip
                          label="뽀모도로"
                          selected={timerMode?.kind === 'pomodoro'}
                          onPress={selectHabitPomodoro}
                        />
                      ) : null}
                      {TIMER_PRESETS.map((preset) => {
                        const selected = !!timerMode
                          && timerMode.kind === preset.mode.kind
                          && (preset.mode.kind === 'stopwatch'
                            || (timerMode.kind === 'countdown' && preset.mode.kind === 'countdown' && timerMode.totalSeconds === preset.mode.totalSeconds));
                        return (
                          <Chip
                            key={preset.label}
                            label={preset.label}
                            selected={selected}
                            onPress={() => selectTimerPreset(preset.mode)}
                          />
                        );
                      })}
                    </View>
                  ) : null}

                  {timerMode ? (
                    <View style={styles.timerBody}>
                      <Txt variant="title" tabular style={styles.timerReadout}>
                        {phaseSeconds !== null
                          ? formatDuration(countdownRemaining)
                          : formatDuration(totalElapsedSeconds)}
                      </Txt>
                      {phaseSeconds !== null ? (
                        <View style={{ alignSelf: 'stretch' }}>
                          <ProgressBar
                            value={phaseSeconds > 0 ? 1 - countdownRemaining / phaseSeconds : 1}
                            height={4}
                          />
                        </View>
                      ) : null}
                      {countdownDone ? (
                        <Txt variant="smallStrong" tone="accent">타이머가 끝났어요.</Txt>
                      ) : null}
                      {!isStandaloneRotation ? (
                        <View style={styles.timerControls}>
                          <Button
                            label={timerRunning ? '일시정지' : countdownDone ? '다시 시작' : elapsedMs > 0 ? '이어하기' : '시작'}
                            icon={timerRunning ? 'pause' : 'play'}
                            kind="secondary"
                            onPress={toggleTimerRunning}
                            style={styles.timerBtn}
                          />
                          {isPomodoroRest || betweenHabitRest ? (
                            <Button
                              label={skipRestButtonLabel}
                              kind="secondary"
                              icon="skip-forward"
                              onPress={skipPomodoroRest}
                              style={styles.timerBtn}
                            />
                          ) : isRotationTimer ? (
                            <Button
                              label="다음 과목"
                              kind="secondary"
                              icon="skip-forward"
                              onPress={jumpNextSubject}
                              style={styles.timerBtn}
                            />
                          ) : null}
                          <IconButton
                            name="rotate-ccw"
                            label="타이머 초기화"
                            onPress={restartTimer}
                            color={colors.textMuted}
                            style={{ backgroundColor: colors.surfaceMuted }}
                          />
                        </View>
                      ) : isPomodoroRest ? (
                        <View style={styles.timerControls}>
                          <Button
                            label={timerRunning ? `${restTitle} 일시정지` : `${restTitle} 이어하기`}
                            icon={timerRunning ? 'pause' : 'play'}
                            kind="secondary"
                            onPress={toggleTimerRunning}
                            style={styles.timerBtn}
                          />
                          <IconButton
                            name="rotate-ccw"
                            label="타이머 초기화"
                            onPress={restartTimer}
                            color={colors.textMuted}
                            style={{ backgroundColor: colors.surfaceMuted }}
                          />
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </Card>
              </ScrollView>
            )}

            {/* In the flow: over the timer, 실행 취소 took the tap meant for 일시정지 or 초기화. */}
            <ToastHost inFlow />
            {/* Thumb-friendly bottom actions: strictly 1 filled accent button */}
            <View style={[styles.footer, { borderTopColor: colors.border }]}>
              {showFinishedView ? (
                <>
                  <Button label="닫기" onPress={onClose} />
                  {isStandaloneRotation ? (
                    <Button label="다시 시작" kind="secondary" icon="rotate-ccw" onPress={restartStandaloneRotation} />
                  ) : null}
                </>
              ) : isStandaloneRotation ? (
                isPomodoroRest ? (
                  <>
                    <Button label={skipRestButtonLabel} icon="skip-forward" onPress={skipPomodoroRest} />
                    <Button label="끝내기" kind="secondary" icon="square" onPress={onClose} />
                  </>
                ) : (
                  <>
                    <Button
                      label={timerRunning ? '일시정지' : countdownDone ? '다시 시작' : elapsedMs > 0 ? '이어하기' : '시작'}
                      icon={timerRunning ? 'pause' : 'play'}
                      onPress={toggleTimerRunning}
                    />
                    <View style={styles.footerSecondaryRow}>
                      <Button label="다음 과목" kind="secondary" icon="skip-forward" onPress={jumpNextSubject} style={{ flex: 1 }} />
                      <IconButton
                        name="rotate-ccw"
                        label="타이머 초기화"
                        onPress={restartTimer}
                        color={colors.textMuted}
                        style={{ backgroundColor: colors.surfaceMuted, width: 48, height: 48, borderRadius: 24 }}
                      />
                    </View>
                  </>
                )
              ) : (
                <>
                  <Button label={primaryLabel} icon={betweenHabitRest ? 'skip-forward' : 'check'} onPress={completeCurrent} />
                  {!betweenHabitRest ? <Button label="이번만 건너뛰기" kind="secondary" icon="skip-forward" onPress={skipCurrent} /> : null}
                </>
              )}
            </View>
          </View>
          <PomodoroBreakPopup inModal />
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  column: { flex: 1, width: '100%', alignSelf: 'center' },
  topBar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm,
  },
  topBarTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 0 },
  stepCounter: { flexShrink: 0 },
  repeatToggle: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30,
    paddingHorizontal: 10, borderRadius: radius.pill, borderWidth: 1, flexShrink: 0,
  },
  dots: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    flexWrap: 'wrap', gap: 6, paddingTop: space.sm,
  },
  dot: { height: 8, borderRadius: radius.pill },
  trackScroll: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
  trackPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 34, maxWidth: 180,
    paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1,
  },
  trackPillLabel: { flexShrink: 1 },
  track: { flexGrow: 0 },
  stepScroll: {
    flexGrow: 1, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xl,
    // From the top, so the timer does not move when a message comes or goes below it.
    gap: space.xl,
  },
  focusArea: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  restBadge: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  progressPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.xs,
    paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill,
  },
  repeatMetaRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, marginTop: space.xs,
  },
  cycleBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill,
  },
  plusOne: {
    marginLeft: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, borderWidth: 1,
  },
  timerCard: { gap: space.md, paddingVertical: space.md },
  timerHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  timerBody: { alignItems: 'center', gap: space.md, paddingTop: space.xs },
  timerReadout: { fontSize: 36, lineHeight: 42 },
  timerControls: { flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'stretch' },
  timerBtn: { flex: 1, minHeight: 42 },
  doneScroll: {
    flexGrow: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: space.lg, paddingVertical: space.xl, gap: space.md,
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  footer: {
    paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md,
    borderTopWidth: StyleSheet.hairlineWidth, gap: space.sm,
  },
  footerSecondaryRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
