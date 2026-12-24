import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { registerAccountStoreReset } from '@/lib/localStore';

import type { AiResult } from './client';
import { AiError, type AiErrorKind } from './errors';

export type AiRequestStatus = 'idle' | 'loading' | 'done' | 'error';

export type AiRequestState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; result: AiResult<T> }
  | { status: 'error'; kind: AiErrorKind; detail: string | null };

interface AiChannelEntry<T = unknown> {
  state: AiRequestState<T>;
  controller: AbortController | null;
  listeners: Set<() => void>;
}

const IDLE_STATE: AiRequestState<never> = Object.freeze({ status: 'idle' });
const MAX_CACHED_CHANNELS = 50;
const channels = new Map<string, AiChannelEntry>();
const globalListeners = new Set<() => void>();

const STATUS_PRIORITY: Record<AiRequestStatus, number> = {
  idle: 0,
  error: 1,
  done: 2,
  loading: 3,
};

function evictOverflowChannels(): void {
  if (channels.size <= MAX_CACHED_CHANNELS) return;
  for (const [key, entry] of channels) {
    if (channels.size <= MAX_CACHED_CHANNELS) break;
    if (entry.controller === null && entry.state.status !== 'loading' && entry.listeners.size === 0) {
      channels.delete(key);
    }
  }
}

function getOrCreateChannel<T>(channelKey: string): AiChannelEntry<T> {
  let entry = channels.get(channelKey);
  if (entry) {
    // Refresh LRU recency.
    channels.delete(channelKey);
    channels.set(channelKey, entry);
    return entry as AiChannelEntry<T>;
  }
  entry = { state: IDLE_STATE, controller: null, listeners: new Set() };
  channels.set(channelKey, entry);
  evictOverflowChannels();
  return entry as AiChannelEntry<T>;
}

function emitChannel<T>(entry: AiChannelEntry<T>, next: AiRequestState<T>): void {
  entry.state = next;
  entry.listeners.forEach((listener) => listener());
  globalListeners.forEach((listener) => listener());
}

function pruneIfIdle(channelKey: string, entry: AiChannelEntry): void {
  if (entry.state.status === 'idle' && entry.controller === null && entry.listeners.size === 0) {
    channels.delete(channelKey);
    return;
  }
  evictOverflowChannels();
}

/**
 * Current status of a persistent AI channel. When no exact match exists, aggregates any `<channelKey>:*`
 * sub-channels (e.g. `breakdown:<taskId>` queried as `'breakdown'`) by highest priority (`loading > done > error > idle`).
 */
export function getAiChannelStatus(channelKey: string): AiRequestStatus {
  const exact = channels.get(channelKey);
  if (exact) return exact.state.status;
  const prefix = `${channelKey}:`;
  let best: AiRequestStatus = 'idle';
  for (const [key, entry] of channels) {
    if (!key.startsWith(prefix)) continue;
    const status = entry.state.status;
    if (STATUS_PRIORITY[status] > STATUS_PRIORITY[best]) best = status;
  }
  return best;
}

/** The weekly review. It is on disk once it is done (features/ai/prefs.ts), and a failed one had nothing typed. */
export const REVIEW_CHANNEL = 'review';

/** Whether a channel is waiting for its answer, or keeps in memory an answer or the text of a failed request. */
export const channelWaits = (key: string, status: AiRequestStatus): boolean =>
  status === 'loading' || (status !== 'idle' && key !== REVIEW_CHANNEL);

export function aiChannelsWaiting(): boolean {
  return [...channels].some(([key, { state }]) => channelWaits(key, state.status));
}

/** Reads the current typed state snapshot of a named AI channel. */
export function getAiChannelState<T>(channelKey: string): AiRequestState<T> {
  return (channels.get(channelKey)?.state as AiRequestState<T> | undefined) ?? IDLE_STATE;
}

function subscribeGlobalChannels(listener: () => void): () => void {
  globalListeners.add(listener);
  return () => {
    globalListeners.delete(listener);
  };
}

/** Subscribes to the live status of a named AI channel (or `<channelKey>:*` family) for hub badges. */
export function useAiChannelStatus(channelKey: string): AiRequestStatus {
  const getSnapshot = useCallback(() => getAiChannelStatus(channelKey), [channelKey]);
  return useSyncExternalStore(subscribeGlobalChannels, getSnapshot, getSnapshot);
}

/** Aborts and clears all persistent AI channels (invoked on account sign-out/switch). */
export function resetAllAiChannels(): void {
  for (const [key, entry] of channels) {
    entry.controller?.abort();
    entry.controller = null;
    entry.state = IDLE_STATE;
    entry.listeners.forEach((listener) => listener());
    if (entry.listeners.size === 0) channels.delete(key);
  }
  globalListeners.forEach((listener) => listener());
}

registerAccountStoreReset(resetAllAiChannels);

/**
 * Runs one AI request at a time for a screen: a new run cancels the previous one and `cancel` stops it.
 * - When `channelKey` is omitted: state is local to the component and unmounting aborts any in-flight request.
 * - When `channelKey` is provided: state and the active `AbortController` live in a module-level map so leaving
 *   the screen lets the request finish in the background and returning resumes live loading, results, or errors.
 */
export function useAiRequest<T>(channelKey?: string) {
  const [localState, setLocalState] = useState<AiRequestState<T>>(IDLE_STATE);
  const localController = useRef<AbortController | null>(null);

  useEffect(() => () => {
    localController.current?.abort();
    localController.current = null;
  }, []);

  const subscribe = useCallback((listener: () => void) => {
    if (!channelKey) return () => {};
    const entry = getOrCreateChannel<T>(channelKey);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      pruneIfIdle(channelKey, entry);
    };
  }, [channelKey]);

  const getSnapshot = useCallback((): AiRequestState<T> => {
    if (!channelKey) return IDLE_STATE;
    return (channels.get(channelKey)?.state as AiRequestState<T> | undefined) ?? IDLE_STATE;
  }, [channelKey]);

  const channelState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const state = channelKey ? channelState : localState;

  const run = useCallback(async (request: (signal: AbortSignal) => Promise<AiResult<T>>) => {
    if (channelKey) {
      const entry = getOrCreateChannel<T>(channelKey);
      entry.controller?.abort();
      const current = new AbortController();
      entry.controller = current;
      emitChannel(entry, { status: 'loading' });
      try {
        const result = await request(current.signal);
        if (entry.controller !== current) return null;
        emitChannel(entry, { status: 'done', result });
        return result;
      } catch (error) {
        if (entry.controller !== current) return null;
        const kind = error instanceof AiError ? error.kind : 'server';
        const detail = error instanceof AiError ? error.detail : null;
        emitChannel(entry, kind === 'cancelled' ? IDLE_STATE : { status: 'error', kind, detail });
        return null;
      } finally {
        if (entry.controller === current) entry.controller = null;
        pruneIfIdle(channelKey, entry);
      }
    }

    localController.current?.abort();
    const current = new AbortController();
    localController.current = current;
    setLocalState({ status: 'loading' });
    try {
      const result = await request(current.signal);
      if (localController.current !== current) return null;
      setLocalState({ status: 'done', result });
      return result;
    } catch (error) {
      if (localController.current !== current) return null;
      const kind = error instanceof AiError ? error.kind : 'server';
      const detail = error instanceof AiError ? error.detail : null;
      setLocalState(kind === 'cancelled' ? IDLE_STATE : { status: 'error', kind, detail });
      return null;
    } finally {
      if (localController.current === current) localController.current = null;
    }
  }, [channelKey]);

  const cancel = useCallback(() => {
    if (channelKey) {
      const entry = channels.get(channelKey);
      if (!entry) return;
      entry.controller?.abort();
      entry.controller = null;
      emitChannel(entry, IDLE_STATE);
      pruneIfIdle(channelKey, entry);
      return;
    }
    localController.current?.abort();
    localController.current = null;
    setLocalState(IDLE_STATE);
  }, [channelKey]);

  const reset = useCallback(() => {
    if (channelKey) {
      const entry = channels.get(channelKey);
      if (!entry) return;
      entry.controller?.abort();
      entry.controller = null;
      emitChannel(entry, IDLE_STATE);
      pruneIfIdle(channelKey, entry);
      return;
    }
    setLocalState(IDLE_STATE);
  }, [channelKey]);

  return { state, run, cancel, reset };
}
