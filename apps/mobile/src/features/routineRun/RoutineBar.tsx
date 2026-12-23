import { router } from 'expo-router';
import { memo, type ReactNode, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Divider, Icon, IconButton, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { useHabitLogsMap, useHabits } from '@/data/habits';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useFocusPrefs } from '@/features/focus/prefs';
import { useFocusStatus } from '@/features/focus/runtime';
import { useRoutineRunnerLongBreak } from '@/features/focusGuard/longBreakStore';
import { countPendingRoutines, routineLockDeadlines } from '@/features/focusGuard/routineLock';
import { habitPriority } from '@/features/habits/priority';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder } from '@/features/habits/layout';
import { RoutineRunner } from '@/features/habits/RoutineRunner';
import { usePlanningBoundIds } from '@/features/planning/usePlanningRoles';
import { habitDayStatus } from '@/features/habits/schedule';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, formatDuration, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { HabitLog } from '@/lib/shared';
import { CARD_GAP, CARD_INSET, radius, space, useTheme } from '@/theme';

import guard from '../../../modules/focus-app-guard';
import {
  followingCounts, isBreakStepId, isLongBreakStepId, type LongBreakRule, type PlanHabit,
  routineBarChoices, runPhaseLabel, type RunState, stepLabel, WAKE_ANCHOR,
} from './plan';
import {
  formatGroupItemBreakdown, formatGroupProgressSummary, formatHabitSetBadge,
  getGroupProgress, getHabitSetProgress, habitPlannedTotalSets, useTodayPomodoroProgress,
} from './pomodoroProgress';
import { resetGroupToday } from './resetGroup';
import { type PomodoroRotationGroup, pomodoroRotations, rotationSummaryLabel } from './rotations';
import { RotationSheet } from './RotationSheet';
import {
  appendRoutineRun, finishRunStep, queuedRoutineIds, routinePauseAvailable, routineRunsAvailable, skipRunStep,
  startAllOpenRoutines, startRotationRun, startRoutineRun, startSingleRoutineRun, stopRoutineRun, switchRoutineRun,
  toggleRoutinePause, useRoutineRun, useRunClock,
} from './run';

const ACTION_HIT_SLOP = { top: 6, bottom: 6, left: 2, right: 2 } as const;

/** Leaf 1-second clock text so RoutineBar does not re-render every second on Today and Focus tabs. */
const RoutineClockText = memo(function RoutineClockText({ run, paused, timed }: {
  run: RunState; paused: boolean; timed: boolean;
}) {
  const clock = useRunClock(run);
  return (
    <Txt
      variant="smallStrong" tone={paused ? 'muted' : 'default'} tabular
      accessibilityLabel={(paused ? '일시정지, ' : '') + (timed ? `${formatDuration(clock)} 남음` : `${formatDuration(clock)} 지남`)}>
      {formatDuration(clock)}
    </Txt>
  );
});

/** Today's habits as the routine planner sees them plus pending routine-lock count (weekly-met aware). */
function useRoutineBarData(): { habits: PlanHabit[]; pendingCount: number; todayKey: string } {
  const { data: rawHabits } = useHabits();
  // The planning habits are pinned entries with their own quiet rule: never routine steps or lock obligations.
  const planningIds = usePlanningBoundIds();
  const live = useMemo(
    () => (rawHabits ?? []).filter((habit) => !habit.archived_at && !planningIds.has(habit.id)),
    [rawHabits, planningIds],
  );
  const logsMap = useHabitLogsMap(live);
  const meta = useHabitMetaMap();
  const { dayStartHour, startOfWeek } = usePersonalPrefs();
  const dayTypeState = dayTypes.useValue();
  const kindOf = useMemo(() => kindOfDate(dayTypeState), [dayTypeState]);
  const todayKey = useLogicalTodayKey(dayStartHour);
  const nowInstant = useMemo(() => {
    void todayKey;
    return Temporal.Now.instant();
  }, [todayKey]);

  const habits = useMemo(
    () => habitDisplayOrder(live, (id) => meta[id], (rawHabits ?? []).map((habit) => habit.id)).map((habit) => {
      const date = habit.timezone === deviceTimeZone() ? todayKey : logicalToday(habit.timezone, dayStartHour, nowInstant).toString();
      const log = logsMap.get(habit.id)?.logs.find((item) => item.log_date === date);
      const info = meta[habit.id];
      return {
        id: habit.id, name: habit.name, after: info?.after, app: info?.app, minutes: info?.minutes, pomodoro: info?.pomodoro,
        open: habitDayStatus(habit, info, log, date, kindOf(date)) === 'open',
      };
    }),
    [live, rawHabits, logsMap, meta, dayStartHour, todayKey, nowInstant, kindOf],
  );

  const pendingCount = useMemo(() => {
    const logsByHabitId = new Map<string, readonly HabitLog[]>();
    for (const habit of live) logsByHabitId.set(habit.id, logsMap.get(habit.id)?.logs ?? []);
    return countPendingRoutines(live, meta, logsByHabitId, nowInstant, dayStartHour, startOfWeek, kindOf);
  }, [live, logsMap, meta, nowInstant, dayStartHour, startOfWeek, kindOf]);

  return { habits, pendingCount, todayKey };
}

const startWakeRoutine = () => {
  haptic.tap();
  router.navigate({ pathname: '/habits', params: { after: WAKE_ANCHOR, chainRun: String(Date.now()) } });
};

const openFocusBlock = () => {
  haptic.tap();
  router.push('/focus-block');
};

/** A compact icon-and-label action of the running routine; `accent` is outlined in the accent, never filled. */
export function RunAction({ icon, label, a11y, accent = false, onPress }: {
  icon?: IconName; label: string; a11y: string; accent?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  const tint = accent ? colors.accentText : colors.textMuted;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={a11y} hitSlop={ACTION_HIT_SLOP} onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { borderColor: accent ? colors.accent : 'transparent', backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      {icon ? <Icon name={icon} size={13} color={tint} /> : null}
      <Txt variant="smallStrong" style={{ color: tint }}>{label}</Txt>
    </Pressable>
  );
}

const noToday = () => null;

/** 습관: only the running routine, in 오늘's compact line. Mount it on the tab in front only, as it runs its own clock. */
export function RunningRoutineBar() {
  return useRoutineRun().active ? <View style={styles.belowTabs}><RoutineBar condensed renderToday={noToday} /></View> : null;
}

/**
 * One compact line for routines (오늘, 집중), shown only when there is one to run today or when day-long
 * routine-lock mode (방해금지 · 앱 차단 유지) is actively holding. While a run is going it shows the routine, its live
 * clock, 일시정지, 건너뛰기, 이어서, 완료 and 종료 (with confirmation).
 */
export function RoutineBar({ wake = true, condensed = false, hidden = false, renderToday }: {
  wake?: boolean;
  condensed?: boolean;
  hidden?: boolean;
  /** Today puts the idle launcher beside AI without relocating the active controls. */
  renderToday?: (launcher?: ReactNode) => ReactNode;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  // Large text or a narrow phone: the routine's name on a line of its own, above the buttons.
  const oneLine = width / fontScale >= 350;
  const run = useRoutineRun();
  const { habits, pendingCount, todayKey } = useRoutineBarData();
  const meta = useHabitMetaMap();
  const { onBreak, rest } = useFocusStatus();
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
  const runnerLongBreak = useRoutineRunnerLongBreak();
  const onLongBreak = (onBreak && rest?.long === true) || (run.active && isLongBreakStepId(run.id)) || runnerLongBreak;
  const {
    focusQuiet,
    focusQuietBreaks,
    focusQuietUntilRoutinesDone,
    focusBlockUntilRoutinesDone,
  } = usePersonalPrefs();
  const pomodoroProgress = useTodayPomodoroProgress(todayKey);
  const [choosing, setChoosing] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [expandedRun, setExpandedRun] = useState<number | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [rotationSheetOpen, setRotationSheetOpen] = useState(false);
  const [editingRotation, setEditingRotation] = useState<PomodoroRotationGroup | null>(null);
  const [inAppRotation, setInAppRotation] = useState<PomodoroRotationGroup | null>(null);
  const savedRotations = pomodoroRotations.useValue();
  const appRuns = routineRunsAvailable();

  const launchRotation = (group: PomodoroRotationGroup) => {
    if (appRuns) {
      if (startRotationRun(group, longBreakRule)) haptic.success();
      return;
    }
    haptic.tap();
    setInAppRotation(group);
  };

  const { wakeOpen, startable } = useMemo(
    () => routineBarChoices(habits, { wake, appRuns }),
    [habits, wake, appRuns],
  );

  // Memoize open choices and follower counts once from `habits` instead of recomputing per row during render.
  const choiceRows = useMemo(() => {
    if (!choosing) return [];
    const counts = followingCounts(habits);
    return habits
      .filter((habit) => habit.open)
      .map((habit) => {
        const following = counts.get(habit.id) ?? 0;
        const setBadge = formatHabitSetBadge(
          getHabitSetProgress(pomodoroProgress, todayKey, habit.id, habitPlannedTotalSets(habit.pomodoro)),
        );
        const detail = [setBadge || null, meta[habit.id]?.appLabel, stepLabel(habit), following > 0 ? `이어서 ${following}개` : null]
          .filter(Boolean).join(' · ');
        return { habit, detail, following };
      });
  }, [choosing, habits, meta, pomodoroProgress, todayKey]);

  const otherOpenHabits = useMemo(
    () => (run.active ? habits.filter((habit) => habit.open && habit.id !== run.id) : []),
    [habits, run.active, run.id],
  );

  const continueRows = useMemo(() => {
    if (!continuing || !run.active) return [];
    const counts = followingCounts(habits);
    const queued = queuedRoutineIds(run);
    return otherOpenHabits.map((habit) => {
      const following = counts.get(habit.id) ?? 0;
      const isQueued = queued.has(habit.id);
      const setBadge = formatHabitSetBadge(
        getHabitSetProgress(pomodoroProgress, todayKey, habit.id, habitPlannedTotalSets(habit.pomodoro)),
      );
      const detail = [
        isQueued ? '이미 예정됨' : null,
        setBadge || null,
        meta[habit.id]?.appLabel,
        stepLabel(habit),
        following > 0 ? `이어서 ${following}개` : null,
      ].filter(Boolean).join(' · ');
      return { habit, detail, isQueued };
    });
  }, [continuing, run, habits, otherOpenHabits, meta, pomodoroProgress, todayKey]);

  const lockCue = useMemo(() => {
    const { quietUntil, blockUntil } = routineLockDeadlines({
      quietMode: focusQuiet,
      quietUntilDone: focusQuietUntilRoutinesDone,
      quietDuringBreaks: focusQuietBreaks,
      blockUntilDone: focusBlockUntilRoutinesDone,
      pendingRoutines: pendingCount,
      onLongBreak,
      dayEndMs: 1,
      nowMs: 0,
    });
    const quietActive = quietUntil > 0 && !!guard?.setDayQuietUntil;
    const blockActive = blockUntil > 0 && !!guard?.setDayBlockUntil;
    if (!quietActive && !blockActive) return null;
    const modeLabel = quietActive && blockActive
      ? '방해금지 · 앱 차단 유지 중'
      : quietActive
        ? '방해금지 유지 중'
        : '앱 차단 유지 중';
    return {
      icon: (blockActive ? 'shield' : 'moon') as IconName,
      label: `${modeLabel} · 루틴 ${pendingCount}개 남음`,
    };
  }, [
    focusQuiet,
    focusQuietUntilRoutinesDone,
    focusQuietBreaks,
    focusBlockUntilRoutinesDone,
    pendingCount,
    onLongBreak,
  ]);

  if (hidden) return <>{renderToday?.()}</>;

  if (run.active) {
    const timed = run.endsAt > 0;
    const paused = run.pausedAt > 0;
    const isBreak = isBreakStepId(run.id);
    const isLongBreak = isLongBreakStepId(run.id);
    const breakLabel = isLongBreak ? '긴 휴식' : '휴식';
    const hasNextStep = run.index + 1 < run.total;
    const headline = isBreak ? breakLabel : run.name;
    const priority = isBreak ? 4 : habitPriority(meta[run.id]);
    const leadIcon: IconName = paused ? 'pause-circle' : isBreak ? 'coffee' : 'play-circle';
    const statusText = isBreak
      ? (paused ? '일시정지 · ' : '') + `${breakLabel} · ` + (run.next ? `다음 ${run.next}` : `루틴 ${run.index + 1}/${run.total}`)
      : (paused ? '일시정지 · ' : '') + (runPhaseLabel(run) ? runPhaseLabel(run) + ' · ' : '') + `루틴 ${run.index + 1}/${run.total}`
        + (run.next ? ` · 다음 ${run.next}` : '');

    const compact = condensed && !!renderToday;
    const expanded = compact && expandedRun === run.startedAt;
    const canPause = routinePauseAvailable();
    const resume = paused && canPause;
    // A short Pomodoro rest is part of the current habit. Finishing would end that step.
    const resting = run.phase === 'rest' && !isBreak;
    const phase = paused ? '일시정지' : runPhaseLabel(run);
    const finishPrimary = !compact || (!resume && !resting);
    const canSkip = !isBreak && hasNextStep;
    const skipOnLine = compact && canSkip && !resume && !resting;
    // Only disclose what isn't already next to the clock.
    const details = compact ? [
      paused && !isBreak && runPhaseLabel(run),
      phase && `루틴 ${run.index + 1}/${run.total}`,
      run.next && `다음 ${run.next}`,
    ].filter(Boolean).join(' · ') : statusText;
    const togglePause = () => { setExpandedRun(null); haptic.tap(); toggleRoutinePause(paused); };
    const skip = () => { setExpandedRun(null); haptic.tap(); skipRunStep(run); };
    const finish = isBreak ? (
      <RunAction icon="skip-forward" label={compact ? '건너뛰기' : '휴식 건너뛰기'}
        a11y={isLongBreak ? '긴 휴식 건너뛰기' : '휴식 건너뛰기'} accent={finishPrimary} onPress={skip} />
    ) : (
      <RunAction icon="check" label="완료" a11y={run.name + ' 완료'} accent={finishPrimary}
        onPress={() => { setExpandedRun(null); haptic.success(); finishRunStep(); }} />
    );
    return (
      <>
        {renderToday?.()}
        <View style={[styles.bar, styles.runBar, condensed && styles.condensedOuter,
          compact && styles.compactRun, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {compact ? (
            <View style={[styles.compactLine, !oneLine && styles.compactStacked]}>
              <View style={oneLine ? styles.headline : styles.headlineAbove}>
                <Txt variant="smallStrong" numberOfLines={2} accessibilityLabel={taskA11yLabel(headline, priority)}>
                  <PriorityMark priority={priority} />{headline}
                </Txt>
                <View style={styles.clockLine}>
                  <RoutineClockText run={run} paused={paused} timed={timed} />
                  <Txt variant="meta" tone="muted" tabular style={styles.phase}
                    accessibilityLabel={phase || `루틴 전체 ${run.total}단계 중 ${run.index + 1}단계`}>
                    {phase || `${run.index + 1}/${run.total}단계`}
                  </Txt>
                </View>
              </View>
              {resume ? (
                <RunAction icon="play" label="재개" a11y="루틴 다시 시작" accent onPress={togglePause} />
              ) : (
                <>
                  {canPause ? <IconButton name="pause" label="루틴 일시정지" onPress={togglePause} size={17} color={colors.textMuted} /> : null}
                  {skipOnLine ? <RunAction label="건너뛰기" a11y={`${run.name} 건너뛰기`} onPress={skip} /> : null}
                  {resting ? null : finish}
                </>
              )}
              <Pressable accessibilityRole="button" accessibilityLabel="루틴 추가 동작" aria-expanded={expanded}
                onPress={() => { haptic.tap(); setExpandedRun(expanded ? null : run.startedAt); }}
                style={({ pressed }) => [styles.more, pressed && { backgroundColor: colors.surfaceMuted }]}>
                <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : (
            <View style={styles.line}>
              <Icon name={leadIcon} size={16} color={paused ? colors.textMuted : colors.accentText} />
              <Txt variant="smallStrong" numberOfLines={1} style={styles.text} accessibilityLabel={taskA11yLabel(headline, priority)}>
                <PriorityMark priority={priority} />{headline}
              </Txt>
              <RoutineClockText run={run} paused={paused} timed={timed} />
            </View>
          )}
          {!compact || expanded ? (
            <>
              {details ? (
                <Txt variant="meta" tone="muted" numberOfLines={compact ? 2 : 1} tabular style={!compact && styles.status}>
                  {details}
                </Txt>
              ) : null}
              <View style={styles.actions}>
                {!compact && canPause ? (
                  <RunAction icon={paused ? 'play' : 'pause'} label={paused ? '재개' : '일시정지'}
                    a11y={paused ? '루틴 다시 시작' : '루틴 일시정지'} onPress={togglePause} />
                ) : null}
                {canSkip && !skipOnLine ? (
                  <RunAction icon="skip-forward" label="건너뛰기" a11y={`${run.name} 건너뛰기`} onPress={skip} />
                ) : null}
                {appRuns && otherOpenHabits.length > 0 ? (
                  <RunAction icon="plus" label="이어서" a11y="다음 루틴 이어서 실행"
                    onPress={() => { setExpandedRun(null); haptic.tap(); setContinuing(true); }} />
                ) : null}
                {!compact || resume || resting ? finish : null}
                <RunAction icon="square" label="종료" a11y="루틴 종료"
                  onPress={() => { setExpandedRun(null); haptic.tap(); setConfirmStop(true); }} />
              </View>
            </>
          ) : null}
        </View>
        <Sheet visible={continuing} onClose={() => setContinuing(false)} title="다음 루틴 이어서 실행">
          <ScrollView style={{ maxHeight: 380 }}>
            {continueRows.map(({ habit, detail, isQueued }) => (
              <View key={habit.id} style={styles.continueRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={taskA11yLabel(`${habit.name} 뒤에 이어붙이기`, habitPriority(meta[habit.id]))}
                  onPress={() => {
                    setContinuing(false);
                    if (appendRoutineRun(habit.id, longBreakRule)) haptic.success();
                  }}
                  style={({ pressed }) => [styles.continueMain, pressed && { backgroundColor: colors.surfaceMuted }]}>
                  <Icon name={isQueued ? 'check' : 'plus'} size={18} color={isQueued ? colors.textFaint : colors.textMuted} />
                  <View style={styles.continueText}>
                    <Txt variant="body" numberOfLines={1}><PriorityMark priority={habitPriority(meta[habit.id])} />{habit.name}</Txt>
                    <Txt variant="small" tone="muted" numberOfLines={1}>
                      {isQueued ? detail : (detail ? `뒤에 이어붙이기 · ${detail}` : '뒤에 이어붙이기')}
                    </Txt>
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${habit.name} 지금 바로 전환`}
                  hitSlop={ACTION_HIT_SLOP}
                  onPress={() => {
                    setContinuing(false);
                    if (switchRoutineRun(habit.id, longBreakRule)) haptic.success();
                  }}
                  style={({ pressed }) => [
                    styles.barAlt,
                    { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
                  ]}>
                  <Icon name="play" size={12} color={colors.accentText} />
                  <Txt variant="metaStrong" tone="accent">전환</Txt>
                </Pressable>
              </View>
            ))}
            {continueRows.length ? null : <Txt tone="muted">이어서 실행할 루틴이 남아 있지 않아요.</Txt>}
          </ScrollView>
        </Sheet>
        <ConfirmSheet
          visible={confirmStop}
          title="루틴을 종료할까요?"
          message={run.next ? `진행 중인 ‘${headline}’과 남은 루틴이 중단됩니다.` : `진행 중인 ‘${headline}’ 루틴이 중단됩니다.`}
          confirmLabel="종료"
          confirmKind="danger"
          icon="square"
          onConfirm={() => {
            haptic.warning();
            stopRoutineRun();
          }}
          onClose={() => setConfirmStop(false)}
        />
      </>
    );
  }

  const hasRotations = savedRotations.length > 0 && (appRuns || habits.length > 0);
  const hasIdleLaunch = wakeOpen > 0 || startable.length > 0 || hasRotations;
  if (!hasIdleLaunch && !lockCue && !choosing && !rotationSheetOpen && !inAppRotation) {
    return <>{renderToday?.()}</>;
  }

  const showOtherChooser = startable.length > 0 || hasRotations || habits.length >= 2;
  const visibleChoiceRows = appRuns ? choiceRows : [];

  const lockRow = lockCue ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${lockCue.label}, 설정 열기`}
      onPress={() => {
        if (renderToday) setChoosing(false);
        openFocusBlock();
      }}
      style={({ pressed }) => [
        renderToday || hasIdleLaunch ? styles.lockCue : styles.bar,
        !renderToday && !hasIdleLaunch && condensed && styles.condensedOuter,
        !renderToday && !hasIdleLaunch && { backgroundColor: colors.surface, borderColor: colors.border },
        pressed && { opacity: 0.7 },
      ]}>
      <Icon name={lockCue.icon} size={14} color={colors.accentText} />
      <Txt variant="meta" tone="muted" numberOfLines={1} tabular style={styles.text}>{lockCue.label}</Txt>
      <Icon name="chevron-right" size={14} color={colors.textFaint} />
    </Pressable>
  ) : null;

  const openChooser = () => {
    haptic.tap();
    setChoosing(true);
  };
  const headerLauncher = renderToday && (hasIdleLaunch || lockCue) ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="루틴 시작"
      accessibilityHint="실행할 루틴을 선택해요"
      onPress={openChooser}
      style={({ pressed }) => [styles.headerLauncher, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name="play" size={20} color={colors.accentText} />
    </Pressable>
  ) : undefined;

  return (
    <>
      {renderToday?.(headerLauncher)}
      {renderToday ? null : hasIdleLaunch ? (
        <View style={[styles.card, condensed && styles.condensedOuter, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {wakeOpen ? (
            <View style={[styles.barInner, styles.splitBar]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`기상 루틴 바로 시작, ${wakeOpen}개 남음`}
                onPress={startWakeRoutine}
                style={({ pressed }) => [styles.barMain, pressed && { opacity: 0.7 }]}>
                <Icon name="sunrise" size={16} color={colors.accentText} />
                <Txt variant="smallStrong" numberOfLines={1}>기상 루틴</Txt>
                <Txt variant="small" tone="faint" tabular style={styles.text} numberOfLines={1}>{`${wakeOpen}개 남음`}</Txt>
                {!showOtherChooser ? <Icon name="chevron-right" size={16} color={colors.textFaint} /> : null}
              </Pressable>
              {showOtherChooser ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="다른 루틴 선택"
                  hitSlop={ACTION_HIT_SLOP}
                  onPress={openChooser}
                  style={({ pressed }) => [
                    styles.barAlt,
                    { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
                  ]}>
                  <Txt variant="metaStrong" tone="muted">다른 루틴</Txt>
                  <Icon name="chevron-down" size={13} color={colors.textFaint} />
                </Pressable>
              ) : null}
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={startable.length > 0
                ? `루틴 시작, ${startable.length}개 남음`
                : `번갈아 뽀모도로, ${savedRotations.length}개 그룹`}
              onPress={openChooser}
              style={({ pressed }) => [styles.barInner, pressed && { opacity: 0.7 }]}>
              <Icon name={startable.length > 0 ? 'play-circle' : 'repeat'} size={16} color={colors.accentText} />
              <Txt variant="smallStrong" numberOfLines={1}>
                {startable.length > 0 ? '루틴 시작' : '번갈아 뽀모도로'}
              </Txt>
              <Txt variant="small" tone="faint" tabular style={styles.text} numberOfLines={1}>
                {startable.length > 0 ? `${startable.length}개 남음` : `${savedRotations.length}개 그룹`}
              </Txt>
              <Icon name="chevron-right" size={16} color={colors.textFaint} />
            </Pressable>
          )}
          {lockRow ? (
            <>
              <Divider />
              {lockRow}
            </>
          ) : null}
        </View>
      ) : lockRow}
      <Sheet visible={choosing} onClose={() => setChoosing(false)} title="어느 루틴부터 시작할까요?">
        <ScrollView style={{ maxHeight: 400 }}>
          {renderToday && lockRow ? <>{lockRow}<Divider /></> : null}
          {savedRotations.length > 0 ? (
            <>
              <Txt variant="eyebrow" tone="muted" style={styles.sheetSectionHead}>번갈아 뽀모도로</Txt>
              {savedRotations.map((group) => {
                const progress = getGroupProgress(pomodoroProgress, todayKey, group);
                const progressSummary = formatGroupProgressSummary(progress);
                const breakdown = formatGroupItemBreakdown(group, progress);
                return (
                  <View key={group.id} style={styles.rotationRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${group.name}, ${progressSummary || rotationSummaryLabel(group)}`}
                      onPress={() => {
                        setChoosing(false);
                        launchRotation(group);
                      }}
                      style={({ pressed }) => [styles.continueMain, pressed && { backgroundColor: colors.surfaceMuted }]}>
                      <Icon name="repeat" size={18} color={colors.accentText} />
                      <View style={styles.continueText}>
                        <Txt variant="body" numberOfLines={1}>{group.name}</Txt>
                        <Txt variant="small" tone="muted" numberOfLines={1}>{rotationSummaryLabel(group)}</Txt>
                        {progressSummary ? (
                          <Txt
                            variant="meta"
                            tone={progress.isPartial ? 'accent' : 'muted'}
                            tabular
                            numberOfLines={1}>
                            {breakdown ? `${progressSummary} (${breakdown})` : progressSummary}
                          </Txt>
                        ) : null}
                      </View>
                    </Pressable>
                    {progress.completedSlots > 0 ? (
                      <IconButton
                        name="rotate-ccw"
                        size={15}
                        label={`${group.name} 오늘 세트 초기화`}
                        color={colors.textFaint}
                        onPress={() => {
                          haptic.tap();
                          resetGroupToday(group, todayKey);
                        }}
                      />
                    ) : null}
                    <IconButton
                      name="sliders"
                      size={16}
                      label={`${group.name} 편집`}
                      color={colors.textFaint}
                      onPress={() => {
                        haptic.tap();
                        setChoosing(false);
                        setEditingRotation(group);
                        setRotationSheetOpen(true);
                      }}
                    />
                  </View>
                );
              })}
            </>
          ) : null}
          {savedRotations.length > 0 && (visibleChoiceRows.length > 0 || wakeOpen > 0) ? (
            <Divider style={{ marginVertical: space.xs }} />
          ) : null}
          {visibleChoiceRows.length >= 2 ? (
            <Row
              icon="layers"
              label="오늘 남은 루틴 모두 연속 실행"
              detail={`${visibleChoiceRows.length}개 순서대로`}
              onPress={() => {
                setChoosing(false);
                if (startAllOpenRoutines(longBreakRule)) haptic.success();
              }} />
          ) : null}
          {wakeOpen ? (
            <Row
              icon="sunrise" label="기상 루틴" detail={`${wakeOpen}개 남음`}
              onPress={() => {
                setChoosing(false);
                startWakeRoutine();
              }} />
          ) : null}
          {visibleChoiceRows.map(({ habit, detail, following }) => (
            <View key={habit.id} style={styles.continueRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={taskA11yLabel(following > 0 ? `${habit.name}부터 이어서 시작` : `${habit.name} 시작`, habitPriority(meta[habit.id]))}
                onPress={() => {
                  setChoosing(false);
                  if (startRoutineRun(habit.id, longBreakRule)) haptic.success();
                }}
                style={({ pressed }) => [styles.continueMain, pressed && { backgroundColor: colors.surfaceMuted }]}>
                <Icon name="play" size={18} color={colors.textMuted} />
                <View style={styles.continueText}>
                  <Txt variant="body" numberOfLines={1}><PriorityMark priority={habitPriority(meta[habit.id])} />{habit.name}</Txt>
                  {detail ? <Txt variant="small" tone="muted" numberOfLines={1}>{detail}</Txt> : null}
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${habit.name} 단일 시작`}
                hitSlop={ACTION_HIT_SLOP}
                onPress={() => {
                  setChoosing(false);
                  if (startSingleRoutineRun(habit.id, longBreakRule)) haptic.success();
                }}
                style={({ pressed }) => [
                  styles.barAlt,
                  { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
                ]}>
                <Icon name="play" size={12} color={colors.accentText} />
                <Txt variant="metaStrong" tone="accent">단일</Txt>
              </Pressable>
            </View>
          ))}
          {habits.length >= 2 && (savedRotations.length > 0 || visibleChoiceRows.length > 0 || wakeOpen > 0) ? (
            <Divider style={{ marginVertical: space.xs }} />
          ) : null}
          {habits.length >= 2 ? (
            <Row
              icon="repeat"
              label="번갈아 뽀모도로 만들기"
              detail="과목·습관 교차 순환"
              onPress={() => {
                haptic.tap();
                setChoosing(false);
                setEditingRotation(null);
                setRotationSheetOpen(true);
              }}
            />
          ) : null}
          {visibleChoiceRows.length || wakeOpen || savedRotations.length || habits.length >= 2 ? null : (
            <Txt tone="muted">오늘 할 루틴이 남아 있지 않아요.</Txt>
          )}
        </ScrollView>
        {choosing && guard?.listenerEnabled && !guard.listenerEnabled() ? (
          <Txt variant="small" tone="muted">다른 앱 알림을 숨기려면 설정 &gt; 앱 차단 · 루틴 허용 앱에서 알림 접근을 허용해 주세요.</Txt>
        ) : null}
      </Sheet>
      {rotationSheetOpen ? (
        <RotationSheet
          visible
          initialGroup={editingRotation}
          onClose={() => {
            setRotationSheetOpen(false);
            setEditingRotation(null);
          }}
          onStart={launchRotation}
        />
      ) : null}
      {inAppRotation ? (
        <RoutineRunner
          visible
          rotation={inAppRotation}
          onClose={() => setInAppRotation(null)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  headerLauncher: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  card: {
    marginHorizontal: CARD_INSET, marginBottom: CARD_GAP,
    borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden',
  },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    marginHorizontal: CARD_INSET, marginBottom: CARD_GAP, paddingHorizontal: space.md, paddingVertical: 6,
    borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
  },
  belowTabs: { paddingTop: 6 },
  condensedOuter: { marginHorizontal: space.sm, marginBottom: 6 },
  barInner: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    paddingHorizontal: space.md, paddingVertical: 6,
  },
  lockCue: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 34,
    paddingHorizontal: space.md, paddingVertical: 6,
  },
  splitBar: { paddingRight: space.sm },
  barMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32, minWidth: 0 },
  barAlt: {
    flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 30, paddingHorizontal: 10,
    borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, flexShrink: 0,
  },
  text: { flex: 1 },
  compactRun: { paddingTop: 6, paddingBottom: 6, paddingRight: space.xs },
  compactLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  compactStacked: { flexWrap: 'wrap', justifyContent: 'flex-end' },
  headlineAbove: { width: '100%', gap: 1 },
  headline: { minWidth: 0, flex: 1, gap: 1 },
  clockLine: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm, alignItems: 'center' },
  phase: { flexShrink: 1 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  runBar: { flexDirection: 'column', alignItems: 'stretch', gap: 2, paddingTop: space.sm, paddingBottom: 8 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  // Under the name, past the icon (16 + gap).
  status: { marginLeft: 16 + space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm, marginTop: 4 },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, paddingHorizontal: 10,
    borderRadius: radius.pill, borderWidth: 1,
  },
  sheetSectionHead: { paddingTop: space.xs, paddingBottom: 2 },
  rotationRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 52, paddingVertical: 2 },
  continueRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52, paddingVertical: 4 },
  continueMain: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44, minWidth: 0,
    paddingVertical: space.xs, paddingHorizontal: space.xs, borderRadius: radius.sm,
  },
  continueText: { flex: 1, minWidth: 0, gap: 1 },
});
