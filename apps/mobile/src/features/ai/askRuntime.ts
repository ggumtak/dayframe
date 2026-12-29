import { router } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';

import { claimedAccountId } from '@/data/client';
import { registerAccountStoreReset } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import type { Attachment } from './attachments';
import type { AiResult } from './client';
import { AI_ERROR_TEXT, AiError, type AiErrorKind } from './errors';
import { AI_ROUTES } from './routes';
import type { CommandAction, CommandReply } from './schemas';

export interface AskDraftAction {
  key: number;
  action: CommandAction;
  include: boolean;
}

export type AskRoomStatus = 'idle' | 'loading' | 'done' | 'error';

export interface AskRoomError {
  kind: AiErrorKind;
  detail: string | null;
}

/** What goes along with a message, chosen anew for each one. */
export interface AskChoice {
  attachment?: Attachment;
  shareWriting: boolean;
}

/** A submitted message. It belongs to its room until it is answered. Only in memory. */
export interface AskRequest extends AskChoice {
  text: string;
  previewOnly: boolean;
}

export const NO_CHOICE: AskChoice = Object.freeze({ attachment: undefined, shareWriting: false });

/** Every request made since the last `forgetChoices`. */
const withChoice = new Set<AskRequest>();

export function askRequest(text: string, previewOnly: boolean, choice: AskChoice): AskRequest {
  const request = { ...choice, text, previewOnly };
  withChoice.add(request);
  return request;
}

/**
 * What is private is chosen for what the screen shows at that moment, so it lives as long as that. Every request made so
 * far keeps its text only, whichever room or state it is in, also one that is stopped or fails after this.
 */
export function forgetChoices(): void {
  withChoice.forEach((request) => Object.assign(request, NO_CHOICE));
  withChoice.clear();
}

export type AskUsageInfo = Pick<AiResult<unknown>, 'model' | 'usage'>;

export interface AskRoomRuntimeState {
  privateTurn?: { request: string; reply: string; at: number };
  status: AskRoomStatus;
  pendingPrompt: string;
  drafts: AskDraftAction[] | null;
  lastUsage: AskUsageInfo | null;
  error: AskRoomError | null;
  /** The one being answered, or the one that failed: what 다시 시도 sends. */
  lastSubmit: AskRequest | null;
  /** Ended without an answer, oldest first. */
  waiting: readonly AskRequest[];
  /** The one of them that stands in the message box. */
  boxed: AskRequest | null;
}

export interface AskGlobalSummary {
  activeCount: number;
  runningRoomIds: string[];
  pendingDraftCount: number;
  pendingRoomId: string | null;
}

export interface RunAskInBackgroundOptions {
  privateTurn?: boolean;
  signal?: AbortSignal;
  roomId: string;
  request: AskRequest;
  execute: (signal: AbortSignal) => Promise<AiResult<CommandReply>>;
  /**
   * Invoked after `execute` resolves whether `ask.tsx` is mounted or unmounted.
   * Return `false` to suppress the fallback background toast (e.g. when `onFinish` already showed an Undo toast),
   * or return a custom message string to display on the background toast.
   */
  onFinish: (
    result: AiResult<CommandReply>,
    context: { roomId: string; isMounted: boolean },
  ) => void | string | false | Promise<void | string | false>;
}

interface AskRoomEntry {
  state: AskRoomRuntimeState;
  controller: AbortController | null;
  draftsSeq: number;
  listeners: Set<() => void>;
}

const IDLE_ROOM_STATE: AskRoomRuntimeState = Object.freeze({
  status: 'idle',
  pendingPrompt: '',
  drafts: null,
  lastUsage: null,
  error: null,
  lastSubmit: null,
  waiting: [],
  boxed: null,
});

const EMPTY_SUMMARY: AskGlobalSummary = Object.freeze({
  activeCount: 0,
  runningRoomIds: [],
  pendingDraftCount: 0,
  pendingRoomId: null,
});

const rooms = new Map<string, AskRoomEntry>();
const globalListeners = new Set<() => void>();
let globalSummary: AskGlobalSummary = EMPTY_SUMMARY;
let draftSequence = 0;
let askScreenMountCount = 0;
let roomSwitcher: ((roomId: string) => void) | null = null;

function isIdleEntry(entry: AskRoomEntry): boolean {
  const { state } = entry;
  return entry.controller === null
    && state.status === 'idle'
    && state.pendingPrompt === ''
    && state.drafts === null
    && state.lastUsage === null
    && state.error === null
    && state.lastSubmit === null
    && state.waiting.length === 0;
}

function pruneIfUnused(roomId: string, entry: AskRoomEntry): void {
  if (entry.listeners.size === 0 && isIdleEntry(entry)) {
    rooms.delete(roomId);
  }
}

function getOrCreateRoom(roomId: string): AskRoomEntry {
  let entry = rooms.get(roomId);
  if (!entry) {
    entry = { state: IDLE_ROOM_STATE, controller: null, draftsSeq: 0, listeners: new Set() };
    rooms.set(roomId, entry);
  }
  return entry;
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function recomputeGlobalSummary(): boolean {
  const runningRoomIds: string[] = [];
  let pendingDraftCount = 0;
  let pendingRoomId: string | null = null;
  let latestDraftSeq = -1;

  for (const [roomId, entry] of rooms) {
    if (entry.state.status === 'loading') runningRoomIds.push(roomId);
    const count = entry.state.drafts?.length ?? 0;
    if (count > 0) {
      pendingDraftCount += count;
      if (entry.draftsSeq > latestDraftSeq) {
        latestDraftSeq = entry.draftsSeq;
        pendingRoomId = roomId;
      }
    }
  }

  const activeCount = runningRoomIds.length;
  if (
    globalSummary.activeCount === activeCount
    && globalSummary.pendingDraftCount === pendingDraftCount
    && globalSummary.pendingRoomId === pendingRoomId
    && arraysEqual(globalSummary.runningRoomIds, runningRoomIds)
  ) {
    return false;
  }

  globalSummary = activeCount === 0 && pendingDraftCount === 0 && pendingRoomId === null
    ? EMPTY_SUMMARY
    : { activeCount, runningRoomIds, pendingDraftCount, pendingRoomId };
  return true;
}

function emitRoom(roomId: string, entry: AskRoomEntry): void {
  entry.listeners.forEach((listener) => listener());
  if (recomputeGlobalSummary()) {
    globalListeners.forEach((listener) => listener());
  }
  pruneIfUnused(roomId, entry);
}

function updateRoom(roomId: string, updater: (prev: AskRoomRuntimeState) => AskRoomRuntimeState): AskRoomEntry {
  const entry = getOrCreateRoom(roomId);
  const next = updater(entry.state);
  if (Object.is(next, entry.state)) return entry;
  entry.state = next;
  emitRoom(roomId, entry);
  return entry;
}

function normalizeDrafts(drafts: AskDraftAction[] | null): AskDraftAction[] | null {
  return drafts && drafts.length > 0 ? drafts : null;
}

function openAskRoom(roomId: string): void {
  roomSwitcher?.(roomId);
  router.push(AI_ROUTES.ask);
}

/** Registered by `askChat.ts` so background completion toasts switch straight to the finished room. */
export function registerAskRoomSwitcher(fn: (roomId: string) => void): void {
  roomSwitcher = fn;
}

/** Tracks whether `AskAssistant` (`ask.tsx`) is currently mounted; call inside `useEffect(() => registerAskScreenMount(), [])`. */
export function registerAskScreenMount(): () => void {
  askScreenMountCount += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    askScreenMountCount = Math.max(0, askScreenMountCount - 1);
  };
}

export function isAskScreenMounted(): boolean {
  return askScreenMountCount > 0;
}

/** True while a room has a request without an answer, running or not. It exists only in memory. */
export function isAskRoomOccupied(roomId: string): boolean {
  const { status, lastSubmit, waiting } = getAskRoomRuntime(roomId);
  return status === 'loading' || waiting.length > 0 || (status === 'error' && !!lastSubmit);
}

/** True while a room has an in-flight request or unapplied drafts waiting for user confirmation. */
export function isAskRoomBusy(roomId: string): boolean {
  const entry = rooms.get(roomId);
  if (!entry) return false;
  return entry.state.status === 'loading' || (entry.state.drafts !== null && entry.state.drafts.length > 0);
}

export function getAskRoomRuntime(roomId: string): AskRoomRuntimeState {
  return rooms.get(roomId)?.state ?? IDLE_ROOM_STATE;
}

export function useAskRoomRuntime(roomId: string): AskRoomRuntimeState {
  const subscribe = useCallback((listener: () => void) => {
    const entry = getOrCreateRoom(roomId);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      pruneIfUnused(roomId, entry);
    };
  }, [roomId]);

  const getSnapshot = useCallback(() => getAskRoomRuntime(roomId), [roomId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function subscribeGlobal(listener: () => void): () => void {
  globalListeners.add(listener);
  return () => {
    globalListeners.delete(listener);
  };
}

export function getAskGlobalSummary(): AskGlobalSummary {
  return globalSummary;
}

/** True while a room holds something that is only in memory: a private answer, or a request without an answer. */
export function askRoomsKeepText(): boolean {
  return [...rooms].some(([roomId, { state }]) => !!state.privateTurn || isAskRoomOccupied(roomId));
}

export function useAskGlobalSummary(): AskGlobalSummary {
  return useSyncExternalStore(subscribeGlobal, getAskGlobalSummary, getAskGlobalSummary);
}

const without = (waiting: readonly AskRequest[], request: AskRequest) => waiting.filter((other) => other !== request);

/** The request ended without an answer. It waits for its room to be open with an empty message box. */
export function leaveUnanswered(roomId: string, request: AskRequest): void {
  updateRoom(roomId, (prev) => ({ ...prev, waiting: [...without(prev.waiting, request), request] }));
}

/** The newest waiting request, to be put into the message box. It still belongs to the room. */
export function boxUnanswered(roomId: string): AskRequest | null {
  const { boxed, waiting } = getAskRoomRuntime(roomId);
  const request = waiting.at(-1);
  if (boxed || !request) return null;
  updateRoom(roomId, (prev) => ({ ...prev, boxed: request }));
  return request;
}

/** What the box sends belongs to the room from then on, in place of the request that stood there. */
export function sendBoxed(roomId: string, request: AskRequest): void {
  updateRoom(roomId, (prev) => ({ ...prev, waiting: [...prev.waiting.filter((other) => other !== prev.boxed), request], boxed: request }));
}

/** The box is left with the text as it was, and with this chosen beside it. */
export function unboxUnanswered(roomId: string, choice: AskChoice): void {
  const { boxed } = getAskRoomRuntime(roomId);
  if (!boxed) return;
  withChoice.add(Object.assign(boxed, choice));
  updateRoom(roomId, (prev) => ({ ...prev, boxed: null }));
}

/** The request is being sent again, or the owner made something else of it in the box. */
export function dropUnanswered(roomId: string, request: AskRequest): void {
  if (!getAskRoomRuntime(roomId).waiting.includes(request)) return;
  updateRoom(roomId, (prev) => ({ ...prev, waiting: without(prev.waiting, request), boxed: prev.boxed === request ? null : prev.boxed }));
}

/**
 * Rooms may run concurrently while the screen is focused. Its signal
 * cancels outstanding requests on blur, without clearing completed drafts.
 * From here on the runtime holds the request: without an answer it is left to its room.
 */
export async function runAskInBackground(options: RunAskInBackgroundOptions): Promise<AiResult<CommandReply> | null> {
  const { roomId, request, execute, onFinish } = options;
  if (options.signal?.aborted) {
    leaveUnanswered(roomId, request);
    return null;
  }
  cancelAskRoom(roomId);
  const entry = getOrCreateRoom(roomId);

  const controller = new AbortController();
  // Signing out lets go of the account first and resets the rooms a little later: an answer in between belongs to nobody.
  const owner = claimedAccountId();
  const late = () => {
    if (entry.controller !== controller) return true;
    if (claimedAccountId() === owner) return false;
    clearAskRoomRuntime(roomId);
    return true;
  };
  entry.controller = controller;
  entry.draftsSeq = 0;
  entry.state = {
    status: 'loading',
    pendingPrompt: request.text,
    drafts: null,
    lastUsage: null,
    error: null,
    lastSubmit: request,
    waiting: entry.state.waiting,
    boxed: entry.state.boxed,
  };
  emitRoom(roomId, entry);

  const cancel = () => { if (entry.controller === controller) cancelAskRoom(roomId); };
  options.signal?.addEventListener('abort', cancel, { once: true });
  let result: AiResult<CommandReply>;
  try {
    result = await execute(controller.signal);
  } catch (error) {
    if (late()) return null;
    const kind: AiErrorKind = error instanceof AiError ? error.kind : 'server';
    const detail = !options.privateTurn && error instanceof AiError ? error.detail : null;
    if (kind === 'cancelled') {
      cancelAskRoom(roomId);
      return null;
    }
    entry.controller = null;
    updateRoom(roomId, (prev) => ({ ...prev, status: 'error', pendingPrompt: '', error: { kind, detail }, waiting: [...prev.waiting, request] }));
    if (!isAskScreenMounted()) {
      showToast(AI_ERROR_TEXT[kind].title, {
        tone: 'error',
        actionLabel: '확인',
        onAction: () => openAskRoom(roomId),
      });
    }
    return null;
  } finally {
    options.signal?.removeEventListener('abort', cancel);
  }

  if (late()) return null;
  entry.controller = null;
  updateRoom(roomId, (prev) => ({
    ...prev,
    status: 'done',
    ...(options.privateTurn ? { privateTurn: { request: request.text, reply: result.data.reply, at: Date.now() } } : {}),
    pendingPrompt: '',
    lastUsage: { model: result.model, usage: result.usage },
    error: null,
    lastSubmit: null,
  }));

  let toastHint: void | string | false = undefined;
  if (options.privateTurn) {
    // Keep both messages and any proposal out of the persistence callback.
    setAskRoomDrafts(roomId, result.data.actions.map((action, key) => ({ action: { ...action, localOnly: true }, key, include: true })));
    return result;
  }
  try {
    toastHint = await onFinish(result, { roomId, isMounted: isAskScreenMounted() });
  } catch (error) {
    console.warn('[askRuntime] onFinish handler failed', error);
  }

  if (!isAskScreenMounted() && toastHint !== false) {
    const hasDrafts = (rooms.get(roomId)?.state.drafts?.length ?? 0) > 0;
    const message = typeof toastHint === 'string' && toastHint.trim()
      ? toastHint
      : hasDrafts
        ? 'AI 제안이 준비됐어요.'
        : '에일리 답변이 도착했어요.';
    showToast(message, {
      actionLabel: hasDrafts ? '확인' : '열기',
      onAction: () => openAskRoom(roomId),
    });
  }

  return result;
}

/** Cancels any in-flight request for `roomId` and leaves it waiting there. */
export function cancelAskRoom(roomId: string): void {
  const entry = rooms.get(roomId);
  if (!entry?.controller) return;
  entry.controller.abort();
  entry.controller = null;
  updateRoom(roomId, (prev) => ({
    ...prev, status: 'idle', pendingPrompt: '', error: null, lastSubmit: null,
    waiting: prev.lastSubmit ? [...prev.waiting, prev.lastSubmit] : prev.waiting,
  }));
}

/** Replaces the pending draft actions for `roomId`. */
export function setAskRoomDrafts(roomId: string, drafts: AskDraftAction[] | null): void {
  const normalized = normalizeDrafts(drafts);
  const existing = rooms.get(roomId);
  if (!existing && !normalized) return;
  const entry = getOrCreateRoom(roomId);
  entry.draftsSeq = normalized ? ++draftSequence : 0;
  updateRoom(roomId, (prev) => ({ ...prev, drafts: normalized }));
}

/** Transforms the pending draft actions for `roomId`. */
export function updateAskRoomDrafts(
  roomId: string,
  updater: (prev: AskDraftAction[] | null) => AskDraftAction[] | null,
): void {
  const current = getAskRoomRuntime(roomId).drafts;
  setAskRoomDrafts(roomId, updater(current));
}

/** Clears an error banner on `roomId` while preserving drafts and usage. */
export function clearAskRoomError(roomId: string): void {
  const entry = rooms.get(roomId);
  if (!entry || entry.state.status !== 'error') return;
  updateRoom(roomId, (prev) => ({ ...prev, status: 'idle', error: null }));
}

/** Cancels any active request and wipes all transient runtime state for `roomId`. */
export function clearAskRoomRuntime(roomId: string): void {
  const entry = rooms.get(roomId);
  if (!entry) return;
  entry.controller?.abort();
  entry.controller = null;
  entry.draftsSeq = 0;
  entry.state = IDLE_ROOM_STATE;
  emitRoom(roomId, entry);
}

/** Aborts and clears all room runtimes (invoked on account sign-out/switch). */
export function resetAllAskRuntimes(): void {
  for (const [roomId, entry] of rooms) {
    entry.controller?.abort();
    entry.controller = null;
    entry.draftsSeq = 0;
    entry.state = IDLE_ROOM_STATE;
    entry.listeners.forEach((listener) => listener());
    if (entry.listeners.size === 0) rooms.delete(roomId);
  }
  if (recomputeGlobalSummary()) {
    globalListeners.forEach((listener) => listener());
  }
}

registerAccountStoreReset(resetAllAskRuntimes);
