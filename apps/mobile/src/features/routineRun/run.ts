import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { blockHabitRun } from '@/features/taskRun/store';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { getDayKind } from '@/features/dayType/store';
import { showBreakPopup } from '@/features/focus/PomodoroBreakPopup';
import { defaultFocusPrefs } from '@/features/focus/prefs';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { habitOrder, orderByIds } from '@/features/habits/habitOrder';
import { habitDisplayOrder } from '@/features/habits/layout';
import { habitDayStatus } from '@/features/habits/schedule';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { recordStorage } from '@/features/sync/storage';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { registerAccountStoreReset } from '@/lib/localStore';
import { say } from '@/lib/say';
import type { Habit, HabitLog } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import guard from '../../../modules/focus-app-guard';
import { normalizePomodoroSubjects, type PomodoroSubject } from './durations';
import {
  allOpenRunSteps, expandRotationSteps, IDLE_RUN, isBreakStepId, isLongBreakStepId, type LongBreakRule, parseRunState,
  type PlanHabit, ROTATION_SUBJECT_PREFIX, runClockSeconds, type RunPlanOptions, type RunState, runSteps, type RunStep,
} from './plan';
import {
  buildStopSummaryToast, clearGroupProgress, getCompletedSetsByHabit, getGroupProgressToday, getTodayPomodoroProgress,
  groupPlannedByItem, groupPlannedTotalSlots, habitPlannedTotalSets, rotationItemKey,
} from './pomodoroProgress';
import type { PomodoroRotationGroup } from './rotationsModel';
import { routineApps } from './store';

const DEFAULT_LONG_BREAK: LongBreakRule = {
  focusMinutes: defaultFocusPrefs.focusMinutes,
  shortBreakMinutes: defaultFocusPrefs.shortBreakMinutes,
  longBreakMinutes: defaultFocusPrefs.longBreakMinutes,
  roundsBeforeLongBreak: defaultFocusPrefs.roundsBeforeLongBreak,
};

/** Persisted active-run context so `useRoutineReconcile` can attribute completed slots even after process restart. */
export const ACTIVE_RUN_META_KEY = 'dayframe-routine-active-meta-v1';

export interface ActiveRunStepMeta {
  slotIndex?: number;
  itemKey?: string;
  stepId: string;
  habitId?: string;
  totalSetsForHabit?: number;
  isFinalSetForHabit?: boolean;
}

export interface ActiveRunMeta {
  kind: 'rotation' | 'routine';
  groupId?: string;
  groupName?: string;
  groupTotalSlots?: number | null;
  groupTotalByItem?: Record<string, number>;
  /** Slots already completed in the rotation group before this run started (used for accurate stop toast). */
  groupStartOffset?: number;
  startedDate: string;
  focusSteps: ActiveRunStepMeta[];
  consumedFocusSteps: number;
}

let activeRunMeta: ActiveRunMeta | null = null;
let activeRunMetaLoaded = false;

registerAccountStoreReset(() => {
  activeRunMeta = null;
  activeRunMetaLoaded = true;
  return recordStorage.removeItem(ACTIVE_RUN_META_KEY);
});

function parseActiveRunMeta(raw: string | null | undefined): ActiveRunMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveRunMeta> | null;
    if (!parsed || (parsed.kind !== 'rotation' && parsed.kind !== 'routine') || !Array.isArray(parsed.focusSteps)) {
      return null;
    }
    const focusSteps: ActiveRunStepMeta[] = parsed.focusSteps
      .filter((step): step is ActiveRunStepMeta => !!step && typeof step === 'object' && typeof step.stepId === 'string')
      .map((step) => ({
        stepId: step.stepId,
        ...(typeof step.slotIndex === 'number' ? { slotIndex: step.slotIndex } : {}),
        ...(typeof step.itemKey === 'string' ? { itemKey: step.itemKey } : {}),
        ...(typeof step.habitId === 'string' ? { habitId: step.habitId } : {}),
        ...(typeof step.totalSetsForHabit === 'number' ? { totalSetsForHabit: step.totalSetsForHabit } : {}),
        ...(typeof step.isFinalSetForHabit === 'boolean' ? { isFinalSetForHabit: step.isFinalSetForHabit } : {}),
      }));
    return {
      kind: parsed.kind,
      ...(typeof parsed.groupId === 'string' ? { groupId: parsed.groupId } : {}),
      ...(typeof parsed.groupName === 'string' ? { groupName: parsed.groupName } : {}),
      ...(parsed.groupTotalSlots === null || typeof parsed.groupTotalSlots === 'number'
        ? { groupTotalSlots: parsed.groupTotalSlots }
        : {}),
      ...(parsed.groupTotalByItem && typeof parsed.groupTotalByItem === 'object'
        ? { groupTotalByItem: parsed.groupTotalByItem }
        : {}),
      ...(typeof parsed.groupStartOffset === 'number' ? { groupStartOffset: parsed.groupStartOffset } : {}),
      startedDate: typeof parsed.startedDate === 'string' ? parsed.startedDate : '',
      focusSteps,
      consumedFocusSteps: typeof parsed.consumedFocusSteps === 'number' && parsed.consumedFocusSteps >= 0
        ? Math.floor(parsed.consumedFocusSteps)
        : 0,
    };
  } catch {
    return null;
  }
}

export async function loadActiveRunMeta(): Promise<ActiveRunMeta | null> {
  if (activeRunMetaLoaded) return activeRunMeta;
  const raw = await recordStorage.getItem(ACTIVE_RUN_META_KEY).catch(() => null);
  if (!activeRunMetaLoaded) {
    activeRunMeta = parseActiveRunMeta(raw);
    activeRunMetaLoaded = true;
  }
  return activeRunMeta;
}

export function saveActiveRunMeta(next: ActiveRunMeta | null): void {
  activeRunMeta = next;
  activeRunMetaLoaded = true;
  if (next) {
    recordStorage.setItem(ACTIVE_RUN_META_KEY, JSON.stringify(next)).catch(() => {});
  } else {
    recordStorage.removeItem(ACTIVE_RUN_META_KEY).catch(() => {});
  }
}

/** True on an APK that has the routine engine (2.2.0 and later). */
export const routineRunsAvailable = (): boolean => !!guard?.routineStart;

let state: RunState = IDLE_RUN;
let activeSteps: RunStep[] = [];
const syncedAtByState = new WeakMap<RunState, number>();
const listeners = new Set<() => void>();

export const isRoutineRunActive = (): boolean => state.active;

const todayKeyNow = (): string =>
  logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();

/** Reads the engine again; called when it says something changed and whenever the app comes back in front. */
export function refreshRun(): void {
  let next = IDLE_RUN;
  try {
    next = parseRunState(guard?.routineState?.());
  } catch {
    next = IDLE_RUN;
  }
  const now = Date.now();
  if (!next.active) activeSteps = [];
  if (JSON.stringify(next) === JSON.stringify(state)) {
    if (state.active) syncedAtByState.set(state, now);
    return;
  }
  const prev = state;
  syncedAtByState.set(next, now);
  state = next;
  if (prev.active && next.active) {
    const prevBreak = isBreakStepId(prev.id) || prev.phase === 'rest';
    const nextBreak = isBreakStepId(next.id) || next.phase === 'rest';
    if (!prevBreak && nextBreak) {
      const minutes = next.endsAt > now ? Math.max(1, Math.round((next.endsAt - now) / 60_000)) : undefined;
      const nextDetail = isBreakStepId(next.id)
        ? (next.next ? `다음: ${next.next}` : undefined)
        : (next.name ? `${next.name} · 잠시 숨을 고르고 쉬어 가세요.` : undefined);
      showBreakPopup({
        event: 'start',
        long: isLongBreakStepId(next.id),
        minutes,
        detail: nextDetail,
      });
    } else if (prevBreak && !nextBreak) {
      showBreakPopup({
        event: 'end',
        long: isLongBreakStepId(prev.id),
        detail: next.name ? `‘${next.name}’ 시작` : undefined,
      });
    }
  }
  listeners.forEach((listener) => listener());
}

const allowedPackages = (): string[] => routineApps.get().map((app) => app.package);

let allowWired = false;
/**
 * Keeps the run in progress on the 허용 앱 list as it is now. The list is read from storage only after the app
 * starts (`get()` gives the empty initial list until then), and the owner may change it while a run is going; either
 * way the engine is told at once, so an allowed app is never closed for being missing from a stale copy.
 */
export function followAllowedApps(): void {
  if (allowWired) return;
  allowWired = true;
  routineApps.subscribe(() => sendAllowed());
  // The engine keeps its list on disk. A linked app lent to a run (below) is still on it if Dayframe was closed meanwhile.
  routineApps.getWhenReady().then(() => sendAllowed(), () => {});
}

function sendAllowed(lent?: string): void {
  try {
    guard?.routineAllow?.(lent ? [...allowedPackages(), lent] : allowedPackages());
  } catch {
    // An older APK keeps the list the run began with.
  }
}

/**
 * Lets one linked app stay open during the run in progress without adding it to 허용 앱; with none, the list alone.
 * Taking it back never depends on a run: the run may have ended while the app was in front.
 */
export function lendAppToRun(app?: string): void {
  if (!app || isRoutineRunActive()) sendAllowed(app);
}

let wired = false;
function wire(): void {
  if (wired) return;
  wired = true;
  followAllowedApps();
  refreshRun();
  try {
    guard?.addListener?.('onRoutineChange', refreshRun);
  } catch {
    // An older APK has no such event; the app-state check below still keeps the screen right.
  }
  AppState.addEventListener('change', (next) => {
    if (next === 'active') refreshRun();
  });
}

function subscribeRoutineRun(listener: () => void): () => void {
  wire();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getRoutineRunSnapshot(): RunState {
  return state;
}

function getRoutineRunServerSnapshot(): RunState {
  return IDLE_RUN;
}

/** The routine run in progress, if any. */
export function useRoutineRun(): RunState {
  return useSyncExternalStore(subscribeRoutineRun, getRoutineRunSnapshot, getRoutineRunServerSnapshot);
}

/** Seconds left of a timed routine, or seconds spent on one that lasts until it is marked done; still while paused. */
export function useRunClock(run: RunState): number {
  const [now, setNow] = useState(() => Date.now());
  const ticking = run.active && run.pausedAt === 0;
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') setNow(Date.now());
    });
    return () => {
      clearInterval(timer);
      appSub.remove();
    };
  }, [ticking, run.id, run.startedAt, run.endsAt]);
  const syncedAt = syncedAtByState.get(run) ?? 0;
  return runClockSeconds(run, now, syncedAt);
}

/** Today's habits as the run planner sees them, from what is already loaded. */
export function planHabits(): PlanHabit[] {
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  const meta = getHabitMetaMap();
  const prefs = getPersonalPrefs();
  // The cache holds the server's order (newest first); a run, like every list, goes in the order the habits are listed.
  const live = orderByIds(habits.filter((habit) => !habit.archived_at), habitOrder.get());
  return habitDisplayOrder(live, (id) => meta[id], habits.map((habit) => habit.id)).map((habit) => {
    const date = logicalToday(habit.timezone, prefs.dayStartHour).toString();
    const log = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(habit.id))?.find((item) => item.log_date === date);
    const info = meta[habit.id];
    const rawPomodoro = info?.pomodoro;
    const pomodoro = rawPomodoro?.subjects?.length
      ? {
          ...rawPomodoro,
          subjects: rawPomodoro.subjects.map((sub) => {
            if (sub.app || !sub.habitId) return sub;
            const subApp = meta[sub.habitId]?.app;
            return subApp ? { ...sub, app: subApp } : sub;
          }),
        }
      : rawPomodoro;
    return {
      id: habit.id, name: habit.name, after: info?.after, app: info?.app, minutes: info?.minutes, pomodoro,
      open: habitDayStatus(habit, info, log, date, getDayKind(date)) === 'open',
    };
  });
}

function buildRoutineRunMeta(steps: readonly RunStep[], habits: readonly PlanHabit[], startedDate: string): ActiveRunMeta {
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const focusStepsRaw = steps.filter((step) => !isBreakStepId(step.id));
  const lastIndexByHabit = new Map<string, number>();
  focusStepsRaw.forEach((step, idx) => {
    lastIndexByHabit.set(step.id, idx);
  });
  const focusSteps: ActiveRunStepMeta[] = focusStepsRaw.map((step, idx) => {
    const habit = byId.get(step.id);
    const totalSets = habit ? habitPlannedTotalSets(habit.pomodoro) : null;
    const isMultiSet = totalSets !== null && totalSets > 1;
    return {
      stepId: step.id,
      habitId: step.id,
      ...(isMultiSet ? { totalSetsForHabit: totalSets, isFinalSetForHabit: lastIndexByHabit.get(step.id) === idx } : {}),
    };
  });
  return {
    kind: 'routine',
    startedDate,
    focusSteps,
    consumedFocusSteps: 0,
  };
}

export function stepsFrom(
  habitId: string,
  longBreak?: LongBreakRule,
  extra?: Pick<RunPlanOptions, 'completedSetsByHabit' | 'includeStartIfDone' | 'singleOnly'>,
): RunStep[] {
  const completedSetsByHabit = extra?.completedSetsByHabit ?? getCompletedSetsByHabit(todayKeyNow());
  return runSteps(habitId, planHabits(), {
    ...(longBreak ? { longBreak } : {}),
    completedSetsByHabit,
    ...(extra?.includeStartIfDone ? { includeStartIfDone: true } : {}),
    ...(extra?.singleOnly ? { singleOnly: true } : {}),
  });
}

/** Resolves `run` inside `activeSteps`, preferring `run.index` so repeated habit IDs across rotation cycles match exactly. */
function resolveActiveStepIndex(run: RunState): number {
  if (!run.active) return -1;
  if (run.index >= 0 && run.index < activeSteps.length && activeSteps[run.index]?.id === run.id) {
    return run.index;
  }
  return activeSteps.findIndex((step) => step.id === run.id);
}

/** IDs of steps known to be currently running or queued in the active run. */
export function queuedRoutineIds(run: RunState): Set<string> {
  const ids = new Set<string>();
  if (!run.active) return ids;
  if (run.id && !isBreakStepId(run.id)) ids.add(run.id);
  const currentIdx = resolveActiveStepIndex(run);
  if (currentIdx >= 0) {
    for (const step of activeSteps.slice(currentIdx)) {
      if (step.id && !isBreakStepId(step.id)) ids.add(step.id);
    }
  }
  return ids;
}

function launchRunSteps(steps: RunStep[], meta: ActiveRunMeta | null = null): boolean {
  if (blockHabitRun()) return false;
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.', { why: 'blocked' });
    return false;
  }
  if (!steps.length) {
    showToast('오늘 할 루틴이 남아 있지 않아요.', { why: 'blocked' });
    return false;
  }
  followAllowedApps();
  try {
    activeSteps = steps;
    saveActiveRunMeta(meta);
    guard.routineStart(JSON.stringify(steps), allowedPackages());
  } catch {
    activeSteps = [];
    saveActiveRunMeta(null);
    showToast('루틴을 시작하지 못했어요.', { tone: 'error' });
    return false;
  }
  refreshRun();
  if (!guard.isEnabled()) {
    showToast('접근성에서 ‘Dayframe 집중 앱 차단’을 켜면 다른 앱을 막고 다음 앱으로 넘어가요.', {
      actionLabel: '설정', onAction: () => { try { guard?.openSettings(); } catch { /* The same switch is in 집중 앱 차단. */ } },
    });
  }
  return true;
}

/** Starts a run at `habitId`. False, with a message on screen, when nothing could be started. */
export function startRoutineRun(
  habitId: string,
  longBreak: LongBreakRule = DEFAULT_LONG_BREAK,
  options?: { includeStartIfDone?: boolean; singleOnly?: boolean },
): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.', { why: 'blocked' });
    return false;
  }
  const today = todayKeyNow();
  const habits = planHabits();
  const completedSetsByHabit = getCompletedSetsByHabit(today);
  const steps = runSteps(habitId, habits, {
    longBreak,
    completedSetsByHabit,
    ...(options?.includeStartIfDone ? { includeStartIfDone: true } : {}),
    ...(options?.singleOnly ? { singleOnly: true } : {}),
  });
  const ok = launchRunSteps(steps, buildRoutineRunMeta(steps, habits, today));
  if (ok) {
    const startHabit = habits.find((item) => item.id === habitId);
    const totalSets = startHabit ? habitPlannedTotalSets(startHabit.pomodoro) : null;
    const completed = completedSetsByHabit.get(habitId) ?? 0;
    if (startHabit && totalSets !== null && completed > 0 && completed < totalSets) {
      showToast(`‘${startHabit.name}’ 남은 ${totalSets - completed}세트 이어서 시작해요 (${completed}/${totalSets}세트 완료).`, { why: 'blocked' });
    }
  }
  return ok;
}

/** Starts only `habitId` (launching its linked app & timer/Pomodoro) without chaining into its `after` followers. */
export function startSingleRoutineRun(
  habitId: string,
  longBreak: LongBreakRule = DEFAULT_LONG_BREAK,
): boolean {
  return startRoutineRun(habitId, longBreak, { includeStartIfDone: true, singleOnly: true });
}

/** Starts all open routines today in display order as one continuous native run. */
export function startAllOpenRoutines(longBreak: LongBreakRule = DEFAULT_LONG_BREAK): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.', { why: 'blocked' });
    return false;
  }
  const today = todayKeyNow();
  const habits = planHabits();
  const completedSetsByHabit = getCompletedSetsByHabit(today);
  const steps = allOpenRunSteps(habits, { longBreak, completedSetsByHabit });
  return launchRunSteps(steps, buildRoutineRunMeta(steps, habits, today));
}

export interface CustomRotationRunOptions {
  focus: number;
  rest: number;
  repeatMode: 'loop' | 'cycles';
  cycles?: number;
  fallbackHabitId?: string;
  longBreak?: LongBreakRule;
  startSlot?: number;
  syntheticIdPrefix?: string;
  runMeta?: ActiveRunMeta | null;
}

/** Starts an interleaved Pomodoro rotation run across 2+ subjects or habits in the native engine. */
export function startCustomRotationRun(
  items: readonly PomodoroSubject[],
  opts: CustomRotationRunOptions,
): boolean {
  if (!guard?.routineStart) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.', { why: 'blocked' });
    return false;
  }
  const meta = getHabitMetaMap();
  const enriched = items.map((item) => {
    if (item.app || !item.habitId) return item;
    const habitApp = meta[item.habitId]?.app;
    return habitApp ? { ...item, app: habitApp } : item;
  });
  const steps = expandRotationSteps(enriched, {
    focus: opts.focus,
    rest: opts.rest,
    repeatMode: opts.repeatMode,
    cycles: opts.cycles,
    fallbackHabitId: opts.fallbackHabitId ?? '',
    longBreak: opts.longBreak ?? DEFAULT_LONG_BREAK,
    ...(opts.startSlot ? { startSlot: opts.startSlot } : {}),
    ...(opts.syntheticIdPrefix ? { syntheticIdPrefix: opts.syntheticIdPrefix } : {}),
  });
  if (!steps.length) {
    showToast('번갈아 집중할 과목을 2개 이상 선택해 주세요.', { why: 'blocked' });
    return false;
  }
  return launchRunSteps(steps, opts.runMeta ?? null);
}

/** Starts a saved interleaved Pomodoro rotation group in the native engine, resuming from any remaining sets today. */
export function startRotationRun(group: PomodoroRotationGroup, longBreak?: LongBreakRule): boolean {
  const today = todayKeyNow();
  const subjects = normalizePomodoroSubjects(group.items);
  if (subjects.length < 2) {
    showToast('번갈아 집중할 과목을 2개 이상 선택해 주세요.', { why: 'blocked' });
    return false;
  }
  let progress = getGroupProgressToday(today, group);
  if (group.repeatMode === 'cycles' && progress.isComplete) {
    const linkedIds = subjects.flatMap((item) => (item.habitId ? [item.habitId] : []));
    clearGroupProgress(today, group.id, linkedIds);
    progress = getGroupProgressToday(today, group);
  }
  const startSlot = progress.completedSlots;
  const totalSlots = groupPlannedTotalSlots(group);
  const totalByItem = groupPlannedByItem(group);
  const syntheticIdPrefix = `${ROTATION_SUBJECT_PREFIX}${group.id}:`;

  // Pre-compute step metadata aligned 1:1 with the emitted non-break focus steps.
  const endSlot = totalSlots !== null ? totalSlots : startSlot + 16;
  const runningItemCounts: Record<string, number> = { ...progress.completedByItem };
  const focusSteps: ActiveRunStepMeta[] = [];
  for (let slot = startSlot; slot < endSlot; slot += 1) {
    const subject = subjects[slot % subjects.length];
    const itemKey = rotationItemKey(subject);
    const stepId = subject.habitId ?? `${syntheticIdPrefix}${slot}`;
    const itemTarget = totalByItem?.[itemKey];
    runningItemCounts[itemKey] = (runningItemCounts[itemKey] ?? 0) + 1;
    const isFinal = itemTarget !== undefined ? runningItemCounts[itemKey] >= itemTarget : true;
    focusSteps.push({
      slotIndex: slot,
      itemKey,
      stepId,
      ...(subject.habitId ? { habitId: subject.habitId } : {}),
      ...(itemTarget !== undefined && itemTarget > 1 ? { totalSetsForHabit: itemTarget, isFinalSetForHabit: isFinal } : {}),
    });
  }

  const runMeta: ActiveRunMeta = {
    kind: 'rotation',
    groupId: group.id,
    groupName: group.name,
    groupTotalSlots: totalSlots,
    ...(totalByItem ? { groupTotalByItem: totalByItem } : {}),
    groupStartOffset: startSlot,
    startedDate: today,
    focusSteps,
    consumedFocusSteps: 0,
  };

  const ok = startCustomRotationRun(group.items, {
    focus: group.focus,
    rest: group.rest,
    repeatMode: group.repeatMode,
    cycles: group.cycles,
    longBreak,
    startSlot,
    syntheticIdPrefix,
    runMeta,
  });
  if (ok && startSlot > 0 && totalSlots !== null) {
    showToast(`‘${group.name}’ 남은 ${totalSlots - startSlot}세트 이어서 시작해요 (오늘 ${startSlot}/${totalSlots}세트 완료).`, { why: 'blocked' });
  }
  return ok;
}

/**
 * Appends `habitId` (and its chain) to the end of the active native run with zero interruption to the current step,
 * timer, or Do Not Disturb state.
 */
export function appendRoutineRun(habitId: string, longBreak: LongBreakRule = DEFAULT_LONG_BREAK): boolean {
  if (blockHabitRun()) return false;
  if (!guard?.routineAppend) {
    showToast('이 기능은 새 버전을 설치한 뒤에 쓸 수 있어요.', { why: 'blocked' });
    return false;
  }
  const steps = stepsFrom(habitId, longBreak);
  if (!steps.length) {
    showToast('오늘 할 루틴이 남아 있지 않아요.', { why: 'blocked' });
    return false;
  }
  const currentIdx = resolveActiveStepIndex(state);
  const queuedIds = queuedRoutineIds(state);
  const toAdd = state.active ? steps.filter((step) => !queuedIds.has(step.id)) : steps;
  if (state.active && !toAdd.length) {
    showToast('이미 이어서 실행할 목록에 들어 있어요.', { why: 'blocked' });
    return false;
  }
  const prevTotal = state.active ? state.total : 0;
  followAllowedApps();
  try {
    guard.routineAppend(JSON.stringify(steps));
  } catch {
    showToast('다음 루틴을 이어서 예약하지 못했어요.', { tone: 'error' });
    return false;
  }
  if (!state.active) {
    activeSteps = steps;
  } else if (currentIdx >= 0) {
    activeSteps = [...activeSteps, ...toAdd];
  }
  if (activeRunMeta) {
    const addedMeta = buildRoutineRunMeta(toAdd, planHabits(), activeRunMeta.startedDate).focusSteps;
    saveActiveRunMeta({
      ...activeRunMeta,
      focusSteps: [...activeRunMeta.focusSteps, ...addedMeta],
    });
  }
  refreshRun();
  if (prevTotal > 0 && state.active && state.total === prevTotal) {
    showToast('이미 이어서 실행할 목록에 들어 있어요.', { why: 'blocked' });
    return false;
  }
  const name = steps[0].name;
  showToast(`‘${name}’ 루틴을 이어서 실행하도록 예약했어요.`, { why: 'unseen' });
  return true;
}

/**
 * Switches immediately to `habitId` (and its chain) without ending the run first, so Do Not Disturb / quiet mode
 * stays continuously active across the transition.
 */
export function switchRoutineRun(
  habitId: string,
  longBreak?: LongBreakRule,
  options?: { includeStartIfDone?: boolean },
): boolean {
  return startRoutineRun(habitId, longBreak, options);
}

export function finishRunStep(): void {
  try { guard?.routineDone?.(); } catch { /* Nothing to finish. */ }
  refreshRun();
}

/**
 * Skips the current step of an active routine run without recording it as completed: restarts the engine on the
 * remaining steps in the chain, or stops the run cleanly if it was the last step.
 */
export function skipRunStep(run: RunState): void {
  if (!run.active) return;
  const knownIdx = resolveActiveStepIndex(run);
  const remaining = knownIdx >= 0
    ? activeSteps.slice(knownIdx + 1)
    : (isBreakStepId(run.id) ? [] : stepsFrom(run.id).slice(1));
  if (!isBreakStepId(run.id) && activeRunMeta) {
    const nextIdx = activeRunMeta.focusSteps.findIndex(
      (step, idx) => idx >= activeRunMeta!.consumedFocusSteps && step.stepId === run.id,
    );
    if (nextIdx >= 0) {
      const nextFocusSteps = [...activeRunMeta.focusSteps];
      nextFocusSteps.splice(nextIdx, 1);
      saveActiveRunMeta({ ...activeRunMeta, focusSteps: nextFocusSteps });
    }
  }
  try {
    if (remaining.length > 0 && guard?.routineStart) {
      activeSteps = remaining;
      guard.routineStart(JSON.stringify(remaining), allowedPackages());
      say(`‘${run.name}’ 단계를 건너뛰었어요.`);
    } else {
      activeSteps = [];
      guard?.routineStop?.();
      showToast(`‘${run.name}’ 단계를 건너뛰고 루틴을 마쳤어요.`, { why: 'unseen' });
    }
  } catch {
    showToast('단계를 건너뛰지 못했어요.', { tone: 'error' });
  }
  refreshRun();
}

export function stopRoutineRun(): void {
  const prevRun = state;
  const prevSteps = activeSteps;
  const metaSnap = activeRunMeta;
  activeSteps = [];
  // Keep `activeRunMeta` intact until `useRoutineReconcile` drains any just-finished steps so nothing is lost.
  try { guard?.routineStop?.(); } catch { /* Nothing to stop. */ }
  refreshRun();

  if (!prevRun.active || !metaSnap) return;
  const today = metaSnap.startedDate || todayKeyNow();
  const progress = getTodayPomodoroProgress(today);
  const completedFocusInRun = prevSteps.length > 0 && prevRun.index > 0
    ? prevSteps.slice(0, Math.min(prevRun.index, prevSteps.length)).filter((step) => !isBreakStepId(step.id)).length
    : 0;

  if (metaSnap.kind === 'rotation' && metaSnap.groupId) {
    const storedSlots = progress.groups[metaSnap.groupId]?.completedSlots ?? 0;
    const completedNow = Math.max(storedSlots, (metaSnap.groupStartOffset ?? 0) + completedFocusInRun);
    const total = metaSnap.groupTotalSlots ?? null;
    const remaining = total !== null ? Math.max(0, total - completedNow) : null;
    const summary = buildStopSummaryToast(completedNow, remaining);
    if (summary) showToast(summary, { why: 'unseen' });
    return;
  }

  if (metaSnap.kind === 'routine' && !isBreakStepId(prevRun.id)) {
    const stepMeta = metaSnap.focusSteps.find((step) => step.stepId === prevRun.id);
    if (stepMeta?.totalSetsForHabit && stepMeta.totalSetsForHabit > 1) {
      const stored = progress.habits[prevRun.id]?.completedSets ?? 0;
      const doneInRunForHabit = prevSteps.slice(0, Math.min(prevRun.index, prevSteps.length))
        .filter((step) => step.id === prevRun.id).length;
      const completedNow = Math.min(stepMeta.totalSetsForHabit, Math.max(stored, doneInRunForHabit));
      const remaining = Math.max(0, stepMeta.totalSetsForHabit - completedNow);
      const summary = buildStopSummaryToast(completedNow, remaining);
      if (summary) showToast(summary, { why: 'unseen' });
    }
  }
}

/** True on an APK whose routine engine can pause. */
export const routinePauseAvailable = (): boolean => !!guard?.routinePause;

/** Pauses the routine in progress (apps open freely; it ends by itself if left paused for an hour), or resumes it. */
export function toggleRoutinePause(paused: boolean): void {
  try {
    if (paused) guard?.routineResume?.();
    else guard?.routinePause?.();
  } catch {
    // Nothing to pause or resume.
  }
  refreshRun();
}
