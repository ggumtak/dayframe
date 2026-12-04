import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ToastHost } from '@/components/ToastHost';
import { Button, Card, Chip, Divider, Icon, IconButton, ProgressBar, Txt } from '@/components/ui';
import { guard } from '@/features/focusGuard/settings';
import { useHabitActions } from '@/data/habits';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDuration } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import type { Habit, HabitLog } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { habitLook } from './display';
import { checkInMessage } from './checkIn';
import { dayMet, periodProgress } from './goal';
import { HabitAvatar } from './HabitAvatar';
import type { HabitMeta, HabitTimeOfDay } from './habitMeta';
import { advanceTimerPhase, defaultTimerFor, phaseDurationSeconds, type TimerMode, timerPhaseLabel } from './routineTimer';

export interface RoutineRunnerItem {
  parent?: string;
  habit: Habit;
  logs: HabitLog[];
  meta?: HabitMeta;
  date: string;
}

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

/**
 * Distraction-free step-by-step runner for a time-of-day routine or today's habits.
 * Keeps strictly one filled accent button on screen and an optional built-in step timer (including Pomodoro rounds).
 */
export function RoutineRunner({
  visible,
  group,
  title,
  items,
  onClose,
}: {
  visible: boolean;
  group: HabitTimeOfDay | null;
  title: string;
  items: RoutineRunnerItem[];
  onClose: () => void;
}) {
  if (!visible || !group) return null;
  return <RoutineRunnerBody group={group} title={title} items={items} onClose={onClose} />;
}

function RoutineRunnerBody({
  group,
  title,
  items,
  onClose,
}: {
  group: HabitTimeOfDay;
  title: string;
  items: RoutineRunnerItem[];
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { column } = useLayout();
  const { startOfWeek } = usePersonalPrefs();
  const actions = useHabitActions();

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
  const [finished, setFinished] = useState(() => initialActive.length === 0 || !initialActive.some(item => !isSettledItem(item) && canRun(item, items)));

  // Built-in lightweight step timer state (supports countdown, stopwatch, and Pomodoro focus/rest rounds).
  const [timerMode, setTimerMode] = useState<TimerMode | null>(() => defaultTimerFor(initialActive[initialStepIndex]?.meta));
  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const resetTimer = () => {
    setTimerMode(null);
    setTimerRunning(false);
    setElapsedMs(0);
  };

  const initTimerFor = (meta?: HabitMeta) => {
    setTimerMode(defaultTimerFor(meta));
    setTimerRunning(false);
    setElapsedMs(0);
  };

  const phaseSeconds = phaseDurationSeconds(timerMode);
  const totalElapsedSeconds = Math.floor(elapsedMs / 1000);
  const countdownRemaining = phaseSeconds !== null ? Math.max(0, phaseSeconds - totalElapsedSeconds) : 0;
  const countdownDone = phaseSeconds !== null && countdownRemaining === 0 && elapsedMs > 0;
  const pomodoroLabel = timerPhaseLabel(timerMode);

  // Exclude habits already marked skipped or frozen today so progress and primary button labels stay accurate.
  const states = useMemo(() => orderedItems.flatMap((item) => {
    const todayLog = item.logs.find((log) => log.log_date === item.date);
    if (todayLog?.status === 'skipped' || todayLog?.status === 'frozen') return [];
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const progress = periodProgress(item.habit, item.logs, item.date, startOfWeek);
    const settled = dayMet(item.habit, todayLog);
    return [{ item, todayLog, todayCount, progress, settled }];
  }), [orderedItems, startOfWeek]);

  // Anchor to `currentHabitId` so background log updates or external skips never silently shift to a different habit.
  const resolvedIndex = currentHabitId ? states.findIndex((entry) => entry.item.habit.id === currentHabitId) : -1;
  const safeIndex = resolvedIndex >= 0
    ? resolvedIndex
    : Math.max(0, Math.min(stepIndex, Math.max(0, states.length - 1)));
  const current = states[safeIndex];
  const activeGroup = current && !finished ? group : '';
  useEffect(() => {
    guard?.setRoutine(activeGroup);
    return () => guard?.setRoutine('');
  }, [activeGroup]);
  const doneCount = states.filter((entry) => entry.settled).length;
  const remainingCount = states.filter((entry) => !entry.settled && !skippedIds.has(entry.item.habit.id)).length;

  const clearSkippedId = (habitId: string) => {
    setSkippedIds((prev) => {
      if (!prev.has(habitId)) return prev;
      const next = new Set(prev);
      next.delete(habitId);
      return next;
    });
  };

  const selectStepAt = (index: number) => {
    const entry = states[index];
    if (!entry) return;
    setStepIndex(index);
    setCurrentHabitId(entry.item.habit.id);
    initTimerFor(entry.item.meta);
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
    if (index < 0 || index >= states.length || !canRun(states[index].item, orderedItems, undefined, skippedIds)) return;
    haptic.tap();
    setFinished(false);
    selectStepAt(index);
  };

  const completeCurrent = () => {
    if (!current) return;
    const { item, todayLog, todayCount, settled } = current;
    const { habit, date } = item;
    clearSkippedId(habit.id);
    const nextSkipped = skippedIds.has(habit.id) ? new Set([...skippedIds].filter((id) => id !== habit.id)) : skippedIds;
    if (!settled) {
      const prevStatus = todayLog?.status ?? null;
      const prevCount = todayLog?.count ?? 0;
      const targetCount = habit.cadence === 'weekly' ? 1 : Math.max(todayCount + 1, habit.target_count);
      haptic.success();
      actions.setLog({ habitId: habit.id, date, status: 'completed', count: targetCount }, false);
      showToast(checkInMessage(habit, current.progress, targetCount), {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
        },
      });
    } else {
      haptic.tap();
    }
    const next = findNextStep(safeIndex, habit.id, nextSkipped);
    if (next >= 0) {
      selectStepAt(next);
    } else {
      resetTimer();
      setFinished(true);
    }
  };

  const onPhaseElapsed = useEffectEvent((activeMode: TimerMode) => {
    const result = advanceTimerPhase(activeMode);
    if (result.action === 'next_phase') {
      haptic.success();
      setTimerMode(result.nextMode);
      setElapsedMs(0);
      setTimerRunning(true);
      showToast(result.toast);
      return;
    }
    setTimerRunning(false);
    const total = phaseDurationSeconds(activeMode);
    if (total !== null) setElapsedMs(total * 1000);
    haptic.success();
    if (current && !current.settled) completeCurrent();
  });

  const readElapsed = useEffectEvent(() => elapsedMs);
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
        setElapsedMs(elapsed);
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
    const { item, todayLog, todayCount } = current;
    const { habit, date } = item;
    if (habit.cadence !== 'daily' || habit.target_count <= 1) return;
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
      reaches ? `‘${habit.name}’ 오늘 목표를 달성했습니다!` : `‘${habit.name}’ ${nextCount}/${habit.target_count}회 기록했습니다.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
        },
      },
    );
    if (reaches) {
      const nextSkipped = skippedIds.has(habit.id) ? new Set([...skippedIds].filter((id) => id !== habit.id)) : skippedIds;
      const next = findNextStep(safeIndex, habit.id, nextSkipped);
      if (next >= 0) {
        selectStepAt(next);
      } else {
        resetTimer();
        setFinished(true);
      }
    }
  };

  const skipCurrent = () => {
    if (!current) return;
    haptic.tap();
    const nextSkipped = new Set(skippedIds);
    nextSkipped.add(current.item.habit.id);
    setSkippedIds(nextSkipped);
    const next = findNextStep(safeIndex, undefined, nextSkipped);
    if (next >= 0) {
      selectStepAt(next);
    } else {
      resetTimer();
      setFinished(true);
    }
  };

  const selectTimerPreset = (mode: TimerMode) => {
    haptic.tap();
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
    const preset = defaultTimerFor(current.item.meta);
    if (!preset || preset.kind !== 'pomodoro') return;
    haptic.tap();
    if (timerMode?.kind === 'pomodoro') {
      resetTimer();
      return;
    }
    setTimerMode(preset);
    setElapsedMs(0);
    setTimerRunning(true);
  };

  const skipPomodoroRest = () => {
    if (!timerMode || timerMode.kind !== 'pomodoro' || timerMode.phase !== 'rest') return;
    haptic.tap();
    const result = advanceTimerPhase(timerMode);
    if (result.action === 'next_phase') {
      setTimerMode(result.nextMode);
      setElapsedMs(0);
      setTimerRunning(true);
      showToast(result.toast);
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

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) onClose();
        return true;
      }
      if (finished) {
        if (matchesCombo(event, 'enter') || matchesCombo(event, 'space')) {
          if (!event.repeat) onClose();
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
    { priority: KEY_PRIORITY.sheet, enabled: true },
  );

  const look = current ? habitLook(current.item.habit.name, current.item.meta) : null;
  const hasPomodoroConfig = !!current && defaultTimerFor(current.item.meta)?.kind === 'pomodoro';
  const isMultiDaily = !!current && current.item.habit.cadence === 'daily' && current.item.habit.target_count > 1;
  const progressRatio = states.length > 0 ? doneCount / states.length : 0;
  const stepCounterText = states.length > 0
    ? (finished ? `완료 ${doneCount}/${states.length}` : `${safeIndex + 1} / ${states.length}`)
    : '';
  const primaryLabel = current?.settled
    ? (remainingCount > 0 ? '완료됨 · 다음 습관' : '완료 화면 보기')
    : (remainingCount <= 1 ? '완료하기' : '완료하고 다음');

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={[styles.column, column.maxWidth ? { maxWidth: column.maxWidth } : null]}>
            {/* Top bar: title, step counter, close */}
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
              <IconButton name="x" label="루틴 닫기" onPress={onClose} color={colors.textMuted} />
            </View>

            <View style={{ paddingHorizontal: space.lg }}>
              <ProgressBar value={progressRatio} height={4} />
            </View>

            {finished || !current ? (
              <ScrollView contentContainerStyle={styles.doneScroll} showsVerticalScrollIndicator={false}>
                <Txt variant="heading" style={{ textAlign: 'center' }} accessibilityRole="header">루틴 완료</Txt>

                <View style={{ alignSelf: 'stretch', marginTop: space.lg }}>
                  {states.map((entry, idx) => {
                    const entryLook = habitLook(entry.item.habit.name, entry.item.meta);
                    const wasSkipped = skippedIds.has(entry.item.habit.id);
                    return (
                      <View key={entry.item.habit.id}>
                        {idx > 0 ? <Divider /> : null}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${entry.item.habit.name} 단계로 이동`}
                          onPress={() => jumpTo(idx)}
                          style={styles.summaryRow}>
                          <HabitAvatar name={entry.item.habit.name} emoji={entryLook.emoji} size={28} />
                          <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}>{entry.item.habit.name}</Txt>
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
              </ScrollView>
            ) : (
              <ScrollView contentContainerStyle={styles.stepScroll} showsVerticalScrollIndicator={false}>
                {/* Tappable step dots */}
                <View style={styles.dots} accessibilityRole="tablist" accessibilityLabel="루틴 단계">
                  {states.map((entry, idx) => {
                    const active = idx === safeIndex;
                    const skipped = skippedIds.has(entry.item.habit.id) && !entry.settled;
                    return (
                      <Pressable
                        key={entry.item.habit.id}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={`${idx + 1}단계 ${entry.item.habit.name}${entry.settled ? ', 완료됨' : ''}`}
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

                {/* Current habit focal card */}
                <View style={styles.focusArea}>
                  <HabitAvatar name={current.item.habit.name} emoji={look?.emoji} size={76} />
                  <Txt variant="title" style={{ textAlign: 'center', marginTop: space.md }}>
                    {current.item.habit.name}
                  </Txt>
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
                </View>

                {/* Optional built-in step timer */}
                <Card style={styles.timerCard}>
                  <View style={styles.timerHeader}>
                    <Icon name="clock" size={14} color={colors.textMuted} />
                    <Txt variant="smallStrong" tone="muted" style={{ flex: 1 }}>
                      {pomodoroLabel ? `뽀모도로 · ${pomodoroLabel}` : '타이머'}
                    </Txt>
                    {timerMode ? (
                      <Pressable accessibilityRole="button" accessibilityLabel="타이머 닫기" hitSlop={8} onPress={resetTimer}>
                        <Txt variant="meta" tone="faint">닫기</Txt>
                      </Pressable>
                    ) : null}
                  </View>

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
                        <Txt variant="smallStrong" tone="accent">타이머가 완료되었습니다</Txt>
                      ) : null}
                      <View style={styles.timerControls}>
                        <Button
                          label={timerRunning ? '일시정지' : countdownDone ? '다시 시작' : elapsedMs > 0 ? '재개' : '시작'}
                          icon={timerRunning ? 'pause' : 'play'}
                          kind="secondary"
                          onPress={toggleTimerRunning}
                          style={styles.timerBtn}
                        />
                        {timerMode.kind === 'pomodoro' && timerMode.phase === 'rest' ? (
                          <Button
                            label="휴식 건너뛰기"
                            kind="secondary"
                            icon="skip-forward"
                            onPress={skipPomodoroRest}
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
                    </View>
                  ) : null}
                </Card>
              </ScrollView>
            )}

            {/* Thumb-friendly bottom actions: strictly 1 filled accent button */}
            <View style={[styles.footer, { borderTopColor: colors.border }]}>
              {finished || !current ? (
                <Button label="닫기" onPress={onClose} />
              ) : (
                <>
                  <Button label={primaryLabel} icon="check" onPress={completeCurrent} />
                  <Button label="건너뛰기" kind="secondary" icon="skip-forward" onPress={skipCurrent} />
                </>
              )}
            </View>
          </View>
          <ToastHost />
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
  dots: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    flexWrap: 'wrap', gap: 6, paddingTop: space.sm,
  },
  dot: { height: 8, borderRadius: radius.pill },
  stepScroll: {
    flexGrow: 1, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xl,
    gap: space.xl, justifyContent: 'space-between',
  },
  focusArea: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  progressPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.xs,
    paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill,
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
});
