import { blockMeditation } from '@/features/meditation/transport';
import { isMeditation } from '@/features/meditation/state';
import { appointmentDecision, dayAppointments, nextAppointment, observeRun, occurrence } from '@/features/taskRun/appointments';
import { liveKinds, refreshKinds, TaskKinds, useKindProjection } from '@/features/tasks/useTaskKinds';
import { onlineManager, useIsRestoring } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { createContext, memo, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Sheet, Txt } from '@/components/ui';
import { claimedAccountId, queryClient } from '@/data/client';
import { mayRereadFocus } from '@/data/focusRefetch';
import { keys } from '@/data/keys';
import { TaskRunProvider } from '@/features/taskRun/controller';
import { runCopy } from '@/features/taskRun/copy';
import { park, reserve } from '@/features/taskRun/model';
import { claimRunTap, habitModalOpen, ownsSession, taskRun } from '@/features/taskRun/store';
import { planSets, roundsToday } from '@/features/tasks/pomoRounds';
import { type TaskPomo, taskPomos } from '@/features/tasks/taskPomo';
import { hasUnpublishedStart, useFocusActions, useFocusSessions } from '@/data/focus';
import { loadHabitHistory, periodProgress, requireHabitHistory, useHabitActions, useHabits } from '@/data/habits';
import { isTaskHidden, useTaskIndex, useTasks } from '@/data/tasks';
import {
  clampInt, EMPTY_SESSION_MOD, FOCUS_LIMITS, focusDoneTitle, type FocusMode, type FocusPrefs, type FocusSessionMod,
  getSessionModSnapshot, nextBreak, setFocusSessionMod, STOPWATCH_MAX_SECONDS, useFocusPrefs, useFocusSessionMod,
} from '@/features/focus/prefs';
import { checkInMessage, nextCheckIn } from '@/features/habits/checkIn';
import { logsByDate } from '@/features/habits/goal';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { cancelAlert, scheduleAlert, setQuietAlerts } from '@/lib/alerts';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, formatMinutes, logicalDayStart, logicalToday, type PlainDate, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { registerAccountStoreReset } from '@/lib/localStore';
import { say } from '@/lib/say';
import type { FocusSession, Habit, Task } from '@/lib/shared';
import { showToast, toastOverSheet } from '@/lib/toast';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { space } from '@/theme';

import { type FocusTarget, markCut, metaStore, noLongBreak, withMode } from './meta';
import { finishWhenListed, useFinishLateDone } from './lateDone';
import { breakStart, chainStart, eligibleTaskTarget, completedFocusEnd, logicalDateRangeBoundsMs, MIN_RECORD_SECONDS, nextRoundId, REST_EXPIRED_GRACE_MS, startableSessions, tapTime } from './model';
import { useGuardChoices, useOpenAppOnStart } from '@/features/appLink/useFocusApps';
import { chimeTimes } from '@/features/focus/chimes';
import { dnd } from '@/features/focusDnd/native';
import { useRoutineRunnerLongBreak } from '@/features/focusGuard/longBreakStore';
import { quietDeadline } from '@/features/focusGuard/quietDeadline';
import { guardDeadline } from '@/features/focusGuard/deadline';
import { guard } from '@/features/focusGuard/settings';
import { useRoutineLockSync } from '@/features/focusGuard/useRoutineLockSync';
import { getHabitMetaMap, useHabitMetaMap } from '@/features/habits/habitMeta';
import { isLongBreakStepId } from '@/features/routineRun/plan';
import { getHabitProgressToday, habitPlannedTotalSets, recordHabitSetDone, useTodayPomodoroProgress } from '@/features/routineRun/pomodoroProgress';
import { isRoutineRunActive, useRoutineRun } from '@/features/routineRun/run';

import { breakBannerSchedule } from './breakPopupModel';
import { resolveHabitFocusLaunch, resolveTaskFocusLaunch, type TargetMode, targetModeFor } from './focusLaunch';
import { showBreakPopup } from './PomodoroBreakPopup';
import { focusCatchUp } from './catchUp';
import { type FollowingStep, roundAfterBreak, stepsAfter } from './chain';
import { liveSession } from './liveNotificationModel';
import { followed, type FocusRestState, restStore } from './rest';
import { focusSetCount } from './setCount';
import { followsPlan, type OpenSets, openSetsOf, type OwnSets, setsForStart, takesCount } from './setCountModel';
import { TaskFocusCompletion } from './TaskFocusCompletion';

export type { FocusTarget };

export interface StartForOptions {
  taskId?: string | null;
  habitId?: string | null;
  title?: string;
  mode?: FocusMode;
  minutes?: number | null;
  shortBreakMinutes?: number | null;
  targetRounds?: number | null;
  totalRounds?: number | null;
  autoStart?: boolean;
}

type HeldSets = Pick<FocusRestState, 'remainingRounds' | 'totalRounds' | 'shortBreakMinutes' | 'taskId' | 'habitId'> & { endsAt?: number };

/**
 * The place in a chosen count that a break or a running set holds. A task's plan counts its sets from the records, and
 * a habit's own sets from its progress.
 */
const heldSets = (sets: HeldSets | null) => (!sets || (sets.taskId && followsPlan(taskPomos.get()[sets.taskId], sets))
  || (sets.habitId && habitPlannedTotalSets(getHabitMetaMap()[sets.habitId]?.pomodoro) === sets.totalRounds) ? null
  : openSetsOf(sets, Date.now(), (at) => logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour,
    Temporal.Instant.fromEpochMilliseconds(at)).toString()));

/** The sets a habit plans of its own and those still left today, as its own ▶ starts them. */
function habitSets(habit: Habit | undefined): OwnSets | null {
  const meta = habit && getHabitMetaMap()[habit.id];
  const total = habitPlannedTotalSets(meta?.pomodoro);
  if (!habit || !total) return null;
  const date = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
  return { left: resolveHabitFocusLaunch(meta, getHabitProgressToday(date, habit.id, total)?.completedSets).remainingSets ?? total, total };
}

type RestOutcome = 'resting' | 'restarted' | 'skipped' | 'none';

/** A break between two sets of a task's own plan, whose lengths no other setting changes. */
const holdsPlan = (rest: FocusRestState) => rest.remainingRounds !== undefined && !!rest.taskId && followsPlan(taskPomos.get()[rest.taskId], rest);
/** The Do Not Disturb permission hint is shown once per app launch. */
let dndAccessAsked = false;
const openListenerAccess = () => {
  try { guard?.openListenerSettings?.(); } catch { /* The same button is in 집중 설정. */ }
};

/** The popup at the top says that a break ended. Only a sheet in front of it leaves that to a toast. */
function tellBreakEnd(message: string): void {
  if (toastOverSheet()) showToast(message, { why: 'background' });
}

/** Later than this, Android's own banner and sound have announced a break or a round that it began. */
const TOLD_MS = 1_500;
/** One answer of the server does for all the rounds caught up at a time. */
const ASK_AGAIN_MS = 60_000;
const ASK_WAIT_MS = 5_000;

registerAccountStoreReset(() => {
  setFocusSessionMod(EMPTY_SESSION_MOD);
});

function recordSessionMeta(
  id: string,
  mode: FocusMode,
  prefs: FocusPrefs,
  roundsMeta?: { remainingRounds?: number; totalRounds?: number },
) {
  metaStore.set((prev) => ({
    ...prev,
    active: {
      id,
      mode,
      prefs,
      ...(roundsMeta?.remainingRounds !== undefined ? { remainingRounds: roundsMeta.remainingRounds } : {}),
      ...(roundsMeta?.totalRounds !== undefined ? { totalRounds: roundsMeta.totalRounds } : {}),
      ...(prev.active?.id === id && prev.active.targetOverride ? { targetOverride: prev.active.targetOverride } : {}),
    },
    modes: withMode(prev.modes, id, mode),
  }));
}

function clearActiveSessionMeta(id: string) {
  metaStore.set((prev) => (prev.active?.id === id ? { ...prev, active: null } : prev));
}

function clampDurationMinutes(minutes: number | null | undefined): number | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return null;
  if (minutes < FOCUS_LIMITS.focus.min || minutes > FOCUS_LIMITS.focus.max) return null;
  return clampInt(minutes, FOCUS_LIMITS.focus.min, FOCUS_LIMITS.focus.max, FOCUS_LIMITS.focus.min);
}

function targetsEqual(a: FocusTarget, b: FocusTarget): boolean {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.id === b.id;
}

/** The "break is over" alert, scheduled at the round's start (see scheduleRunningAlert) and again when a break begins. */
function scheduleRestAlert(at: number, long: boolean, autoNextFocus = true): Promise<void> {
  const body = autoNextFocus
    ? (long ? '한 바퀴를 마쳤어요. 다음 집중을 자동으로 시작해요.' : '다음 집중을 자동으로 시작해요.')
    : (long ? '한 바퀴를 마쳤어요. 준비되면 다음 집중을 시작해 보세요.' : '준비되면 다음 집중을 시작해 보세요.');
  return scheduleAlert(
    'rest',
    at,
    long ? '긴 휴식이 끝났어요' : '휴식이 끝났어요',
    body,
  );
}

function modeLabel(mode: FocusMode): string {
  return mode === 'pomodoro' ? '뽀모도로' : mode === 'timer' ? '타이머' : '스톱워치';
}

export interface FocusStatusValue {
  running: FocusSession | null;
  activeMod: FocusSessionMod;
  isActive: boolean;
  isPaused: boolean;
  isRunningStopwatch: boolean;
  activeMode: FocusMode;
  rest: FocusRestState | null;
  onBreak: boolean;
  /** What goes on by itself after the running round or break. */
  following: readonly FollowingStep[];
  autoNextFocus: boolean;
  target: FocusTarget;
  /** Effective target for the running session (respecting mid-session switches) or the idle/break selection. */
  activeTarget: FocusTarget;
  durationOverride: number | null;
  effectiveMinutes: number;
  /** The linked task's own 뽀모도로, which the next `start()` uses, and its sets finished today. */
  plan: (TaskPomo & { done: number }) | null;
  /** Uses the general focus settings for this task until another one is linked. */
  skipPlan: () => void;
  /** The set now running of a task's own 뽀모도로. */
  planSet: { current: number; total: number } | null;
  /** The sets a plain start runs with a set count chosen on this phone, and of how many; null without one. */
  countedSets: { left: number; total: number } | null;
  /** Which 뽀모도로 set is running: of its own number of sets, else of the round up to the long break. */
  runningSet: { current: number; total: number } | null;
  day: PlainDate;
  timeZone: string;
  todayStats: { count: number; seconds: number };
  pomodoroRoundsToday: number;
  targetName: string | undefined;
  pickTargetPending: boolean;
  clearPickTargetPending: () => void;
  nameOf: (session: Pick<FocusSession, 'task_id' | 'habit_id'>) => string | undefined;
  setTarget: (next: FocusTarget) => void;
  setDurationOverride: (minutes: number | null) => void;
  /** The mode that came with the linked task or habit, not saved; null while the owner's own mode counts. */
  targetMode: FocusMode | null;
  setTargetMode: (targetId: string, mode: FocusMode | null) => void;
  start: (override?: {
    sessionId?: string;
    target?: FocusTarget;
    minutes?: number | null;
    mode?: FocusMode;
    shortBreakMinutes?: number | null;
    targetRounds?: number | null;
    totalRounds?: number | null;
  }) => boolean;
  startFor: (options: StartForOptions) => void;
  /** `at`: when it was tapped, for a button answered later. */
  togglePause: (at?: number) => void;
  extendFiveMin: () => void;
  shortenFiveMin: () => void;
  extendBreak: (minutes: number) => void;
  /** `left`: for another task, so a set cut short is not a finished one. */
  stop: (status: 'completed' | 'cancelled', options?: { skipRest?: boolean; left?: boolean; at?: number }) => void;
  /** Finishes the active focus session and completes/checks in the linked task or habit from the floating pill. */
  completeFromPill: (at?: number) => void;
  endRest: () => void;
}

export interface FocusClockValue {
  now: number;
  elapsed: number;
  plannedSeconds: number;
  remaining: number;
  breakRemaining: number;
  netSeconds: number;
  shown: number;
  ratio: number;
}

export type FocusRuntimeValue = FocusStatusValue & FocusClockValue;

interface FocusActionsValue {
  startFor: (options: StartForOptions) => void;
}

const noop = () => {};
const noopSubscribe = () => noop;

// External aligned 1-second clock store so FocusRuntimeProvider never re-renders on timer ticks;
// only leaf UI subscribers (FocusTimerDial) wake up at 1Hz while a timer is actively running.
let focusClockNow = Date.now();
let focusClockTicking = false;
let focusClockTimer: ReturnType<typeof setTimeout> | null = null;
let focusClockAppSub: { remove: () => void } | null = null;
const focusClockListeners = new Set<() => void>();

function emitFocusClock(time = Date.now()): void {
  focusClockNow = time;
  focusClockListeners.forEach((listener) => listener());
}

function clearFocusClockTimer(): void {
  if (focusClockTimer) {
    clearTimeout(focusClockTimer);
    focusClockTimer = null;
  }
}

function scheduleNextFocusClockTick(): void {
  if (!focusClockTicking || focusClockListeners.size === 0 || focusClockTimer) return;
  const now = Date.now();
  const delay = Math.max(50, 1000 - (now % 1000) + 16);
  focusClockTimer = setTimeout(() => {
    focusClockTimer = null;
    emitFocusClock();
    scheduleNextFocusClockTick();
  }, delay);
}

function startFocusClockDriver(): void {
  if (!focusClockTicking || focusClockListeners.size === 0) return;
  focusClockNow = Date.now();
  scheduleNextFocusClockTick();
  if (!focusClockAppSub && Platform.OS !== 'web') {
    focusClockAppSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        clearFocusClockTimer();
        emitFocusClock();
        scheduleNextFocusClockTick();
      }
    });
  }
}

function stopFocusClockDriver(): void {
  clearFocusClockTimer();
  focusClockAppSub?.remove();
  focusClockAppSub = null;
}

function setFocusClockTicking(active: boolean): void {
  if (focusClockTicking === active) return;
  focusClockTicking = active;
  if (active) {
    emitFocusClock();
    startFocusClockDriver();
  } else {
    stopFocusClockDriver();
    emitFocusClock();
  }
}

function subscribeFocusClock(listener: () => void): () => void {
  focusClockListeners.add(listener);
  if (focusClockTicking) startFocusClockDriver();
  return () => {
    focusClockListeners.delete(listener);
    if (focusClockListeners.size === 0) stopFocusClockDriver();
  };
}

function getFocusClockSnapshot(): number {
  return focusClockNow;
}

/** Pure derivation of live focus clock metrics at `nowMs` (safe inside event handlers without subscribing to 1s ticks). */
export function computeFocusClock(
  status: Pick<FocusStatusValue, 'running' | 'activeMod' | 'isRunningStopwatch' | 'onBreak' | 'rest' | 'activeMode' | 'effectiveMinutes'>,
  nowMs = Date.now(),
): FocusClockValue {
  const { running, activeMod, isRunningStopwatch, onBreak, rest, activeMode, effectiveMinutes } = status;
  const effectiveNow = activeMod.pausedAt ?? nowMs;
  const elapsed = running
    ? Math.max(0, (effectiveNow - new Date(running.started_at).getTime() - activeMod.pausedMs) / 1000)
    : 0;
  const plannedSeconds = running ? running.planned_seconds + activeMod.extraSeconds : effectiveMinutes * 60;
  const remaining = running ? Math.max(0, plannedSeconds - elapsed) : effectiveMinutes * 60;
  const breakEndsAt = rest?.endsAt ?? null;
  const breakRemaining = breakEndsAt === null ? 0 : Math.max(0, (breakEndsAt - nowMs) / 1000);
  const netSeconds = running ? elapsed : 0;
  const shown = running
    ? (isRunningStopwatch ? elapsed : remaining)
    : onBreak ? breakRemaining : activeMode === 'stopwatch' ? 0 : effectiveMinutes * 60;
  const ratio = running
    ? (isRunningStopwatch ? (elapsed % 60) / 60 : Math.min(1, Math.max(0, 1 - remaining / Math.max(1, plannedSeconds))))
    : onBreak && rest ? Math.min(1, Math.max(0, 1 - breakRemaining / Math.max(1, rest.seconds))) : 0;
  return {
    now: nowMs,
    elapsed,
    plannedSeconds,
    remaining,
    breakRemaining,
    netSeconds,
    shown,
    ratio,
  };
}

const FocusStatusContext = createContext<FocusStatusValue | null>(null);
const FocusActionsContext = createContext<FocusActionsValue>({ startFor: noop });

interface PendingSwitch {
  forSessionId: string;
  nextTarget: FocusTarget;
  title?: string;
  mode?: FocusMode;
  minutes: number | null;
  shortBreakMinutes?: number | null;
  targetRounds?: number | null;
  totalRounds?: number | null;
  autoStart: boolean;
}

interface PendingTaskComplete {
  sessionId: string;
  taskId: string;
  title: string;
  completedAt: number;
}

/** Syncs day-long routine locks independently of focus UI ticks. */
const RoutineLockBridge = memo(function RoutineLockBridge({ onLongBreak }: { onLongBreak: boolean }) {
  const routineRun = useRoutineRun();
  const runnerLongBreak = useRoutineRunnerLongBreak();
  const routineLongBreak = routineRun.active && isLongBreakStepId(routineRun.id);
  useRoutineLockSync(onLongBreak || routineLongBreak || runnerLongBreak);
  return null;
});

function PendingSwitchSheet({
  pending,
  currentSwitchName,
  nextSwitchName,
  onConfirm,
  onClose,
}: {
  pending: PendingSwitch;
  currentSwitchName: string;
  nextSwitchName: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { netSeconds } = useFocusClock();
  const switchWillSave = netSeconds >= MIN_RECORD_SECONDS;
  return (
    <Sheet visible onClose={onClose} title="진행 중인 집중을 바꿀까요?">
      <View style={{ gap: space.md }}>
        <Txt tone="muted">
          {`현재 ‘${currentSwitchName}’ 진행 중이에요. `}
          {switchWillSave
            ? `지금까지 ${formatMinutes(netSeconds)} 집중을 기록하고 ‘${nextSwitchName}’${josa(nextSwitchName, '으로/로')} 바꿀까요?`
            : `지금 집중을 취소하고 ‘${nextSwitchName}’${josa(nextSwitchName, '으로/로')} 바꿀까요?`}
        </Txt>
        <Button
          label={switchWillSave ? '기록하고 바꾸기' : (pending.autoStart ? '바꾸고 시작' : '집중할 일 바꾸기')}
          icon="play"
          onPress={onConfirm}
        />
        <Button label="현재 집중 유지" kind="secondary" onPress={onClose} />
      </View>
    </Sheet>
  );
}

function PendingTaskCompleteSheet({
  pending,
  onKeepFree,
  onSwitchOther,
  onFinishBoth,
}: {
  pending: PendingTaskComplete;
  onKeepFree: () => void;
  onSwitchOther: () => void;
  onFinishBoth: () => void;
}) {
  const { netSeconds } = useFocusClock();
  return (
    <Sheet visible onClose={onKeepFree} title="할 일을 완료했어요">
      <View style={{ gap: space.sm }}>
        <Txt tone="muted" style={{ marginBottom: space.xs }}>
          {`‘${pending.title}’ 완료 · ${formatMinutes(netSeconds)} 집중 중`}
        </Txt>
        <Button
          label="다른 할 일로 계속 집중"
          icon="link"
          onPress={onSwitchOther}
        />
        <Button
          label="집중도 함께 완료"
          kind="secondary"
          icon="check"
          onPress={onFinishBoth}
        />
        <Button label="자유 집중으로 계속" kind="ghost" onPress={onKeepFree} />
      </View>
    </Sheet>
  );
}

function pauseOwnedSession(sessionId: string, at: number, fallback: FocusSessionMod) {
  if (!ownsSession(sessionId) || fallback.id !== sessionId) return false;
  const current = getSessionModSnapshot();
  const mod = current.id === sessionId ? current : fallback;
  if (mod.pausedAt !== null) return false;
  void cancelAlert('focus');
  void cancelAlert('rest');
  setFocusSessionMod({ ...mod, pausedAt: at });
  emitFocusClock(at);
  return true;
}

export function FocusRuntimeProvider({ children }: { children: ReactNode }) {
  const { data: sessions } = useFocusSessions();
  const { data: habits } = useHabits();
  const habitActions = useHabitActions();
  const { data: tasksData, isError: tasksFailed } = useTasks();
  const tasksLoaded = tasksData !== undefined;
  const { byId } = useTaskIndex();
  const actions = useFocusActions();
  const { complete } = useTaskFlow();
  useFinishLateDone(tasksData, complete);
  const savedPrefs = useFocusPrefs();
  const sessionMod = useFocusSessionMod();
  const personalPrefs = usePersonalPrefs();
  const rest = restStore.useValue();
  const meta = metaStore.useValue();
  const pomos = taskPomos.useValue();
  const pomosReady = taskPomos.useHydrated();
  const metaReady = metaStore.useHydrated() && pomosReady;
  const restoring = useIsRestoring();
  const runReady = taskRun.useHydrated();
  const savedRun = taskRun.useValue();
  const kinds = useKindProjection(tasksData, tasksFailed);

  const [target, setTargetState] = useState<FocusTarget>(null);
  const [chosenMode, setChosenMode] = useState<TargetMode | null>(null);
  // The mode of the chosen task or habit counts for it alone: the owner's own mode stays saved and comes back after it.
  const targetMode = targetModeFor(chosenMode, target?.id, savedPrefs.mode);
  const prefs = useMemo(() => (targetMode ? { ...savedPrefs, mode: targetMode } : savedPrefs), [savedPrefs, targetMode]);
  const setTargetMode = useCallback((id: string, mode: FocusMode | null) => {
    setChosenMode(mode ? { id, mode, saved: savedPrefs.mode } : null);
  }, [savedPrefs.mode]);
  const [durationOverride, setDurationOverrideState] = useState<number | null>(null);
  const [planSkipped, setPlanSkipped] = useState<string | null>(null);
  const setCount = focusSetCount.useValue();
  const setCountReady = focusSetCount.useHydrated();
  const [openSets, setOpenSets] = useState<OpenSets | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<PendingSwitch | null>(null);
  const [pendingTaskComplete, setPendingTaskComplete] = useState<PendingTaskComplete | null>(null);
  const [pickTargetPending, setPickTargetPending] = useState(false);
  const [listenerAsked, setListenerAsked] = useState(false);
  const finishedRef = useRef(new Set<string>());
  const handledTaskCompletionsRef = useRef(new Set<string>());
  const pendingStartMetaRef = useRef<{
    mode: FocusMode;
    prefs: FocusPrefs;
    remainingRounds?: number;
    totalRounds?: number;
  } | null>(null);
  const lastLinkedTitleRef = useRef<{ id: string; title: string } | null>(null);

  const timeZone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(personalPrefs.dayStartHour, timeZone);

  const running = useMemo(
    () => sessions?.find((session) => session.status === 'running') ?? null,
    [sessions],
  );
  const activeMod = useMemo<FocusSessionMod>(
    () => (running && sessionMod.id === running.id ? sessionMod : { ...EMPTY_SESSION_MOD, id: running?.id ?? '' }),
    [running, sessionMod],
  );
  const isPaused = !!running && activeMod.pausedAt !== null;
  const isRunningStopwatch = !!running && running.planned_seconds === STOPWATCH_MAX_SECONDS;
  const breakEndsAt = rest?.endsAt ?? null;
  const onBreak = !running && breakEndsAt !== null;
  const onLongBreak = onBreak && rest?.long === true;
  const isActive = !!running || onBreak;
  const ticking = (!!running && !isPaused) || onBreak;

  // Hydrate target from a persisted break on cold start so the UI shows what the next round is attached to.
  const restHydrationKey = rest ? (rest.nextSessionId ?? String(rest.endsAt)) : null;
  const [hydratedRestKey, setHydratedRestKey] = useState<string | null>(null);
  if (!running && rest && restHydrationKey && hydratedRestKey !== restHydrationKey) {
    setHydratedRestKey(restHydrationKey);
    if (rest.taskId) setTargetState({ kind: 'task', id: rest.taskId });
    else if (rest.habitId) setTargetState({ kind: 'habit', id: rest.habitId });
  }

  // Keep `rest.nextFocusMinutes` aligned when Pomodoro default duration changes during a break without an override.
  const prevFocusMinutesRef = useRef(prefs.focusMinutes);
  useEffect(() => {
    if (prevFocusMinutesRef.current === prefs.focusMinutes) return;
    prevFocusMinutesRef.current = prefs.focusMinutes;
    if (onBreak && durationOverride === null) {
      // The next set of a plan keeps the plan's own length.
      restStore.set((prev) => (prev && !holdsPlan(prev) ? { ...prev, nextFocusMinutes: prefs.focusMinutes } : prev));
    }
  }, [onBreak, durationOverride, prefs.focusMinutes]);

  // Another device's round of a planned task, seen before its details arrive: the plan and the records give them again.
  const recovered = useMemo(() => {
    if (!running?.task_id || !metaReady || meta.active?.id === running.id) return undefined;
    const plan = pomos[running.task_id];
    if (!plan || running.planned_seconds !== plan.focus * 60 || (meta.modes[running.id] ?? 'pomodoro') !== 'pomodoro') return undefined;
    return {
      prefs: { ...prefs, mode: 'pomodoro' as const, shortBreakMinutes: plan.rest, ...noLongBreak },
      // Sets begun before midnight belong to the same pass, as on the device that counts them.
      remainingRounds: plan.rounds - roundsToday(plan, running.task_id, sessions ?? [], chainStart(running, sessions ?? [])),
      totalRounds: plan.rounds,
    };
    // `meta.cut`: a set left for another task, here or elsewhere, is not one of the finished ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, metaReady, meta.active?.id, meta.modes, meta.cut, pomos, prefs, sessions]);

  const activeSessionPrefs = useMemo<FocusPrefs>(() => {
    if (!running) return prefs;
    if (meta.active?.id === running.id) return meta.active.prefs;
    if (recovered) return recovered.prefs;
    if (isRunningStopwatch) return { ...prefs, mode: 'stopwatch' };
    const storedMode = meta.modes[running.id];
    if (storedMode) return { ...prefs, mode: storedMode };
    return prefs;
  }, [running, meta.active, meta.modes, recovered, isRunningStopwatch, prefs]);

  const planned = !running && target?.kind === 'task' && durationOverride === null && planSkipped !== target.id
    && !kinds.checks.has(target.id) ? pomos[target.id] : undefined;
  const plan = useMemo(() => (planned && target ? { ...planned, done: roundsToday(planned, target.id, sessions ?? []) } : null),
    // `todayKey`: a new day starts the plan over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [planned, target, sessions, todayKey, meta.cut]);
  const skipPlan = useCallback(() => setPlanSkipped(target?.id ?? null), [target]);

  const activeMode: FocusMode = running ? activeSessionPrefs.mode : plan ? 'pomodoro' : prefs.mode;

  // Bind the running session's ID to its mode/prefs right after creation so restarts & Pomodoro counts stay accurate.
  useEffect(() => {
    if (!running || !metaReady || finishedRef.current.has(running.id)) return;
    if (meta.active?.id === running.id) return;
    const pending = pendingStartMetaRef.current;
    if (pending) {
      pendingStartMetaRef.current = null;
      recordSessionMeta(running.id, pending.mode, pending.prefs, {
        remainingRounds: pending.remainingRounds,
        totalRounds: pending.totalRounds,
      });
      return;
    }
    if (recovered) {
      recordSessionMeta(running.id, 'pomodoro', recovered.prefs, recovered);
      return;
    }
    const inferredMode: FocusMode = running.planned_seconds === STOPWATCH_MAX_SECONDS
      ? 'stopwatch'
      : (meta.modes[running.id] ?? prefs.mode);
    recordSessionMeta(running.id, inferredMode, { ...prefs, mode: inferredMode });
  }, [running, metaReady, meta.active?.id, meta.modes, prefs, recovered]);

  const activeMetaOverride = running && meta.active?.id === running.id ? meta.active.targetOverride : undefined;
  const activeTarget = useMemo<FocusTarget>(() => {
    if (running) {
      if (activeMetaOverride) return activeMetaOverride.target;
      if (running.task_id) return { kind: 'task', id: running.task_id };
      if (running.habit_id) return { kind: 'habit', id: running.habit_id };
      return null;
    }
    return target;
  }, [running, activeMetaOverride, target]);

  const activePendingSwitch = running && pendingSwitch?.forSessionId === running.id ? pendingSwitch : null;
  const activePendingTaskComplete = running && pendingTaskComplete?.sessionId === running.id ? pendingTaskComplete : null;

  const effectiveMinutes = plan ? plan.focus : prefs.mode === 'stopwatch'
    ? 0
    : (durationOverride ?? (prefs.mode === 'pomodoro' ? prefs.focusMinutes : prefs.timerMinutes));

  const day = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);

  const { todayStats, pomodoroRoundsToday } = useMemo(() => {
    const list = sessions ?? [];
    const { startMs, endMs } = logicalDateRangeBoundsMs(day, day, timeZone, personalPrefs.dayStartHour);
    let count = 0;
    let seconds = 0;
    let pomoCount = 0;
    for (const session of list) {
      if (session.status !== 'completed' || !session.ended_at) continue;
      const startedMs = Date.parse(session.started_at);
      if (!Number.isFinite(startedMs) || startedMs < startMs || startedMs > endMs) continue;
      const sessionDay = logicalToday(timeZone, personalPrefs.dayStartHour, Temporal.Instant.fromEpochMilliseconds(startedMs));
      if (!sessionDay.equals(day)) continue;
      count += 1;
      seconds += Math.max(0, (Date.parse(session.ended_at) - startedMs) / 1000);
      if (isMeditation(session.id)) continue;
      if (session.planned_seconds !== STOPWATCH_MAX_SECONDS) {
        const recordedMode = meta.modes[session.id];
        if (recordedMode ? recordedMode === 'pomodoro' : session.planned_seconds === prefs.focusMinutes * 60) {
          pomoCount += 1;
        }
      }
    }
    return {
      todayStats: { count, seconds },
      pomodoroRoundsToday: pomoCount,
    };
  }, [sessions, timeZone, personalPrefs.dayStartHour, day, meta.modes, prefs.focusMinutes]);

  useGuardChoices(running ? activeTarget
    : rest?.taskId ? { kind: 'task', id: rest.taskId } : rest?.habitId ? { kind: 'habit', id: rest.habitId } : null);
  const roundsLeft = running ? (meta.active?.id === running.id ? meta.active : recovered)?.remainingRounds : undefined;
  // Its task was made 체크만, or is gone (deleted or done), during the set: nothing starts after it (`beginRest`), so no
  // break is due and none is announced. An undo in the same set brings it back.
  const endsWithSet = !!running && activeTarget?.kind === 'task'
    && (kinds.checks.has(activeTarget.id) || (tasksLoaded && !byId.has(activeTarget.id)));
  // Between two tasks of a run there is no break; between the sets of one task's plan there is.
  const isFinalFiniteRound = !!running && (endsWithSet || (roundsLeft === undefined ? savedRun?.session === running.id : roundsLeft === 1));
  const earnedBreak = useMemo(() => nextBreak(activeSessionPrefs, pomodoroRoundsToday, isFinalFiniteRound),
    [isFinalFiniteRound, activeSessionPrefs, pomodoroRoundsToday]);
  const autoNextFocus = running ? activeSessionPrefs.autoNextFocus : rest?.autoNextFocus !== false;
  const appointmentSchedule = useMemo(() => {
    if (!savedRun?.session || savedRun.date !== todayKey || !tasksLoaded) return null;
    const step = savedRun.steps[savedRun.index];
    if (kinds.checks.has(step.id)) return null;
    // The task run has no inter-step rest. A future owned rest must explicitly reserve its next session ID.
    const from = running
      ? (savedRun.session === running.id && running.task_id === step.id
        && activeTarget?.kind === 'task' && activeTarget.id === step.id ? Date.parse(running.started_at) : null)
      : rest?.nextSessionId === savedRun.session && rest.taskId === step.id ? rest.endsAt - rest.seconds * 1000 : null;
    if (from === null) return null;
    const start = logicalDayStart(day, timeZone, personalPrefs.dayStartHour).epochMilliseconds;
    const end = logicalDayStart(day.add({ days: 1 }), timeZone, personalPrefs.dayStartHour).epochMilliseconds;
    return { from, start, end, run: savedRun, session: savedRun.session,
      byId, checks: kinds.checks, dayStartHour: personalPrefs.dayStartHour };
  }, [savedRun, todayKey, kinds, tasksLoaded, running, activeTarget, rest, day, timeZone, personalPrefs.dayStartHour, byId]);
  // An appointment of the run may park its task before all the sets are done.
  const appointed = useMemo(() => !!appointmentSchedule && !!nextAppointment(dayAppointments(appointmentSchedule.byId.values(),
    appointmentSchedule.checks, appointmentSchedule.start, appointmentSchedule.end, appointmentSchedule.from, appointmentSchedule.dayStartHour),
  appointmentSchedule.run, appointmentSchedule.from), [appointmentSchedule]);
  // The round after the break is known. A task run decides its next task only then, and another task's plan its own sets.
  const nextKnown = running
    ? (savedRun?.session !== running.id || (roundsLeft !== undefined && !appointed))
      && !(activeTarget?.kind === 'task' && activeTarget.id !== running.task_id && !!pomos[activeTarget.id])
    : savedRun?.session !== rest?.nextSessionId || (rest?.remainingRounds !== undefined && !appointed);
  // For a widget's +5분 while the app is closed (`extend.ts`).
  useEffect(() => {
    if (!running || meta.active?.id !== running.id) return;
    const done = nextKnown ? pomodoroRoundsToday : undefined;
    if (meta.active.done !== done) metaStore.set(prev => (prev.active?.id === running.id ? { ...prev, active: { ...prev.active, done } } : prev));
  }, [running, meta.active, nextKnown, pomodoroRoundsToday]);
  // What Android goes on to show by itself.
  const following = useMemo<FollowingStep[]>(() => {
    if (running) {
      if (activeMode !== 'pomodoro' || activeMod.pausedAt !== null || endsWithSet || !earnedBreak) return [];
      const end = Date.parse(running.started_at) + activeMod.pausedMs + (running.planned_seconds + activeMod.extraSeconds) * 1000;
      return stepsAfter({
        id: running.id, prefs: activeSessionPrefs, done: pomodoroRoundsToday, left: roundsLeft,
        seconds: (clampDurationMinutes(Math.round(running.planned_seconds / 60)) ?? activeSessionPrefs.focusMinutes) * 60,
        breakOnly: !nextKnown,
      }, end);
    }
    if (!rest?.nextSessionId || rest.autoNextFocus === false) return [];
    return roundAfterBreak({
      id: rest.nextSessionId, done: pomodoroRoundsToday, left: rest.remainingRounds, seconds: (rest.nextFocusMinutes ?? prefs.focusMinutes) * 60,
      prefs: { ...prefs, mode: 'pomodoro', autoNextFocus: true, shortBreakMinutes: rest.shortBreakMinutes ?? prefs.shortBreakMinutes,
        ...(holdsPlan(rest) ? noLongBreak : {}) },
      breakOnly: !nextKnown,
    }, rest.endsAt);
  }, [running, rest, activeMode, activeMod, endsWithSet, earnedBreak, activeSessionPrefs, pomodoroRoundsToday, roundsLeft, nextKnown, prefs]);
  const until = useMemo(() => guardDeadline(running, activeMode, activeMod,
    earnedBreak, rest), [running, activeMode, activeMod, earnedBreak, rest]);
  const sessionsLoaded = sessions !== undefined;
  useEffect(() => {
    if (sessionsLoaded || until > 0) guard?.setFocusUntil(until);
  }, [sessionsLoaded, until]);
  // Only for a sign-out. Swiping the app away also takes the screens down while the session goes on.
  useEffect(() => () => { if (!claimedAccountId()) guard?.setFocusUntil(0); }, []);

  // The focus-only Do Not Disturb of earlier versions is no longer driven from here; anything it had turned on ends
  // at the deadline it was given (its own alarm). Do Not Disturb now belongs to the one controller for focus and runs.
  useEffect(() => {
    guard?.setQuietMode?.(personalPrefs.focusQuiet);
  }, [personalPrefs.focusQuiet]);
  // The same switch decides a paused routine run's notifications, which Android handles without this app.
  useEffect(() => {
    guard?.setQuietBreaks?.(personalPrefs.focusQuietBreaks);
  }, [personalPrefs.focusQuietBreaks]);
  // 집중 · 루틴 중 알림 follows the focus stretch (every mode), or with 휴식 · 일시정지 중에도 숨기기 the whole session.
  // Android keeps the deadline, so notifications are never left quiet because this timer is asleep.
  const quietUntil = useMemo(() => quietDeadline(personalPrefs.focusQuiet !== 'off', personalPrefs.focusQuietBreaks, running,
    activeMod, isRunningStopwatch, earnedBreak, rest),
  [personalPrefs.focusQuiet, personalPrefs.focusQuietBreaks, running, activeMod, isRunningStopwatch, earnedBreak, rest]);
  useEffect(() => {
    if (sessionsLoaded || quietUntil > 0) guard?.setFocusQuietUntil?.(quietUntil);
  }, [sessionsLoaded, quietUntil]);
  useEffect(() => () => { if (!claimedAccountId()) guard?.setFocusQuietUntil?.(0); }, []);

  useEffect(() => {
    FocusLiveNotification?.setOverlayEnabled?.(personalPrefs.focusOverlay);
  }, [personalPrefs.focusOverlay]);
  const chimeJson = useMemo(() => {
    if (personalPrefs.focusSound !== 'earphones') return '[]';
    // Android drops the moments already behind, so none are filtered out here.
    return JSON.stringify(chimeTimes(running, activeMode, activeMod, earnedBreak, rest, 0));
  }, [personalPrefs.focusSound, running, activeMode, activeMod, earnedBreak, rest]);
  useEffect(() => {
    if (sessionsLoaded || chimeJson !== '[]') FocusLiveNotification?.setChimes?.(chimeJson);
  }, [sessionsLoaded, chimeJson]);

  const breakBannerJson = useMemo(() => {
    return JSON.stringify(
      breakBannerSchedule(
        running,
        activeMode,
        activeMod,
        earnedBreak,
        rest,
        0,
        { autoNextFocus: activeSessionPrefs.autoNextFocus, isFinalFiniteRound: Boolean(isFinalFiniteRound) },
      ),
    );
  }, [running, isFinalFiniteRound, activeMode, activeMod, earnedBreak, rest, activeSessionPrefs.autoNextFocus]);
  useEffect(() => {
    if (sessionsLoaded || breakBannerJson !== '[]') {
      try { FocusLiveNotification?.setBreakBanners?.(breakBannerJson); } catch { /* Older APK without break banners. */ }
    }
  }, [sessionsLoaded, breakBannerJson]);

  const nameOf = useCallback(
    (session: Pick<FocusSession, 'task_id' | 'habit_id'>) => (session.task_id
      ? byId.get(session.task_id)?.title
      : session.habit_id
        ? habits?.find((habit) => habit.id === session.habit_id)?.name
        : undefined),
    [byId, habits],
  );

  const targetName = activeTarget
    ? nameOf({
      task_id: activeTarget.kind === 'task' ? activeTarget.id : null,
      habit_id: activeTarget.kind === 'habit' ? activeTarget.id : null,
    })
    : undefined;

  const linkedTaskId = running
    ? (activeTarget?.kind === 'task' ? activeTarget.id : null)
    : (rest?.taskId ?? null);
  const linkedSince = running
    ? (activeMetaOverride?.linkedAt ?? running.started_at)
    : (rest?.sessionStartedAt ?? (rest ? new Date(rest.endsAt - rest.seconds * 1000).toISOString() : undefined));

  // Snapshot the active linked task's title before optimistic completion removes it from `byId`.
  useEffect(() => {
    if (!linkedTaskId) return;
    const title = byId.get(linkedTaskId)?.title;
    if (title) lastLinkedTitleRef.current = { id: linkedTaskId, title };
  }, [linkedTaskId, byId]);

  const endRest = useCallback(() => {
    setOpenSets(heldSets(restStore.get()));
    restStore.set(null);
    void cancelAlert('rest');
  }, []);

  const clearPickTargetPending = useCallback(() => {
    setPickTargetPending(false);
  }, []);

  const logHabitFromFocus = useCallback(async (habit: Habit, at = Date.now()) => {
    const date = logicalToday(habit.timezone, personalPrefs.dayStartHour, Temporal.Instant.fromEpochMilliseconds(at)).toString();
    const resolvedLogs = await loadHabitHistory(habit.id, date) ?? requireHabitHistory(habit.id, date);
    if (!resolvedLogs) return;
    const todayCount = logsByDate(resolvedLogs).get(date)?.count ?? 0;
    const progress = periodProgress(habit, resolvedLogs, date, getPersonalPrefs().startOfWeek);
    const next = nextCheckIn(habit, todayCount, progress);
    if (next.status === null) {
      showToast(`‘${habit.name}’${josa(habit.name, '은/는')} 이미 오늘 목표를 달성했어요.`, { why: 'blocked' });
      return;
    }
    if (next.reaches) haptic.success();
    else haptic.light();
    habitActions.setLog({ habitId: habit.id, date, status: next.status, count: next.count });
    showToast(checkInMessage(habit, progress, next.count), { why: 'background' });
  }, [habitActions, personalPrefs.dayStartHour]);

  const finishToastOptions = useCallback((session: Pick<FocusSession, 'task_id' | 'habit_id'>) => {
    if (session.task_id) {
      const task = byId.get(session.task_id);
      if (task) return { actionLabel: '할 일 완료', onAction: () => complete(task) };
    }
    if (session.habit_id) {
      const habit = habits?.find((item) => item.id === session.habit_id);
      if (habit) return { actionLabel: '습관 기록', onAction: () => { void logHabitFromFocus(habit); } };
    }
    return {};
  }, [byId, complete, habits, logHabitFromFocus]);

  const scheduleRunningAlert = useCallback((remainingSec: number, plannedSec: number, runPrefs: FocusPrefs, roundsBefore: number, sessionId?: string) => {
    if (runPrefs.mode === 'stopwatch' || remainingSec <= 1) return;
    const active = metaStore.get().active;
    const left = active?.id === sessionId ? active?.remainingRounds : undefined;
    const earned = sessionId && (endsWithSet || (left === undefined ? ownsSession(sessionId) : left === 1))
      ? null : nextBreak(runPrefs, roundsBefore);
    const alertBody = earned
      ? (earned.long ? `긴 휴식이에요. ${earned.minutes}분 쉬어 가세요.` : `${earned.minutes}분 쉬어 가세요.`)
      : '설정한 타이머가 끝났어요.';
    const endsAt = Date.now() + remainingSec * 1000;
    void scheduleAlert('focus', endsAt, focusDoneTitle(runPrefs.mode, plannedSec), alertBody);
    // The JS tick that starts the break does not run while the phone is locked, so its end is announced now too.
    if (earned) void scheduleRestAlert(endsAt + earned.seconds * 1000, earned.long, runPrefs.autoNextFocus);
    else void cancelAlert('rest');
  }, [endsWithSet]);

  const setTarget = useCallback((next: FocusTarget) => {
    setTargetState(next);
    setPlanSkipped(null);
    if (running) {
      metaStore.set((prev) => {
        const baseActive = prev.active?.id === running.id
          ? prev.active
          : { id: running.id, mode: activeMode, prefs: activeSessionPrefs,
            ...(recovered ? { remainingRounds: recovered.remainingRounds, totalRounds: recovered.totalRounds } : {}) };
        const prevOverride = baseActive.targetOverride;
        const sameTask = next?.kind === 'task' && prevOverride?.target?.kind === 'task' && prevOverride.target.id === next.id;
        const linkedAt = sameTask && prevOverride ? prevOverride.linkedAt : new Date().toISOString();
        return {
          ...prev,
          active: {
            ...baseActive,
            targetOverride: { target: next, linkedAt },
          },
        };
      });
      return;
    }
    if (!next) setDurationOverrideState(null);
    restStore.set((prev) => {
      if (!prev) return prev;
      const { taskId: _taskId, habitId: _habitId, sessionStartedAt: _startedAt, ...kept } = prev;
      const same = next ? (next.kind === 'task' ? prev.taskId : prev.habitId) === next.id : !prev.taskId && !prev.habitId;
      // A task with a plan of its own brings its sets. Anything else keeps the count, so a finite chain stays finite.
      const own = !same && next?.kind === 'task' ? taskPomos.get()[next.id] : undefined;
      // With a count chosen, a habit's own sets come before it here too.
      const sets = !same && next?.kind === 'habit' && focusSetCount.get() !== null ? habitSets(habits?.find(h => h.id === next.id)) : null;
      const base = own && next ? { ...kept, ...planSets(own, next.id, queryClient.getQueryData<FocusSession[]>(keys.focus) ?? []) }
        : sets ? { ...kept, remainingRounds: sets.left, totalRounds: sets.total } : kept;
      if (next?.kind === 'task') {
        const sessionStartedAt = prev.taskId === next.id && prev.sessionStartedAt
          ? prev.sessionStartedAt
          : new Date().toISOString();
        return { ...base, taskId: next.id, sessionStartedAt };
      }
      if (next?.kind === 'habit') return { ...base, habitId: next.id };
      return base;
    });
  }, [running, activeMode, activeSessionPrefs, habits, recovered]);

  const setDurationOverride = useCallback((minutes: number | null) => {
    const clamped = clampDurationMinutes(minutes);
    setDurationOverrideState(clamped);
    if (!running) {
      restStore.set((prev) => (!prev || (clamped === null && holdsPlan(prev)) ? prev
        : { ...prev, nextFocusMinutes: clamped ?? prefs.focusMinutes }));
    }
  }, [running, prefs.focusMinutes]);

  function validTaskTarget(id: string) {
    const live = liveKinds();
    if (!live.kinds.has(id)) refreshKinds();
    return eligibleTaskTarget(id, queryClient.getQueryData<Task[]>(keys.tasks), live.focusable, isTaskHidden);
  }

  const start = useCallback((asked?: {
    target?: FocusTarget;
    minutes?: number | null;
    mode?: FocusMode;
    shortBreakMinutes?: number | null;
    targetRounds?: number | null;
    totalRounds?: number | null;
    sessionId?: string;
    roundsBefore?: number;
    /** It began then, while the app slept. */
    startedAt?: number;
    /** The place in the count of the set just left for this one. */
    held?: OpenSets | null;
  }) => {
    if (blockMeditation()) return false;
    let override = asked;
    let planned = false;
    const useTarget = override && 'target' in override ? (override.target ?? null) : target;
    // Direct starts (Focus tab, suggestions) follow the same task rules as startFor. Habit starts are unchanged.
    if (useTarget?.kind === 'task') {
      if (!validTaskTarget(useTarget.id)) return false;
      if (isRoutineRunActive() || habitModalOpen()) {
        showToast(runCopy.routine, { why: 'blocked' });
        return false;
      }
      // A bare start (집중 탭, keyboard) of the plan a run waits at goes through the run, as a tap on its row does.
      // Any other mode or length on the screen is what the owner chose, and starts as shown.
      if (claimRunTap(useTarget.id, !asked && !!plan)) return !asked && hasUnpublishedStart(queryClient.getQueryData<FocusSession[]>(keys.focus) ?? []);
    }
    // A second tap can arrive before React Query publishes the optimistic session.
    // An explicit switch/advance already finished its old session synchronously.
    const cached = startableSessions(queryClient.getQueryState<FocusSession[]>(keys.focus), restoring);
    if (!cached || cached.some(s => s.status === 'running' && !finishedRef.current.has(s.id))
      || hasUnpublishedStart(cached)) {
      showToast(cached ? runCopy.busy : runCopy.loading, { why: 'blocked' });
      return false;
    }
    // Another device already began, or finished, the set this break was for. Its record must not be started again.
    if (override?.sessionId && cached.some(s => s.id === override?.sessionId)) return false;
    if (useTarget?.kind === 'task') {
      if (!metaReady) {
        showToast(runCopy.loading, { why: 'blocked' });
        return false;
      }
      // One place fills in a task's plan, so every start (row, 집중 탭, keyboard, run, 에일리) gets the same sets.
      const length = override && 'minutes' in override ? override.minutes : durationOverride;
      const bare = (length ?? null) === null && (override?.targetRounds ?? null) === null
        && (override ? override.mode !== 'timer' && override.mode !== 'stopwatch' : planSkipped !== useTarget.id);
      const own = taskPomos.get()[useTarget.id];
      const resting = restStore.get();
      const next = resting?.taskId === useTarget.id && !cached.some(s => s.id === resting.nextSessionId) ? resting.nextSessionId : undefined;
      // The plan was removed in the run's break: the set it waits for is still the one the break holds.
      const sets = own ? planSets(own, useTarget.id, cached) : next && ownsSession(next) && resting?.remainingRounds ? resting : undefined;
      if (bare && sets) {
        override = {
          ...override, target: useTarget, mode: 'pomodoro', minutes: sets.nextFocusMinutes, shortBreakMinutes: sets.shortBreakMinutes,
          targetRounds: sets.remainingRounds, totalRounds: sets.totalRounds,
          // Cutting the break short starts the set it was waiting for, so a run or another device still knows it.
          sessionId: override?.sessionId ?? next,
        };
        planned = true;
      }
    }
    const useMode = override?.mode ?? (asked && 'target' in asked ? savedPrefs : prefs).mode;
    // The count chosen on this phone goes with the owner's plain starts, 에일리's too.
    const counted = useMode === 'pomodoro' && takesCount(override);
    if (counted && !setCountReady) {
      showToast(runCopy.loading, { why: 'blocked' });
      return false;
    }
    const rounds = (counted && setsForStart(focusSetCount.get(), restStore.get(), asked?.held ?? openSets, todayKey,
      useTarget?.kind === 'habit' ? habitSets(habits?.find(h => h.id === useTarget.id)) : null)) || override;
    haptic.medium();
    endRest();
    setOpenSets(null);
    // Started with its plan after all, so its next sets follow the plan too.
    if (planned) setPlanSkipped(null);
    setFocusSessionMod(EMPTY_SESSION_MOD);
    const isStopwatch = useMode === 'stopwatch';
    if (isStopwatch) setDurationOverrideState(null);
    const useMinutes = isStopwatch
      ? null
      : (override && 'minutes' in override ? clampDurationMinutes(override.minutes) : durationOverride);
    const mins = useMinutes ?? (useMode === 'pomodoro' ? prefs.focusMinutes : prefs.timerMinutes);
    const seconds = isStopwatch ? STOPWATCH_MAX_SECONDS : mins * 60;
    const customShortBreak = typeof override?.shortBreakMinutes === 'number'
      && Number.isFinite(override.shortBreakMinutes)
      && override.shortBreakMinutes >= FOCUS_LIMITS.shortBreak.min
      ? clampInt(override.shortBreakMinutes, FOCUS_LIMITS.shortBreak.min, FOCUS_LIMITS.shortBreak.max, prefs.shortBreakMinutes)
      : null;
    const runPrefs: FocusPrefs = {
      ...prefs,
      mode: useMode,
      ...(customShortBreak !== null ? { shortBreakMinutes: customShortBreak } : {}),
      // The next set of a count chosen instead of the plan keeps the long break.
      ...(useTarget?.kind === 'task' && override?.targetRounds && (planned || planSkipped !== useTarget.id)
        && followsPlan(taskPomos.get()[useTarget.id], override) ? noLongBreak : {}),
    };
    const remainingRounds = useMode === 'pomodoro'
      && typeof rounds?.targetRounds === 'number'
      && Number.isFinite(rounds.targetRounds)
      && rounds.targetRounds >= 1
      ? Math.floor(rounds.targetRounds)
      : undefined;
    const totalRounds = remainingRounds !== undefined
      ? (typeof rounds?.totalRounds === 'number' && Number.isFinite(rounds.totalRounds) && rounds.totalRounds >= remainingRounds
        ? Math.floor(rounds.totalRounds)
        : remainingRounds)
      : undefined;
    pendingStartMetaRef.current = {
      mode: useMode,
      prefs: runPrefs,
      ...(remainingRounds !== undefined ? { remainingRounds } : {}),
      ...(totalRounds !== undefined ? { totalRounds } : {}),
    };
    const roundsBefore = override?.roundsBefore ?? pomodoroRoundsToday;
    if (!isStopwatch) {
      // Final round of a finite Pomodoro habit earns no trailing rest alert.
      scheduleRunningAlert(
        seconds - (override?.startedAt === undefined ? 0 : (Date.now() - override.startedAt) / 1000),
        seconds,
        remainingRounds === 1 ? { ...runPrefs, mode: 'timer' } : runPrefs,
        roundsBefore,
      );
    }
    actions.start({
      id: override?.sessionId,
      ...(override?.startedAt === undefined ? {} : { started_at: new Date(override.startedAt).toISOString() }),
      planned_seconds: seconds,
      ...(useTarget?.kind === 'task' ? { task_id: useTarget.id } : useTarget?.kind === 'habit' ? { habit_id: useTarget.id } : {}),
    });
    emitFocusClock(Date.now());
    // Without the phone's permission the setting does nothing, so say so once instead of failing silently.
    const quiet = personalPrefs.focusQuiet;
    const listening = guard?.listenerEnabled?.() ?? false;
    if (quiet !== 'off' && guard?.openListenerSettings && !dndAccessAsked && !listening && !(quiet === 'dnd' && dnd?.hasAccess())) {
      dndAccessAsked = true;
      if (quiet === 'dnd') {
        showToast('방해 금지 권한을 허용하면 집중 중에 자동으로 켜져요.', {
          actionLabel: '허용',
          onAction: () => {
            try { dnd?.openAccessSettings(); } catch { /* The same button is in 집중 설정. */ }
          },
        });
      } else {
        // What happens to the notifications is too long for a toast beside the task list, so a sheet says it all first.
        showToast('알림을 치워 두려면 권한이 필요해요.', { actionLabel: '알아보기', onAction: () => setListenerAsked(true) });
      }
    }
    return true;
  }, [actions, durationOverride, endRest, habits, openSets, personalPrefs.focusQuiet, plan, planSkipped, pomodoroRoundsToday, metaReady, prefs, restoring, savedPrefs, scheduleRunningAlert, setCountReady, target, todayKey]);
  // The owner's own starts. Breaks ending and rounds caught up later call `start`, which opens no app.
  const startByHand = useOpenAppOnStart(start, target, running);

  /** Starts the break earned by a round that ended at `from` (the round's own end, not when the app noticed it). */
  const beginRest = useCallback((
    runPrefs: FocusPrefs,
    roundsBefore: number,
    from: number,
    session: FocusSession,
    effectiveTarget?: FocusTarget,
    roundsMeta?: { remainingRounds?: number; totalRounds?: number },
  ): RestOutcome => {
    const taskId = effectiveTarget === undefined ? session.task_id : effectiveTarget?.kind === 'task' ? effectiveTarget.id : null;
    if (taskId && liveKinds().checks.has(taskId)) return 'skipped';
    if (ownsSession(session.id)) {
      if (!roundsMeta?.remainingRounds) return 'skipped';
      // The run stays on this task until its last set, whether the break below happens or is already over.
      taskRun.set((run) => (run?.session === session.id ? reserve(run, session.id) : run));
    }
    const earned = nextBreak(runPrefs, roundsBefore);
    if (!earned) return 'none';
    const endsAt = from + earned.seconds * 1000;
    // Both devices finishing the same break must enqueue the same next round.
    const nextSessionId = nextRoundId(session.id);
    const nextTarget: FocusTarget = effectiveTarget !== undefined
      ? effectiveTarget
      : session.task_id
        ? { kind: 'task', id: session.task_id }
        : session.habit_id
          ? { kind: 'habit', id: session.habit_id }
          : null;
    // Switched during the round to a task with a plan of its own: its next round follows that plan.
    const own = nextTarget?.kind === 'task' && nextTarget.id !== session.task_id ? taskPomos.get()[nextTarget.id] : undefined;
    const sets = own && nextTarget ? planSets(own, nextTarget.id, queryClient.getQueryData<FocusSession[]>(keys.focus) ?? []) : {
      nextFocusMinutes: clampDurationMinutes(Math.round(session.planned_seconds / 60)) ?? runPrefs.focusMinutes,
      shortBreakMinutes: runPrefs.shortBreakMinutes,
      ...(roundsMeta?.remainingRounds !== undefined ? { remainingRounds: roundsMeta.remainingRounds } : {}),
      ...(roundsMeta?.totalRounds !== undefined ? { totalRounds: roundsMeta.totalRounds } : {}),
    };
    const taskMissing = nextTarget?.kind === 'task' && tasksLoaded && !byId.has(nextTarget.id);
    const resolvedTarget = taskMissing ? null : nextTarget;
    const nowMs = Date.now();
    // If the round and its break both ended shortly before waking up (within 30 min), auto-continue into next focus.
    // One that Android has begun meanwhile goes on from there, as it was shown.
    const begun = followed(nextSessionId, from);
    if (begun || endsAt <= nowMs) {
      if (runPrefs.autoNextFocus && !taskMissing && (begun || nowMs - endsAt <= REST_EXPIRED_GRACE_MS)) {
        return start({
          ...(begun ? { startedAt: begun } : {}),
          mode: 'pomodoro',
          target: resolvedTarget,
          minutes: sets.nextFocusMinutes,
          shortBreakMinutes: sets.shortBreakMinutes,
          targetRounds: sets.remainingRounds ?? null,
          totalRounds: sets.totalRounds ?? null,
          sessionId: nextSessionId,
          roundsBefore: roundsBefore + 1,
        }) ? 'restarted' : 'skipped';
      }
      setOpenSets(heldSets({ endsAt, ...sets, ...(taskId ? { taskId } : {}), ...(nextTarget?.kind === 'habit' ? { habitId: nextTarget.id } : {}) }));
      return 'skipped';
    }
    if (taskMissing) return 'skipped';
    const autoNextFocus = runPrefs.autoNextFocus;
    restStore.set({
      nextSessionId, endsAt,
      seconds: earned.seconds,
      long: earned.long,
      autoNextFocus,
      ...sets,
      ...(resolvedTarget?.kind === 'task' ? { taskId: resolvedTarget.id, sessionStartedAt: session.started_at } : {}),
      ...(resolvedTarget?.kind === 'habit' ? { habitId: resolvedTarget.id } : {}),
    });
    void scheduleRestAlert(endsAt, earned.long, autoNextFocus);
    // Android has told about one it began long ago.
    if (!followed(liveSession(null, restStore.get())) || nowMs - from < TOLD_MS) {
      showBreakPopup({
        event: 'start',
        long: earned.long,
        minutes: earned.minutes,
      });
    }
    return 'resting';
  }, [byId, start, tasksLoaded]);

  // Of the sets the habit plans, whatever this phone runs: its progress is shared with the other devices.
  const recordHabitPomodoroRound = useCallback((
    effectiveTarget: FocusTarget,
  ): { completedSets: number; totalSets: number } | null => {
    if (effectiveTarget?.kind !== 'habit') return null;
    const habit = habits?.find((item) => item.id === effectiveTarget.id);
    const habitMeta = getHabitMetaMap()[effectiveTarget.id];
    const totalSets = habitPlannedTotalSets(habitMeta?.pomodoro);
    if (!totalSets || totalSets <= 1) return null;
    const date = logicalToday(habit?.timezone ?? timeZone, personalPrefs.dayStartHour).toString();
    const updated = recordHabitSetDone({ date, habitId: effectiveTarget.id, totalSets });
    const entry = updated.habits[effectiveTarget.id];
    return entry ? { completedSets: entry.completedSets, totalSets: entry.totalSets } : null;
  }, [habits, personalPrefs.dayStartHour, timeZone]);

  const activeRoundsMeta = useMemo(
    () => (running && meta.active?.id === running.id
      ? { remainingRounds: meta.active.remainingRounds, totalRounds: meta.active.totalRounds }
      : recovered),
    [meta.active, recovered, running],
  );
  const { remainingRounds: setsLeft, totalRounds: setsTotal } = activeRoundsMeta ?? {};
  const planSet = useMemo(() => (running?.task_id && setsLeft && setsTotal && setsTotal > 1
    ? { current: setsTotal - setsLeft + 1, total: setsTotal } : null), [running?.task_id, setsLeft, setsTotal]);
  const inPomodoro = !!running && activeMode === 'pomodoro';
  const cycleRounds = activeSessionPrefs.roundsBeforeLongBreak;
  const runningSet = useMemo(() => {
    if (!inPomodoro) return null;
    if (setsLeft && setsTotal) return setsTotal > 1 ? { current: setsTotal - setsLeft + 1, total: setsTotal } : null;
    return isFinalFiniteRound || !(cycleRounds > 1) ? null
      : { current: (pomodoroRoundsToday % cycleRounds) + 1, total: cycleRounds };
  }, [inPomodoro, setsLeft, setsTotal, isFinalFiniteRound, cycleRounds, pomodoroRoundsToday]);

  const habitMetas = useHabitMetaMap();
  const setProgressToday = useTodayPomodoroProgress(todayKey);
  const countedSets = useMemo(() => {
    const own = target?.kind === 'habit' ? habitSets(habits?.find((habit) => habit.id === target.id)) : null;
    const sets = setsForStart(setCount, rest, openSets, todayKey, own);
    return sets && { left: sets.targetRounds, total: sets.totalRounds };
    // `habitMetas`, `setProgressToday`: what `habitSets` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setCount, rest, openSets, todayKey, target, habits, habitMetas, setProgressToday]);

  const finishedRestEndsAtRef = useRef<number | null>(null);
  const latestRef = useRef({
    running,
    sessionsLoaded,
    tasksLoaded,
    byId,
    activeMod,
    isRunningStopwatch,
    breakEndsAt,
    rest,
    target,
    activeTarget,
    actions,
    activeSessionPrefs,
    activeRoundsMeta,
    pomodoroRoundsToday,
    start,
    beginRest,
    recordHabitPomodoroRound,
    finishToastOptions,
    scheduleRunningAlert,
  });
  useEffect(() => {
    latestRef.current = {
      running,
      sessionsLoaded,
      tasksLoaded,
      byId,
      activeMod,
      isRunningStopwatch,
      breakEndsAt,
      rest,
      target,
      activeTarget,
      actions,
      activeSessionPrefs,
      activeRoundsMeta,
      pomodoroRoundsToday,
      start,
      beginRest,
      recordHabitPomodoroRound,
      finishToastOptions,
      scheduleRunningAlert,
    };
  });

  // Reschedule queued focus/rest finish alerts immediately when `focusSound` changes mid-session or during a break, or
  // when the running task is made 체크만 or deleted (or brought back) in its set.
  const prevFocusSoundRef = useRef(personalPrefs.focusSound);
  const prevEndsWithSetRef = useRef(false);
  useEffect(() => {
    setQuietAlerts(personalPrefs.focusSound !== 'alert');
    if (prevFocusSoundRef.current === personalPrefs.focusSound && prevEndsWithSetRef.current === endsWithSet) return;
    prevFocusSoundRef.current = personalPrefs.focusSound;
    prevEndsWithSetRef.current = endsWithSet;
    const state = latestRef.current;
    if (state.running && !state.isRunningStopwatch && state.activeMod.pausedAt === null) {
      const t = Date.now();
      const currentElapsed = Math.max(0, (t - new Date(state.running.started_at).getTime() - state.activeMod.pausedMs) / 1000);
      const currentPlanned = state.running.planned_seconds + state.activeMod.extraSeconds;
      const currentRemaining = Math.max(0, currentPlanned - currentElapsed);
      state.scheduleRunningAlert(currentRemaining, currentPlanned, state.activeSessionPrefs, state.pomodoroRoundsToday, state.running.id);
    } else if (!state.running && state.rest && state.rest.endsAt > Date.now()) {
      void scheduleRestAlert(state.rest.endsAt, state.rest.long, state.rest.autoNextFocus !== false);
    }
  }, [personalPrefs.focusSound, endsWithSet]);

  // Keep `autoNextFocus` on the active break and its scheduled alert in sync when toggled mid-break.
  const prevAutoNextFocusRef = useRef(prefs.autoNextFocus);
  useEffect(() => {
    if (prevAutoNextFocusRef.current === prefs.autoNextFocus) return;
    prevAutoNextFocusRef.current = prefs.autoNextFocus;
    const state = latestRef.current;
    if (!state.running && state.rest && state.rest.endsAt > Date.now()) {
      const nextAuto = prefs.autoNextFocus;
      restStore.set((prev) => (prev ? { ...prev, autoNextFocus: nextAuto } : prev));
      void scheduleRestAlert(state.rest.endsAt, state.rest.long, nextAuto);
    }
  }, [prefs.autoNextFocus]);

  // Drive the external 1-second UI clock ONLY while a timer or break is actively ticking (and UI listeners exist).
  useEffect(() => {
    setFocusClockTicking(ticking);
  }, [ticking]);
  useEffect(() => () => setFocusClockTicking(false), []);

  // Exact deadline timeout for countdown/break auto-transitions (zero periodic polling in FocusRuntimeProvider!).
  const focusDeadline = useMemo(() => {
    if (running && !isRunningStopwatch && !isPaused) {
      const planned = running.planned_seconds + activeMod.extraSeconds;
      return Date.parse(running.started_at) + activeMod.pausedMs + planned * 1000;
    }
    if (sessionsLoaded && !running && breakEndsAt !== null) {
      return breakEndsAt;
    }
    return null;
  }, [running, isRunningStopwatch, isPaused, activeMod.extraSeconds, activeMod.pausedMs, sessionsLoaded, breakEndsAt]);

  const askingRef = useRef(false);
  const askedAtRef = useRef(0);
  const unbound = !!running && meta.active?.id !== running.id;
  useEffect(() => {
    // The ordered disk reads also restore pause/extension state before an overdue timer can finish.
    if (!metaReady || !runReady) return;
    // A round caught up late can be over at once: its sets and breaks are written down first (above).
    if (unbound) return;
    const schedule = appointmentSchedule;
    const now = Date.now();
    const observation = schedule && observeRun(schedule.run, dayAppointments(schedule.byId.values(),
      schedule.checks, schedule.start, schedule.end, now, schedule.dayStartHour), now);
    if (schedule && observation && observation.run !== schedule.run && taskRun.get() === schedule.run
      && schedule.run.owner === claimedAccountId()) {
      // The store notification re-arms this same deadline effect with the persisted snapshot.
      taskRun.set(observation.run);
      return;
    }
    const items = observation?.items ?? [];
    const keysAtStart = new Set(items.map(occurrence));
    const next = schedule && nextAppointment(items, schedule.run, schedule.from);
    const deadlineMs = next ? Math.min(next.at, focusDeadline ?? Infinity) : focusDeadline;
    if (deadlineMs === null) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const checkDeadline = () => {
      const time = Date.now();
      const state = latestRef.current;
      const session = state.running;
      // Android went on with the rounds after this one. Another device may have ended it meanwhile, which only the server
      // knows: that answer comes first. Without one (offline, or with a start still to be sent) they count as shown, as they do
      // for a button tapped on the pill over another app: no timer could end a wait there.
      const nextId = session ? nextRoundId(session.id) : restStore.get()?.nextSessionId;
      if (focusDeadline !== null && time - focusDeadline >= TOLD_MS && time - askedAtRef.current > ASK_AGAIN_MS
        && AppState.currentState === 'active' && onlineManager.isOnline() && mayRereadFocus(queryClient) && followed(nextId)) {
        if (askingRef.current) return;
        askingRef.current = true;
        let done = false;
        const settle = () => {
          if (done) return;
          done = true;
          clearTimeout(wait);
          askingRef.current = false;
          askedAtRef.current = Date.now();
          focusCatchUp.run();
        };
        const wait = setTimeout(settle, ASK_WAIT_MS);
        queryClient.refetchQueries({ queryKey: keys.focus, exact: true }).then(settle, settle);
        return;
      }
      // Ended or deleted by that answer: the screens follow, and this runs again with them.
      if (session && !queryClient.getQueryData<FocusSession[]>(keys.focus)?.some(s => s.id === session.id && s.status === 'running')) return;
      if (schedule && next && time >= next.at
        && (focusDeadline === null || (session ? time < focusDeadline : next.at <= focusDeadline))) {
        const { run, from, start, end } = schedule;
        const live = liveKinds();
        const tasks = queryClient.getQueryData<Task[]>(keys.tasks);
        const active = queryClient.getQueryData<FocusSession[]>(keys.focus)?.find(s => s.status === 'running');
        const step = run.steps[run.index];
        const owned = session ? active?.id === run.session && active?.task_id === step.id && session.id === run.session
          : !active && restStore.get()?.nextSessionId === run.session && restStore.get()?.taskId === step.id;
        if (owned && run === taskRun.get() && run.owner === claimedAccountId() && tasks
          && !live.checks.has(step.id) && !finishedRef.current.has(run.session!)) {
          const mod = getSessionModSnapshot();
          const decision = appointmentDecision(from, time, run, {
            id: run.session!, date: logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString(),
            paused: mod.id === run.session && mod.pausedAt !== null, endsAt: session ? focusDeadline : null,
          }, dayAppointments(tasks.filter(t => !isTaskHidden(t.id)), live.checks, start, end, time, getPersonalPrefs().dayStartHour)
            .filter(item => keysAtStart.has(occurrence(item))), { start, end });
          if (decision) {
            if (!session) {
              // Park the run between steps instead of letting the break auto-launch over the meeting.
              restStore.set(null);
              void cancelAlert('rest');
              taskRun.set({ ...park(decision.run), appointment: decision.run.appointment });
            } else {
              if (decision.pause) pauseOwnedSession(session.id, time, state.activeMod);
              taskRun.set(decision.run);
            }
            return;
          }
        }
      }
      // A kept button (FocusLiveTopBar) is answered just before this runs, when neither change has been drawn yet.
      const stored = getSessionModSnapshot();
      const mod = stored.id === session?.id ? stored : state.activeMod;
      if (session && !state.isRunningStopwatch && mod.pausedAt === null) {
        const planned = session.planned_seconds + mod.extraSeconds;
        const endsAt = Date.parse(session.started_at) + mod.pausedMs + planned * 1000;
        if (time >= endsAt && !finishedRef.current.has(session.id)) {
          finishedRef.current.add(session.id);
          void cancelAlert('focus');
          const effectiveTarget = state.activeTarget;
          const effectiveSession = {
            task_id: effectiveTarget?.kind === 'task' ? effectiveTarget.id : null,
            habit_id: effectiveTarget?.kind === 'habit' ? effectiveTarget.id : null,
          };
          const netEnd = Math.max(Date.parse(session.started_at) + 1000, endsAt - mod.pausedMs);
          const runPrefs = state.activeSessionPrefs;
          const roundsMeta = state.activeRoundsMeta;
          state.actions.finish({ id: session.id, status: 'completed', ended_at: new Date(netEnd).toISOString() });
          setFocusSessionMod(EMPTY_SESSION_MOD);
          clearActiveSessionMeta(session.id);
          haptic.success();
          const setProgress = runPrefs.mode === 'pomodoro'
            ? state.recordHabitPomodoroRound(effectiveTarget)
            : null;
          const nextRemaining = roundsMeta?.remainingRounds !== undefined
            ? roundsMeta.remainingRounds - 1
            : undefined;
          const finishedFiniteTarget = nextRemaining !== undefined && nextRemaining <= 0;
          const restOutcome: RestOutcome = finishedFiniteTarget
            ? 'skipped'
            : state.beginRest(
              runPrefs,
              state.pomodoroRoundsToday,
              endsAt,
              session,
              effectiveTarget,
              nextRemaining !== undefined ? { remainingRounds: nextRemaining, totalRounds: roundsMeta?.totalRounds } : undefined,
            );
          if (restOutcome !== 'resting' && restOutcome !== 'restarted') {
            void cancelAlert('rest');
          }
          const total = roundsMeta?.totalRounds ?? 0;
          const setDetail = setProgress ? ` (${setProgress.completedSets}/${setProgress.totalSets}세트)`
            : effectiveTarget?.kind === 'task' && total > 1 && nextRemaining !== undefined ? ` (${total - nextRemaining}/${total}세트)` : '';
          // Linked during the run, a habit can have sets of its own left when the count is done.
          const habitLeft = !!setProgress && setProgress.completedSets < setProgress.totalSets;
          const message = finishedFiniteTarget && !habitLeft && (effectiveTarget?.kind !== 'task' || total > 1)
            ? `목표 뽀모도로 세트를 모두 마쳤어요.${setDetail}`
            : restOutcome === 'resting'
              // The popup at the top says that the break began, unless a sheet covers it.
              ? `${formatMinutes(planned)} 집중을 마쳤어요.${setDetail}${toastOverSheet() ? ' 휴식을 시작해요.' : ''}`
              : restOutcome === 'restarted'
                ? `${formatMinutes(planned)} 집중과 휴식을 마치고 다음 집중을 시작했어요.`
                : restOutcome === 'skipped'
                  ? `${formatMinutes(planned)} 집중을 마쳤어요.${setDetail}`
                  : `${formatMinutes(planned)} 타이머가 끝났어요.`;
          showToast(message, { ...state.finishToastOptions(effectiveSession), why: 'background' });
          return;
        }

      } else if (state.sessionsLoaded && !session && state.breakEndsAt !== null && restStore.get()) {
        if (time >= state.breakEndsAt) {
          if (finishedRestEndsAtRef.current === state.breakEndsAt) return;
          finishedRestEndsAtRef.current = state.breakEndsAt;
          const finishedRest = state.rest;
          const wasLong = finishedRest?.long ?? false;
          setOpenSets(heldSets(finishedRest));
          restStore.set(null);
          void cancelAlert('rest');
          haptic.medium();
          // If the break's linked task was already completed/deleted while asleep, never auto-start a phantom session for it.
          if (finishedRest?.taskId && state.tasksLoaded && !state.byId.has(finishedRest.taskId)) {
            if (state.target?.kind === 'task' && state.target.id === finishedRest.taskId) {
              setTargetState(null);
            }
            showBreakPopup({ event: 'end', long: wasLong });
            tellBreakEnd(wasLong ? '긴 휴식이 끝났어요.' : '휴식이 끝났어요.');
            return;
          }
          // The phone slept through the end: hours later nothing starts by itself, as after a restart.
          // A round Android has begun meanwhile goes on from there, as it was shown.
          const begun = followed(finishedRest?.nextSessionId, state.breakEndsAt);
          if (finishedRest?.autoNextFocus !== false && (begun || time - state.breakEndsAt <= REST_EXPIRED_GRACE_MS)) {
            const nextTarget: FocusTarget = finishedRest?.taskId
              ? { kind: 'task', id: finishedRest.taskId }
              : finishedRest?.habitId
                ? { kind: 'habit', id: finishedRest.habitId }
                : state.target;
            const started = state.start({
              sessionId: finishedRest?.nextSessionId,
              ...(begun ? { startedAt: begun } : {}),
              mode: 'pomodoro',
              target: nextTarget,
              minutes: finishedRest?.nextFocusMinutes ?? null,
              shortBreakMinutes: finishedRest?.shortBreakMinutes ?? null,
              targetRounds: finishedRest?.remainingRounds ?? null,
              totalRounds: finishedRest?.totalRounds ?? null,
            });
            // A routine run or another session can refuse it, and has said why. A task made 체크만 during the break is
            // refused without a word.
            if (!started) {
              showBreakPopup({ event: 'end', long: wasLong });
              if (nextTarget?.kind === 'task' && liveKinds().checks.has(nextTarget.id)) {
                tellBreakEnd(wasLong ? '긴 휴식이 끝났어요.' : '휴식이 끝났어요.');
              }
              return;
            }
            if (begun && time - begun >= TOLD_MS) return;
            showBreakPopup({ event: 'end', long: wasLong, detail: '다음 집중을 자동으로 시작해요.' });
            tellBreakEnd(
              wasLong
                ? '긴 휴식이 끝나 다음 집중을 자동으로 시작했어요.'
                : '휴식이 끝나 다음 집중을 자동으로 시작했어요.',
            );
          } else {
            showBreakPopup({ event: 'end', long: wasLong, detail: '준비되면 다음 집중을 시작해 보세요.' });
            tellBreakEnd(wasLong ? '긴 휴식이 끝났어요. 준비되면 다시 집중을 시작해 보세요.' : '휴식이 끝났어요. 다음 집중을 시작해 보세요.');
          }
          return;
        }
      }
      const wake = deadlineMs > time ? deadlineMs : focusDeadline;
      if (wake !== null && wake > time) {
        timer = setTimeout(checkDeadline, Math.min(2_147_483_647, wake - time + 25));
      }
    };

    checkDeadline();
    focusCatchUp.run = checkDeadline;
    const appSub = Platform.OS !== 'web'
      ? AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          checkDeadline();
        }
      })
      : null;
    return () => {
      if (timer) clearTimeout(timer);
      if (focusCatchUp.run === checkDeadline) focusCatchUp.run = () => {};
      appSub?.remove();
    };
  }, [focusDeadline, appointmentSchedule, metaReady, runReady, sessionsLoaded, unbound]);

  // Only keep the screen awake while a focus session is actively running and the user opted in.
  const shouldKeepAwake = !!running && !isPaused && personalPrefs.focusKeepAwake;
  useEffect(() => {
    if (!shouldKeepAwake) return;
    activateKeepAwakeAsync('dayframe-focus').catch(() => {});
    return () => {
      deactivateKeepAwake('dayframe-focus').catch(() => {});
    };
  }, [shouldKeepAwake]);

  const startFor = useCallback((options: StartForOptions) => {
    if (blockMeditation()) return;
    if (options.taskId && (isRoutineRunActive() || habitModalOpen())) {
      showToast(runCopy.routine, { why: 'blocked' });
      return;
    }
    if (options.taskId) {
      if (!validTaskTarget(options.taskId) || claimRunTap(options.taskId, true)) return;
    }
    const nextTarget: FocusTarget = options.taskId
      ? { kind: 'task', id: options.taskId }
      : options.habitId
        ? { kind: 'habit', id: options.habitId }
        : null;
    const effectiveMode = options.mode ?? savedPrefs.mode;
    const clampedMinutes = effectiveMode === 'stopwatch' ? null : clampDurationMinutes(options.minutes);
    const autoStart = Boolean(options.autoStart);

    if (running) {
      if (targetsEqual(activeTarget, nextTarget)) return;
      setPendingSwitch({
        forSessionId: running.id,
        nextTarget,
        title: options.title,
        mode: options.mode,
        minutes: clampedMinutes,
        shortBreakMinutes: options.shortBreakMinutes,
        targetRounds: options.targetRounds,
        totalRounds: options.totalRounds,
        autoStart,
      });
      return;
    }

    setTarget(nextTarget);
    setDurationOverride(clampedMinutes);
    if (autoStart) {
      startByHand({
        target: nextTarget,
        mode: options.mode,
        minutes: clampedMinutes,
        shortBreakMinutes: options.shortBreakMinutes,
        targetRounds: options.targetRounds,
        totalRounds: options.totalRounds,
      });
    }
  }, [activeTarget, running, savedPrefs.mode, setDurationOverride, setTarget, startByHand]);

  const startForRef = useRef(startFor);
  useEffect(() => {
    startForRef.current = startFor;
  }, [startFor]);

  const stableActionsValue = useMemo<FocusActionsValue>(
    () => ({ startFor: (options) => startForRef.current(options) }),
    [],
  );

  const togglePause = useCallback((at?: number) => {
    if (!running) return;
    haptic.tap();
    const now = Date.now();
    const t = tapTime(at, activeMod.pausedAt ?? Date.parse(running.started_at), now);
    if (isPaused) {
      const run = taskRun.get();
      if (run?.appointment && run.session === running.id) taskRun.set({ ...run, appointment: undefined });
      const nextPausedMs = activeMod.pausedMs + (t - activeMod.pausedAt!);
      setFocusSessionMod({ id: running.id, pausedAt: null, pausedMs: nextPausedMs, extraSeconds: activeMod.extraSeconds });
      emitFocusClock(now);
      const currentElapsed = Math.max(0, (now - new Date(running.started_at).getTime() - nextPausedMs) / 1000);
      const currentPlanned = running.planned_seconds + activeMod.extraSeconds;
      const currentRemaining = Math.max(0, currentPlanned - currentElapsed);
      if (!isRunningStopwatch) scheduleRunningAlert(currentRemaining, currentPlanned, activeSessionPrefs, pomodoroRoundsToday, running.id);
    } else {
      // Over already: it ends by itself, also when its notification was tapped a moment too late.
      const endsAt = Date.parse(running.started_at) + activeMod.pausedMs + (running.planned_seconds + activeMod.extraSeconds) * 1000;
      if (!isRunningStopwatch && t >= endsAt) return;
      void cancelAlert('focus');
      void cancelAlert('rest');
      setFocusSessionMod({ id: running.id, pausedAt: t, pausedMs: activeMod.pausedMs, extraSeconds: activeMod.extraSeconds });
      emitFocusClock(t);
    }
  }, [activeMod, activeSessionPrefs, isPaused, isRunningStopwatch, pomodoroRoundsToday, running, scheduleRunningAlert]);

  const extendFiveMin = useCallback(() => {
    if (!running || isRunningStopwatch) return;
    haptic.tap();
    const nextExtra = activeMod.extraSeconds + 300;
    setFocusSessionMod({ id: running.id, pausedAt: activeMod.pausedAt, pausedMs: activeMod.pausedMs, extraSeconds: nextExtra });
    if (!isPaused) {
      const t = Date.now();
      const currentElapsed = Math.max(0, (t - new Date(running.started_at).getTime() - activeMod.pausedMs) / 1000);
      const nextPlanned = running.planned_seconds + nextExtra;
      const nextRemaining = Math.max(0, nextPlanned - currentElapsed);
      scheduleRunningAlert(nextRemaining, nextPlanned, activeSessionPrefs, pomodoroRoundsToday, running.id);
    }
    say('집중 시간을 5분 늘렸어요.');
  }, [activeMod, activeSessionPrefs, isPaused, isRunningStopwatch, pomodoroRoundsToday, running, scheduleRunningAlert]);

  const shortenFiveMin = useCallback(() => {
    if (!running || isRunningStopwatch) return;
    const t = activeMod.pausedAt ?? Date.now();
    const currentElapsed = Math.max(0, (t - new Date(running.started_at).getTime() - activeMod.pausedMs) / 1000);
    const currentPlanned = running.planned_seconds + activeMod.extraSeconds;
    const currentRemaining = currentPlanned - currentElapsed;
    if (currentRemaining <= 300 || currentPlanned - 300 < MIN_RECORD_SECONDS) return;
    haptic.tap();
    const nextExtra = activeMod.extraSeconds - 300;
    setFocusSessionMod({ id: running.id, pausedAt: activeMod.pausedAt, pausedMs: activeMod.pausedMs, extraSeconds: nextExtra });
    if (!isPaused) {
      const nextPlanned = running.planned_seconds + nextExtra;
      const nextRemaining = Math.max(0, nextPlanned - currentElapsed);
      scheduleRunningAlert(nextRemaining, nextPlanned, activeSessionPrefs, pomodoroRoundsToday, running.id);
    }
    say('집중 시간을 5분 줄였어요.');
  }, [activeMod, activeSessionPrefs, isPaused, isRunningStopwatch, pomodoroRoundsToday, running, scheduleRunningAlert]);

  const extendBreak = useCallback((minutes: number) => {
    if (running || !rest) return;
    const deltaSec = Math.round(minutes) * 60;
    if (deltaSec <= 0) return;
    haptic.tap();
    const nowMs = Date.now();
    const base = Math.max(rest.endsAt, nowMs);
    const nextEndsAt = base + deltaSec * 1000;
    const nextSeconds = rest.seconds + deltaSec;
    restStore.set((prev) => (prev ? { ...prev, endsAt: nextEndsAt, seconds: nextSeconds } : prev));
    void scheduleRestAlert(nextEndsAt, rest.long, rest.autoNextFocus !== false);
    emitFocusClock(nowMs);
    say(`휴식 시간을 ${minutes}분 늘렸어요.`);
  }, [running, rest]);

  const stop = useCallback((status: 'completed' | 'cancelled', options?: { skipRest?: boolean; left?: boolean; taskCompletedAt?: number; silent?: boolean; at?: number }) => {
    if (!running || finishedRef.current.has(running.id)) return;
    finishedRef.current.add(running.id);
    void cancelAlert('focus');
    void cancelAlert('rest');
    const taskCompleted = options?.taskCompletedAt !== undefined;
    const silent = Boolean(options?.silent) || taskCompleted;
    if (!silent) haptic.light();
    const startedMs = new Date(running.started_at).getTime();
    const nowMs = Date.now();
    const end = completedFocusEnd({
      startedAt: running.started_at, plannedSeconds: running.planned_seconds + (isRunningStopwatch ? 0 : activeMod.extraSeconds),
    }, activeMod, Math.min(options?.taskCompletedAt ?? tapTime(options?.at, startedMs, nowMs), nowMs), isRunningStopwatch);
    const sessionNetSeconds = (end - startedMs) / 1000;
    // A run of under a minute is a false start, not focus: it earns no record, round or break.
    const counts = status === 'completed' && sessionNetSeconds >= MIN_RECORD_SECONDS;
    const endedAt = new Date(end).toISOString();
    const effectiveTarget = activeTarget;
    const effectiveSession = {
      task_id: effectiveTarget?.kind === 'task' ? effectiveTarget.id : null,
      habit_id: effectiveTarget?.kind === 'habit' ? effectiveTarget.id : null,
    };
    const roundsMeta = activeRoundsMeta;
    const cut = !!options?.left && counts && !isRunningStopwatch && effectiveTarget?.kind === 'task'
      && sessionNetSeconds < running.planned_seconds + activeMod.extraSeconds;
    if (cut) markCut(running.id); // Before the record, so nothing counts it in between.
    actions.finish({ id: running.id, status: counts ? 'completed' : 'cancelled', ended_at: endedAt });
    setFocusSessionMod(EMPTY_SESSION_MOD);
    clearActiveSessionMeta(running.id);
    setPendingTaskComplete(null);
    const setProgress = counts && activeSessionPrefs.mode === 'pomodoro'
      ? recordHabitPomodoroRound(effectiveTarget)
      : null;
    const nextRemaining = counts && roundsMeta?.remainingRounds !== undefined
      ? roundsMeta.remainingRounds - 1
      : undefined;
    const finishedFiniteTarget = nextRemaining !== undefined && nextRemaining <= 0;
    const nextRoundsMeta = nextRemaining !== undefined && nextRemaining > 0
      ? { remainingRounds: nextRemaining, totalRounds: roundsMeta?.totalRounds }
      : undefined;
    const rests = !taskCompleted && counts && !isRunningStopwatch && !options?.skipRest && !finishedFiniteTarget;
    const runsOut = isPaused ? Infinity : startedMs + activeMod.pausedMs + (running.planned_seconds + activeMod.extraSeconds) * 1000;
    const breakFrom = breakStart(options?.at, activeMod.pausedAt ?? startedMs, runsOut, nowMs);
    if (silent) {
      if (rests) beginRest(activeSessionPrefs, pomodoroRoundsToday, breakFrom, running, effectiveTarget, nextRoundsMeta);
      return; // Keep the linked task's undo toast or habit check-in toast without a duplicate focus toast.
    }
    if (counts) {
      const total = cut ? 0 : roundsMeta?.totalRounds ?? 0;
      const setDetail = setProgress ? ` (${setProgress.completedSets}/${setProgress.totalSets}세트)`
        : effectiveTarget?.kind === 'task' && total > 1 && nextRemaining !== undefined ? ` (${total - nextRemaining}/${total}세트)` : '';
      showToast(
        `${formatMinutes(sessionNetSeconds)} 집중을 기록했어요.${setDetail}`,
        { ...finishToastOptions(effectiveSession), why: 'background' },
      );
      if (rests && beginRest(activeSessionPrefs, pomodoroRoundsToday, breakFrom, running, effectiveTarget, nextRoundsMeta) === 'restarted') {
        showToast(`${formatMinutes(sessionNetSeconds)} 집중과 휴식을 마치고 다음 집중을 시작했어요.`,
          { ...finishToastOptions(effectiveSession), why: 'background' });
      }
    } else if (status === 'completed') {
      showToast('1분 미만 집중은 기록되지 않아요.', { why: 'blocked' });
    }
  }, [
    actions, activeMod, activeRoundsMeta, activeSessionPrefs, activeTarget, beginRest,
    finishToastOptions, isPaused, isRunningStopwatch, pomodoroRoundsToday, recordHabitPomodoroRound, running,
  ]);

  const completeFromPill = useCallback((at?: number) => {
    if (!running || finishedRef.current.has(running.id)) return;
    const targetNow = activeTarget;
    const doneAt = tapTime(at, Date.parse(running.started_at), Date.now());
    if (targetNow?.kind === 'task') {
      const task = byId.get(targetNow.id);
      if (task) {
        haptic.success();
        stop('completed', { skipRest: true, silent: true, at });
        if (target?.kind === 'task' && target.id === task.id) setTargetState(null);
        complete(task, { doneAt: new Date(doneAt).toISOString() });
        return;
      }
      // Right after a start the list can still be on its way, or out of reach without a connection.
      if (!tasksLoaded) {
        finishWhenListed({ taskId: targetNow.id, at: doneAt, since: Date.parse(linkedSince ?? running.started_at) });
        stop('completed', { skipRest: true, at });
        return;
      }
    }
    if (targetNow?.kind === 'habit') {
      const habit = habits?.find((item) => item.id === targetNow.id);
      if (habit) {
        stop('completed', { skipRest: true, silent: true, at });
        void logHabitFromFocus(habit, doneAt);
        return;
      }
    }
    stop('completed', { at });
  }, [activeTarget, byId, complete, habits, linkedSince, logHabitFromFocus, running, stop, target, tasksLoaded]);

  const finishLinkedTaskImplRef = useRef((at: number) => {
    void at;
  });
  useEffect(() => {
    finishLinkedTaskImplRef.current = (at: number) => {
      if (!linkedTaskId) return;
      if (!running || finishedRef.current.has(running.id)) {
        endRest();
        if (target?.kind === 'task' && target.id === linkedTaskId) setTarget(null);
        return;
      }
      const key = `${running.id}:${linkedTaskId}:${at}`;
      if (handledTaskCompletionsRef.current.has(key)) return;
      handledTaskCompletionsRef.current.add(key);
      // A run offers its next task in place. Older external completions also settle without a prompt.
      if (ownsSession(running.id) || Date.now() - at > 60_000) {
        stop('completed', { taskCompletedAt: at });
        if (target?.kind === 'task' && target.id === linkedTaskId) setTargetState(null);
        return;
      }
      const title = byId.get(linkedTaskId)?.title
        ?? (lastLinkedTitleRef.current?.id === linkedTaskId ? lastLinkedTitleRef.current.title : undefined)
        ?? '연결한 할 일';
      setPendingTaskComplete({ sessionId: running.id, taskId: linkedTaskId, title, completedAt: at });
    };
  });
  const finishLinkedTask = useCallback((at: number) => {
    finishLinkedTaskImplRef.current(at);
  }, []);

  const confirmSwitch = useCallback(() => {
    if (!activePendingSwitch) return;
    const next = activePendingSwitch;
    setPendingSwitch(null);
    const destination = next.nextTarget;
    if (destination?.kind === 'task' && (!validTaskTarget(destination.id)
      || isRoutineRunActive() || habitModalOpen() || claimRunTap(destination.id, false))) return;
    const sessions = queryClient.getQueryData<FocusSession[]>(keys.focus);
    if (!sessions?.some(s => s.id === next.forSessionId && s.status === 'running')
      || hasUnpublishedStart(sessions)) return;
    let completedPomodoro = false;
    // The set left here is not a finished one: the next task goes on at the same place in the count.
    const held = running ? heldSets({ ...activeRoundsMeta, shortBreakMinutes: activeSessionPrefs.shortBreakMinutes,
      ...(activeTarget?.kind === 'task' ? { taskId: activeTarget.id } : activeTarget ? { habitId: activeTarget.id } : {}) }) : null;
    if (running) {
      const startedMs = new Date(running.started_at).getTime();
      const end = completedFocusEnd({
        startedAt: running.started_at,
        plannedSeconds: running.planned_seconds + (isRunningStopwatch ? 0 : activeMod.extraSeconds),
      }, activeMod, Date.now(), isRunningStopwatch);
      const willComplete = (end - startedMs) / 1000 >= MIN_RECORD_SECONDS;
      completedPomodoro = willComplete && !isRunningStopwatch && activeMode === 'pomodoro';
      stop(willComplete ? 'completed' : 'cancelled', { skipRest: true, left: !targetsEqual(activeTarget, next.nextTarget) });
      setOpenSets(held);
    }
    const effectiveMode = next.mode ?? savedPrefs.mode;
    const nextMinutes = effectiveMode === 'stopwatch' ? null : next.minutes;
    setTargetState(next.nextTarget);
    setDurationOverrideState(nextMinutes);
    if (next.autoStart) {
      startByHand({
        target: next.nextTarget,
        mode: next.mode,
        minutes: nextMinutes,
        shortBreakMinutes: next.shortBreakMinutes,
        targetRounds: next.targetRounds,
        totalRounds: next.totalRounds,
        held,
        roundsBefore: pomodoroRoundsToday + (completedPomodoro ? 1 : 0),
      });
    }
  }, [activeMod, activeMode, activePendingSwitch, activeRoundsMeta, activeSessionPrefs, activeTarget, isRunningStopwatch, pomodoroRoundsToday, running, savedPrefs.mode, startByHand, stop]);

  const statusValue = useMemo<FocusStatusValue>(() => ({
    running,
    activeMod,
    isActive,
    isPaused,
    isRunningStopwatch,
    activeMode,
    rest,
    onBreak,
    following,
    autoNextFocus,
    target,
    activeTarget,
    durationOverride,
    effectiveMinutes,
    plan,
    skipPlan,
    planSet,
    countedSets,
    runningSet,
    day,
    timeZone,
    todayStats,
    pomodoroRoundsToday,
    targetName,
    pickTargetPending,
    clearPickTargetPending,
    nameOf,
    setTarget,
    setDurationOverride,
    targetMode,
    setTargetMode,
    start: startByHand,
    startFor,
    togglePause,
    extendFiveMin,
    shortenFiveMin,
    extendBreak,
    stop,
    completeFromPill,
    endRest,
  }), [
    running, activeMod, isActive, isPaused, isRunningStopwatch, activeMode, rest, onBreak, following, autoNextFocus, target, activeTarget,
    durationOverride, effectiveMinutes, plan, skipPlan, planSet, countedSets, runningSet, day, timeZone, todayStats, pomodoroRoundsToday, targetName,
    pickTargetPending, clearPickTargetPending, nameOf, setTarget, setDurationOverride, targetMode, setTargetMode, startByHand, startFor,
    togglePause, extendFiveMin, shortenFiveMin, extendBreak, stop, completeFromPill, endRest,
  ]);

  const currentSwitchName = activePendingSwitch ? (running ? (targetName ?? modeLabel(activeMode)) : '현재 집중') : '';
  const nextSwitchName = activePendingSwitch
    ? (activePendingSwitch.title
      ?? (activePendingSwitch.nextTarget
        ? nameOf({
          task_id: activePendingSwitch.nextTarget.kind === 'task' ? activePendingSwitch.nextTarget.id : null,
          habit_id: activePendingSwitch.nextTarget.kind === 'habit' ? activePendingSwitch.nextTarget.id : null,
        })
        : undefined)
      ?? '새 집중')
    : '';

  const closePendingSwitch = useCallback(() => setPendingSwitch(null), []);
  const keepFocusingFree = useCallback(() => {
    setPendingTaskComplete(null);
    setTarget(null);
  }, [setTarget]);
  const switchOtherTask = useCallback(() => {
    setPendingTaskComplete(null);
    setTarget(null);
    setPickTargetPending(true);
    router.navigate('/focus');
  }, [setTarget]);
  const closeListenerAsk = useCallback(() => setListenerAsked(false), []);
  const finishBothTaskAndFocus = useCallback(() => {
    const completedAt = activePendingTaskComplete?.completedAt ?? Date.now();
    const completedId = activePendingTaskComplete?.taskId;
    setPendingTaskComplete(null);
    stop('completed', { taskCompletedAt: completedAt });
    if (target?.kind === 'task' && target.id === completedId) setTargetState(null);
  }, [activePendingTaskComplete, stop, target]);

  return (
    <FocusActionsContext.Provider value={stableActionsValue}>
      <FocusStatusContext.Provider value={statusValue}>
        <TaskKinds.Provider value={kinds}>
        <TaskRunProvider focus={statusValue} tasks={tasksLoaded ? byId : undefined} sessions={sessions}>
          {children}
        </TaskRunProvider>
        </TaskKinds.Provider>
        <RoutineLockBridge onLongBreak={onLongBreak} />
        <ConfirmSheet visible={listenerAsked} onClose={closeListenerAsk} title="알림 읽기 권한을 허용할까요?"
          message="Dayframe이 휴대폰에 온 알림을 읽고, 집중이나 루틴 중에는 잠시 치워 둬요. 치운 알림 내용은 이 휴대폰에만 저장했다가 끝나면 다시 보여 줘요."
          confirmKind="primary" confirmLabel="휴대폰 설정 열기" cancelLabel="나중에" icon="external-link" onConfirm={openListenerAccess} />
        {linkedTaskId && linkedSince ? (
          <TaskFocusCompletion taskId={linkedTaskId} startedAt={linkedSince} onComplete={finishLinkedTask} />
        ) : null}
        {activePendingSwitch ? (
          <PendingSwitchSheet
            pending={activePendingSwitch}
            currentSwitchName={currentSwitchName}
            nextSwitchName={nextSwitchName}
            onConfirm={confirmSwitch}
            onClose={closePendingSwitch}
          />
        ) : null}
        {activePendingTaskComplete ? (
          <PendingTaskCompleteSheet
            pending={activePendingTaskComplete}
            onKeepFree={keepFocusingFree}
            onSwitchOther={switchOtherTask}
            onFinishBoth={finishBothTaskAndFocus}
          />
        ) : null}
      </FocusStatusContext.Provider>
    </FocusActionsContext.Provider>
  );
}

/** Non-ticking focus state and controls (safe for TabBar indicators, Focus screen shell, and toast layout). */
export function useFocusStatus(): FocusStatusValue {
  const ctx = useContext(FocusStatusContext);
  if (!ctx) {
    return {
      running: null,
      activeMod: EMPTY_SESSION_MOD,
      isActive: false,
      isPaused: false,
      isRunningStopwatch: false,
      activeMode: 'pomodoro',
      rest: null,
      onBreak: false,
      following: [],
      autoNextFocus: true,
      target: null,
      activeTarget: null,
      durationOverride: null,
      effectiveMinutes: 25,
      plan: null,
      skipPlan: noop,
      planSet: null,
      countedSets: null,
      runningSet: null,
      day: logicalToday(deviceTimeZone()),
      timeZone: deviceTimeZone(),
      todayStats: { count: 0, seconds: 0 },
      pomodoroRoundsToday: 0,
      targetName: undefined,
      pickTargetPending: false,
      clearPickTargetPending: noop,
      nameOf: () => undefined,
      setTarget: noop,
      setDurationOverride: noop,
      targetMode: null,
      setTargetMode: noop,
      start: () => false,
      startFor: noop,
      togglePause: noop,
      extendFiveMin: noop,
      shortenFiveMin: noop,
      extendBreak: noop,
      stop: noop,
      completeFromPill: noop,
      endRest: noop,
    };
  }
  return ctx;
}

/** Leaf-level 1-second aligned timer clock values; ticks ONLY while a focus timer or rest break is actively running. */
export function useFocusClock(): FocusClockValue {
  const status = useFocusStatus();
  const ticking = (!!status.running && !status.isPaused) || status.onBreak;
  const clockNow = useSyncExternalStore(
    ticking ? subscribeFocusClock : noopSubscribe,
    getFocusClockSnapshot,
    getFocusClockSnapshot,
  );
  return useMemo(() => computeFocusClock(status, clockNow), [status, clockNow]);
}

/** Task-list actions start in place with the task's own 뽀모도로, else its duration as a countdown timer when set. */
export function useStartTaskFocus() {
  const { startFor } = useContext(FocusActionsContext);
  return useCallback((task: Task) => {
    const launch = resolveTaskFocusLaunch(task, !!taskPomos.get()[task.id]);
    startFor({
      taskId: task.id,
      title: task.title,
      mode: launch.mode,
      minutes: launch.minutes,
      autoStart: true,
    });
  }, [startFor]);
}

/** Starts focus in place for a habit honoring its configured timer duration or Pomodoro settings & remaining sets. */
export function useStartHabitFocus() {
  const { startFor } = useContext(FocusActionsContext);
  return useCallback((habit: Habit) => {
    const info = getHabitMetaMap()[habit.id];
    const date = logicalToday(habit.timezone, getPersonalPrefs().dayStartHour).toString();
    const totalSets = habitPlannedTotalSets(info?.pomodoro);
    const completed = getHabitProgressToday(date, habit.id, totalSets)?.completedSets ?? 0;
    const launch = resolveHabitFocusLaunch(info, completed);
    startFor({
      habitId: habit.id,
      title: habit.name,
      mode: launch.mode,
      minutes: launch.minutes,
      shortBreakMinutes: launch.shortBreakMinutes,
      targetRounds: launch.remainingSets,
      totalRounds: launch.totalSets,
      autoStart: true,
    });
    if (launch.resumedFromSets > 0 && launch.remainingSets !== null && launch.totalSets !== null) {
      showToast(`‘${habit.name}’ 남은 ${launch.remainingSets}세트 이어서 집중해요 (${launch.resumedFromSets}/${launch.totalSets}세트 완료).`, { why: 'blocked' });
    }
  }, [startFor]);
}

/** Full live focus runtime including the 1-second aligned timer clock values. */
export function useFocusRuntime(): FocusRuntimeValue {
  const status = useFocusStatus();
  const clock = useFocusClock();
  return useMemo(() => ({ ...status, ...clock }), [status, clock]);
}
