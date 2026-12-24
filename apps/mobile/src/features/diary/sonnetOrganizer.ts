// Race-safe coordinator that automatically sends a review week's raw mistake notes to Claude Sonnet
// (`claude-sonnet-5-6`), numbers and summarizes them for Saturday review, and detects recurring patterns.
import { useCallback, useSyncExternalStore } from 'react';

import { type AiResult, runAi } from '@/features/ai/client';
import { AiError, type AiErrorKind } from '@/features/ai/errors';
import { readKey } from '@/features/ai/keyStore';
import type { AiModelId } from '@/features/ai/models';
import {
  MEMO_SEND_LIMIT,
  MISTAKE_MEMO_ORGANIZE_SYSTEM,
  MISTAKE_ORGANIZE_SYSTEM,
  mistakeMemoOrganizeUser,
  mistakeOrganizeUser,
} from '@/features/ai/prompts';
import {
  MAX_ORGANIZED_MEMO_CHARS,
  mistakeMemoOrganizeSchema,
  mistakeOrganizeSchema,
  type OrganizedMistakeMemo,
  type OrganizedMistakeWeek,
} from '@/features/ai/schemas';
import { nowContext } from '@/features/ai/time';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, Temporal } from '@/lib/dates';
import { registerAccountStoreReload, registerAccountStoreReset } from '@/lib/localStore';

import { collectWrittenPlansForMemo, mistakesForWeek, priorWeekMistakeContext } from './model';
import {
  applySonnetOrganizedWeek,
  getMistakeStore,
  getWeeklyMemo,
  saveWeeklyMemo,
} from './store';

/** Mistake Note organization is explicitly pinned to Claude Sonnet. */
export const MISTAKE_ORGANIZER_MODEL: AiModelId = 'claude-sonnet-5-6';
const FOLLOW_UP_ORGANIZE_DEBOUNCE_MS = 2500;

export interface WeekOrganizerStatus {
  running: boolean;
  errorKind: AiErrorKind | null;
  errorDetail: string | null;
  lastResult: Pick<AiResult<OrganizedMistakeWeek>, 'model' | 'usage'> | null;
}

export interface MemoOrganizerStatus {
  running: boolean;
  errorKind: AiErrorKind | null;
  errorDetail: string | null;
  lastResult: Pick<AiResult<OrganizedMistakeMemo>, 'model' | 'usage'> | null;
}

const IDLE_STATUS: WeekOrganizerStatus = {
  running: false,
  errorKind: null,
  errorDetail: null,
  lastResult: null,
};

const IDLE_MEMO_STATUS: MemoOrganizerStatus = {
  running: false,
  errorKind: null,
  errorDetail: null,
  lastResult: null,
};

const statuses = new Map<string, WeekOrganizerStatus>();
const organizingWeeks = new Set<string>();
const controllers = new Map<string, AbortController>();
const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const runGenerations = new Map<string, number>();
const listeners = new Set<() => void>();

const memoStatuses = new Map<string, MemoOrganizerStatus>();
const memoControllers = new Map<string, AbortController>();
const memoListeners = new Set<() => void>();

function subscribeWeekOrganizer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getIdleWeekOrganizerSnapshot(): WeekOrganizerStatus {
  return IDLE_STATUS;
}

function subscribeMemoOrganizer(listener: () => void): () => void {
  memoListeners.add(listener);
  return () => {
    memoListeners.delete(listener);
  };
}

function getIdleMemoOrganizerSnapshot(): MemoOrganizerStatus {
  return IDLE_MEMO_STATUS;
}

export function isWeekOrganizing(weekSaturday: string): boolean {
  return organizingWeeks.has(weekSaturday);
}

function notify() {
  listeners.forEach((listener) => listener());
}

function notifyMemo() {
  memoListeners.forEach((listener) => listener());
}

function setMemoStatus(week: string, next: MemoOrganizerStatus) {
  memoStatuses.set(week, next);
  notifyMemo();
}

function setStatus(weekSaturday: string, next: WeekOrganizerStatus) {
  statuses.set(weekSaturday, next);
  notify();
}

function bumpGeneration(weekSaturday: string): number {
  const next = (runGenerations.get(weekSaturday) ?? 0) + 1;
  runGenerations.set(weekSaturday, next);
  return next;
}

function abortInFlight(weekSaturday: string): void {
  const timer = debounceTimers.get(weekSaturday);
  if (timer) {
    clearTimeout(timer);
    debounceTimers.delete(weekSaturday);
  }
  const controller = controllers.get(weekSaturday);
  if (controller) {
    controller.abort();
    controllers.delete(weekSaturday);
  }
  organizingWeeks.delete(weekSaturday);
}

/** Aborts every pending timer/request and wipes UI status on sign-out, account switch, or backup restore. */
export function resetAllWeekOrganizers(): void {
  for (const [week] of debounceTimers) bumpGeneration(week);
  for (const [week] of controllers) bumpGeneration(week);
  for (const [week] of statuses) bumpGeneration(week);
  for (const timer of debounceTimers.values()) clearTimeout(timer);
  debounceTimers.clear();
  for (const controller of controllers.values()) controller.abort();
  controllers.clear();
  organizingWeeks.clear();
  if (statuses.size > 0) {
    statuses.clear();
    notify();
  }
  for (const controller of memoControllers.values()) controller.abort();
  memoControllers.clear();
  if (memoStatuses.size) {
    memoStatuses.clear();
    notifyMemo();
  }
}

registerAccountStoreReset(resetAllWeekOrganizers);
registerAccountStoreReload(resetAllWeekOrganizers);

export function useWeekOrganizerStatus(weekSaturday: string): WeekOrganizerStatus {
  const getSnapshot = useCallback(
    () => statuses.get(weekSaturday) ?? IDLE_STATUS,
    [weekSaturday],
  );
  return useSyncExternalStore(
    subscribeWeekOrganizer,
    getSnapshot,
    getIdleWeekOrganizerSnapshot,
  );
}

export function clearWeekOrganizerError(weekSaturday: string): void {
  const current = statuses.get(weekSaturday);
  if (!current || (!current.errorKind && !current.errorDetail)) return;
  setStatus(weekSaturday, { ...current, errorKind: null, errorDetail: null });
}

export function cancelWeekOrganization(weekSaturday: string): void {
  bumpGeneration(weekSaturday);
  abortInFlight(weekSaturday);
  const current = statuses.get(weekSaturday);
  if (current && (current.running || current.errorKind || current.errorDetail)) {
    setStatus(weekSaturday, { ...current, running: false, errorKind: null, errorDetail: null });
  }
}

export interface OrganizeWeekOptions {
  /** Silent background auto-trigger (skips cleanly when no API key is saved). */
  silent?: boolean;
  /** Optional debounce in ms when rapidly capturing multiple mistakes in a row. */
  delayMs?: number;
}

/**
 * Organizes all mistake notes belonging to `weekSaturday` using Claude Sonnet.
 * Immediately invalidates/aborts any stale in-flight run before debouncing so concurrent additions or edits
 * can never be overwritten by an earlier response.
 */
export function scheduleWeekOrganization(weekSaturday: string, options: OrganizeWeekOptions = {}): void {
  const { silent = false, delayMs = 0 } = options;
  bumpGeneration(weekSaturday);
  abortInFlight(weekSaturday);
  const current = statuses.get(weekSaturday);
  if (current?.running) {
    setStatus(weekSaturday, { ...current, running: false });
  }
  if (delayMs > 0) {
    const timer = setTimeout(() => {
      debounceTimers.delete(weekSaturday);
      void organizeWeekWithSonnet(weekSaturday, { silent });
    }, delayMs);
    debounceTimers.set(weekSaturday, timer);
    return;
  }
  void organizeWeekWithSonnet(weekSaturday, { silent });
}

export async function organizeWeekWithSonnet(
  weekSaturday: string,
  options: { silent?: boolean } = {},
): Promise<boolean> {
  const { silent = false } = options;
  // Claim a fresh generation and abort any prior run synchronously BEFORE awaiting readKey().
  const generation = bumpGeneration(weekSaturday);
  abortInFlight(weekSaturday);

  const key = await readKey();
  if (runGenerations.get(weekSaturday) !== generation) return false;

  const snapshot = getMistakeStore();
  const entries = mistakesForWeek(snapshot, weekSaturday);
  if (entries.length === 0) {
    clearWeekOrganizerError(weekSaturday);
    return false;
  }

  if (!key) {
    if (!silent) {
      setStatus(weekSaturday, {
        running: false,
        errorKind: 'no_key',
        errorDetail: null,
        lastResult: statuses.get(weekSaturday)?.lastResult ?? null,
      });
    }
    return false;
  }

  const controller = new AbortController();
  controllers.set(weekSaturday, controller);
  // Track transient in-flight state in memory rather than writing/syncing the mistake store on every run.
  organizingWeeks.add(weekSaturday);
  setStatus(weekSaturday, {
    running: true,
    errorKind: null,
    errorDetail: null,
    lastResult: statuses.get(weekSaturday)?.lastResult ?? null,
  });

  const sentRawById = new Map(entries.map((entry) => [entry.id, entry.rawText]));

  try {
    const zone = deviceTimeZone();
    const now = nowContext(Temporal.Now.instant(), zone, getPersonalPrefs().dayStartHour);
    const prior = priorWeekMistakeContext(snapshot, weekSaturday);
    const userMessage = mistakeOrganizeUser(
      now,
      weekSaturday,
      entries.map((entry) => ({ id: entry.id, date: entry.date, rawText: entry.aiRawPart ?? entry.rawText })),
      prior,
    );
    const result = await runAi<OrganizedMistakeWeek>({
      feature: 'mistakeOrganize',
      system: MISTAKE_ORGANIZE_SYSTEM,
      user: userMessage,
      schema: mistakeOrganizeSchema(entries.map((entry) => entry.id)),
      effort: 'low',
      signal: controller.signal,
      modelOverride: MISTAKE_ORGANIZER_MODEL,
    });

    if (runGenerations.get(weekSaturday) !== generation) return false;

    // Compare before applying: splitting one note into several mistakes changes ids, and deleting an entry
    // must never trigger a re-run. Only re-organize if a new mistake was added or an existing one was edited.
    const entriesBeforeApply = mistakesForWeek(getMistakeStore(), weekSaturday);
    const hasAddedOrEdited = entriesBeforeApply.some(
      (entry) => !sentRawById.has(entry.id) || sentRawById.get(entry.id) !== entry.rawText,
    );
    applySonnetOrganizedWeek(weekSaturday, result.data, sentRawById);
    setStatus(weekSaturday, {
      running: false,
      errorKind: null,
      errorDetail: null,
      lastResult: { model: result.model, usage: result.usage },
    });

    // If the user added or edited another mistake in this week while Sonnet was working, organize once more.
    if (hasAddedOrEdited) {
      scheduleWeekOrganization(weekSaturday, { silent: true, delayMs: FOLLOW_UP_ORGANIZE_DEBOUNCE_MS });
    }
    return true;
  } catch (error) {
    if (runGenerations.get(weekSaturday) !== generation) return false;
    const kind = error instanceof AiError ? error.kind : 'server';
    const detail = error instanceof AiError ? error.detail : null;
    if (kind === 'cancelled') {
      setStatus(weekSaturday, {
        running: false,
        errorKind: null,
        errorDetail: null,
        lastResult: statuses.get(weekSaturday)?.lastResult ?? null,
      });
      return false;
    }
    setStatus(weekSaturday, {
      running: false,
      errorKind: kind,
      errorDetail: detail,
      lastResult: statuses.get(weekSaturday)?.lastResult ?? null,
    });
    return false;
  } finally {
    if (controllers.get(weekSaturday) === controller) {
      controllers.delete(weekSaturday);
      organizingWeeks.delete(weekSaturday);
    }
  }
}

export function useMemoOrganizerStatus(week: string): MemoOrganizerStatus {
  return useSyncExternalStore(
    subscribeMemoOrganizer,
    () => memoStatuses.get(week) ?? IDLE_MEMO_STATUS,
    getIdleMemoOrganizerSnapshot,
  );
}

export function clearMemoOrganizerError(week: string): void {
  const status = memoStatuses.get(week);
  if (status?.errorKind) setMemoStatus(week, { ...status, errorKind: null, errorDetail: null });
}

export function cancelMemoOrganization(week: string): void {
  memoControllers.get(week)?.abort();
  memoControllers.delete(week);
  const status = memoStatuses.get(week);
  if (status) setMemoStatus(week, { ...status, running: false, errorKind: null, errorDetail: null });
}

export type OrganizeMemoResult =
  | { ok: true; previousMemo: string; organizedMemo: string }
  | { ok: false; reason: 'empty' | 'tooLong' | 'cancelled' | 'error' };

/** Each request, its status and its undo belong to the Saturday the owner opened. */
export async function organizeMistakeMemoWithSonnet(weekSaturday: string): Promise<OrganizeMemoResult> {
  memoControllers.get(weekSaturday)?.abort();
  const controller = new AbortController();
  memoControllers.set(weekSaturday, controller);
  const lastResult = memoStatuses.get(weekSaturday)?.lastResult ?? null;
  const idle = { ...IDLE_MEMO_STATUS, lastResult };
  setMemoStatus(weekSaturday, { ...idle, running: true });
  try {
    const key = await readKey();
    if (controller.signal.aborted) return { ok: false, reason: 'cancelled' };
    const existingMemo = getWeeklyMemo(weekSaturday);
    const entries = mistakesForWeek(getMistakeStore(), weekSaturday);
    const writtenPlans = collectWrittenPlansForMemo(entries);
    if (writtenPlans.length === 0 && !existingMemo.trim()) {
      setMemoStatus(weekSaturday, idle);
      return { ok: false, reason: 'empty' };
    }
    if (existingMemo.trim().length > MEMO_SEND_LIMIT) {
      setMemoStatus(weekSaturday, idle);
      return { ok: false, reason: 'tooLong' };
    }
    if (!key) {
      setMemoStatus(weekSaturday, { ...idle, errorKind: 'no_key' });
      return { ok: false, reason: 'error' };
    }
    const zone = deviceTimeZone();
    const now = nowContext(Temporal.Now.instant(), zone, getPersonalPrefs().dayStartHour);
    const userMessage = mistakeMemoOrganizeUser(now, weekSaturday, existingMemo, writtenPlans);
    const result = await runAi<OrganizedMistakeMemo>({
      feature: 'mistakeMemoOrganize',
      system: MISTAKE_MEMO_ORGANIZE_SYSTEM,
      user: userMessage,
      schema: mistakeMemoOrganizeSchema(),
      effort: 'low',
      signal: controller.signal,
      modelOverride: MISTAKE_ORGANIZER_MODEL,
    });

    if (controller.signal.aborted) return { ok: false, reason: 'cancelled' };
    if (getWeeklyMemo(weekSaturday) !== existingMemo) {
      setMemoStatus(weekSaturday, idle);
      return { ok: false, reason: 'cancelled' };
    }
    if (result.data.memo.length > MAX_ORGANIZED_MEMO_CHARS) {
      setMemoStatus(weekSaturday, { ...idle, lastResult: { model: result.model, usage: result.usage } });
      return { ok: false, reason: 'tooLong' };
    }
    saveWeeklyMemo(weekSaturday, result.data.memo, existingMemo);
    setMemoStatus(weekSaturday, { ...idle, lastResult: { model: result.model, usage: result.usage } });
    return { ok: true, previousMemo: existingMemo, organizedMemo: result.data.memo };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, reason: 'cancelled' };
    const kind = error instanceof AiError ? error.kind : 'server';
    const detail = error instanceof AiError ? error.detail : null;
    if (kind === 'cancelled') {
      setMemoStatus(weekSaturday, idle);
      return { ok: false, reason: 'cancelled' };
    }
    setMemoStatus(weekSaturday, { ...idle, errorKind: kind, errorDetail: detail });
    return { ok: false, reason: 'error' };
  } finally {
    if (memoControllers.get(weekSaturday) === controller) memoControllers.delete(weekSaturday);
  }
}
