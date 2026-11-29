import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import {
  defaultShouldDehydrateQuery, focusManager, MutationCache, onlineManager, QueryCache, QueryClient, useIsMutating,
} from '@tanstack/react-query';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { recordError } from '@/features/diagnostics/errorLog';
import { markSynced } from '@/features/diagnostics/lastSync';
import { ApiFailure, errorMessage, shouldRetryWrite, STALLED_WRITE_FAILURES, writeRetryDelay, WriteStallTracker } from '@/lib/api';
import { auth } from '@/lib/auth';
import { resetAccountLocalStores } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { keys } from './keys';
import { serializePersistedClient } from './persistTrim';

const WEEK = 7 * 24 * 60 * 60 * 1000;

// Writes pause while the device is offline and resume, in order, when it reconnects.
// The browser already reports connectivity to TanStack Query; native needs NetInfo to do it.
if (Platform.OS !== 'web') {
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => setOnline(state.isConnected !== false)));
  AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
}

function handleFailure(error: unknown) {
  // A rejected refresh token cannot recover on its own; return to the sign-in screen.
  if (error instanceof ApiFailure && error.status === 401) void auth.signOut({ scope: 'local' });
}

/** Reads that reach the Dayframe server (the app-update check may answer from GitHub instead). */
const fromServer = (queryKey: readonly unknown[]) => queryKey[0] !== keys.update[0];

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onSuccess: (_data, query) => {
      if (fromServer(query.queryKey)) markSynced();
    },
    onError: (error, query) => {
      handleFailure(error);
      // Only answers from the server are logged; being offline is not a failure worth keeping.
      if (error instanceof ApiFailure && fromServer(query.queryKey)) recordError(error, 'read', query.queryKey.join(' '));
    },
  }),
  mutationCache: new MutationCache({
    onSuccess: () => markSynced(),
    onError: (error, _variables, _context, mutation) => {
      handleFailure(error);
      recordError(error, 'write', (mutation.options.mutationKey ?? []).join(' '));
      showToast(errorMessage(error), { tone: 'error' });
      // Optimistic edits may no longer match the server, so reload what the screen shows.
      void queryClient.invalidateQueries();
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: WEEK,
      retry: (count, error) => !(error instanceof ApiFailure && error.status < 500) && count < 2,
    },
    mutations: {
      gcTime: WEEK,
      // A queued write is dropped only when the server answers that no retry can change (a 4xx other than
      // 401 and 429). Unreachable (Wi-Fi without internet looks "connected"), timed out, 5xx and 429 keep
      // waiting with backoff; 401 waits for the owner to sign in again.
      retry: (_count, error) => shouldRetryWrite(error),
      retryDelay: (attempt, error) => writeRetryDelay(attempt, error),
    },
  },
});

// A write the server keeps answering with a 5xx retries forever and never reaches `onError`. After
// STALLED_WRITE_FAILURES answers in a row it is logged once and the tab bar shows "동기화 지연" until it lands.
const stalls = new WriteStallTracker();
let writesStalled = false;
const stallListeners = new Set<() => void>();

queryClient.getMutationCache().subscribe((event) => {
  if (event.type === 'updated' && event.action.type === 'failed') {
    const { mutation } = event;
    const error = event.action.error;
    if (stalls.failed(mutation.mutationId, error)) {
      recordError(error, 'write', [...(mutation.options.mutationKey ?? []), `${STALLED_WRITE_FAILURES}회 연속 실패`].join(' '));
    }
  } else if (event.type === 'removed' || (event.type === 'updated' && (event.action.type === 'success' || event.action.type === 'error'))) {
    stalls.settled(event.mutation.mutationId);
  } else {
    return;
  }
  if (stalls.stalled !== writesStalled) {
    writesStalled = stalls.stalled;
    stallListeners.forEach((listener) => listener());
  }
});

const subscribeStalls = (listener: () => void) => {
  stallListeners.add(listener);
  return () => { stallListeners.delete(listener); };
};
const stalledSnapshot = () => writesStalled;

/** True while a queued write has failed with a 5xx STALLED_WRITE_FAILURES times in a row. */
export function useWritesStalled(): boolean {
  return useSyncExternalStore(subscribeStalls, stalledSnapshot, stalledSnapshot);
}

export const CACHE_KEY = 'dayframe-query-cache';

export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister: createAsyncStoragePersister({
    storage: AsyncStorage, key: CACHE_KEY, throttleTime: 1000,
    // One row holds it all; keep it readable (see persistTrim.ts).
    serialize: (client) => serializePersistedClient(client, new Date().toISOString().slice(0, 10)),
  }),
  // Never expire: the row also holds writes queued offline, which must survive any idle stretch.
  maxAge: Number.POSITIVE_INFINITY,
  buster: 'v1',
  // Queries can opt out of the on-disk cache with `meta: { persist: false }`.
  dehydrateOptions: {
    shouldDehydrateQuery: (query) => defaultShouldDehydrateQuery(query) && query.meta?.persist !== false,
    // Keep every unfinished write, including one that is between retries, so closing the app loses nothing.
    shouldDehydrateMutation: (mutation) => mutation.state.status === 'pending',
  },
};

type Key = readonly unknown[];

/** Stops in-flight reads from landing on top of an optimistic edit. */
export const hold = (...queryKeys: Key[]) =>
  Promise.all(queryKeys.map((queryKey) => queryClient.cancelQueries({ queryKey })));

/**
 * Reloads from the server once the last queued write has landed. Reloading between queued writes
 * would briefly undo the optimistic edits of the ones still waiting.
 */
export const settle = (...queryKeys: Key[]) => (queryClient.isMutating({ mutationKey: ['write'] }) > 1
  ? undefined
  : Promise.all(queryKeys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))));

/** Sends the writes left over from the last run, oldest first, then refreshes what the screens show. */
export async function resumeWrites(): Promise<void> {
  const pending = queryClient.getMutationCache().getAll().filter((mutation) => mutation.state.status === 'pending');
  if (pending.length > 0) {
    // The restored lists already carry these writes' optimistic edits. Marking them fresh stops screens from
    // refetching on mount, which would show the server's state from before the writes, until the reload below.
    const now = Date.now();
    for (const query of queryClient.getQueryCache().getAll()) {
      if (query.state.data !== undefined) query.setState({ dataUpdatedAt: now, isInvalidated: false });
    }
  }
  await Promise.all(pending.map((mutation) => mutation.continue().catch(() => {})));
  await queryClient.invalidateQueries();
}

/** Number of optimistic writes currently in flight or queued while offline. */
export function usePendingWriteCount(): number {
  return useIsMutating({ mutationKey: ['write'] });
}

/** Forgets one account's data before another signs in on the same device. */
export async function clearLocalData(): Promise<void> {
  queryClient.getMutationCache().clear();
  queryClient.clear();
  await Promise.all([AsyncStorage.removeItem(CACHE_KEY), resetAccountLocalStores()]);
}
