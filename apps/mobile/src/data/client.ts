import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import {
  defaultShouldDehydrateQuery, dehydrate, focusManager, MutationCache, notifyManager, onlineManager, QueryCache, QueryClient, useIsMutating,
} from '@tanstack/react-query';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { transferKey } from '@/features/backup/offlineHistory';
import { recordError } from '@/features/diagnostics/errorLog';
import { markSynced } from '@/features/diagnostics/lastSync';
import { clearPendingQuickAdds } from '@/features/widget/store';
import {
  ApiFailure, errorMessage, MutationAbortedError, shouldRetryWrite, STALLED_WRITE_FAILURES, writeRetryDelay, WriteStallTracker,
} from '@/lib/api';
import { auth } from '@/lib/auth';
import { isConfigured } from '@/lib/env';
import { uuid } from '@/lib/ids';
import {
  eraseGrowth, eraseMeditation, eraseNotes, erasePlanning, erasePlanningDrafts, erasePlanningExtras, eraseReadingData, eraseSteps, eraseSkin, eraseWorkouts,
} from '@/features/sync/storage';
import { resetAccountLocalStores } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { observeConnectivity } from './connectivity';
import { provenHistoryQuery, trackHabitHistory } from './habitHistory';
import { keys } from './keys';
import { createCacheStorage } from './persistCache';
import { localOnly } from './persistTrim';
import { createPersistQueue } from './persistQueue';
import { SessionClaimGate, SettleQueue, untilNone } from './settleQueue';

const WEEK = 7 * 24 * 60 * 60 * 1000;

function handleFailure(error: unknown) {
  // A rejected refresh token cannot recover on its own; return to the sign-in screen.
  if (error instanceof ApiFailure && error.status === 401) void auth.signOut({ scope: 'local' });
}

// Android stops the timers of an app that is not in front, and with them the library's own word to the screens: a button
// tapped on the focus pill over another app changed the session, and the pill did not follow until the app was opened.
if (Platform.OS === 'android') {
  notifyManager.setScheduler(tell => { if (AppState.currentState === 'active') setTimeout(tell, 0); else queueMicrotask(tell); });
}

/** Reads that reach the Dayframe server (the app-update check may answer from GitHub instead). */
const fromServer = (queryKey: readonly unknown[]) => queryKey[0] !== keys.update[0] && !localOnly(queryKey);

/** Mutations explicitly cancelled by `clearLocalData()` so their in-flight or retrying promises never leak across accounts. */
const cancelledMutations = new WeakSet<object>();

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
    onSuccess: (_data, _variables, _context, mutation) => {
      if (cancelledMutations.has(mutation)) return;
      markSynced();
    },
    onError: (error, _variables, _context, mutation) => {
      if (error instanceof MutationAbortedError || cancelledMutations.has(mutation)) return;
      handleFailure(error);
      recordError(error, 'write', (mutation.options.mutationKey ?? []).join(' '));
      if (!mutation.options.meta?.silentError) showToast(errorMessage(error), { tone: 'error' });
      // Optimistic edits may no longer match the server, so reload what the screen shows (without hitting GitHub).
      void invalidateAppQueries();
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: WEEK,
      retry: (count, error) => !(error instanceof ApiFailure && error.status < 500) && count < 2,
    },
    mutations: {
      gcTime: WEEK,
      // A queued write is dropped only when the server answers that no retry can change (a 4xx other than
      // 401 and 429), or when the account was cleared. Unreachable (Wi-Fi without internet looks "connected"),
      // timed out, 5xx and 429 keep waiting with backoff; 401 waits for the owner to sign in again.
      retry: (_count, error) => shouldRetryWrite(error),
      retryDelay: (attempt, error) => writeRetryDelay(attempt, error),
    },
  },
});

// Only a completed network fetch grants full coverage. Mark before backup overlays can append local rows.
queryClient.getQueryCache().subscribe(trackHabitHistory);

/** Invalidates every server-backed app query without re-triggering the external GitHub update check. */
export const invalidateAppQueries = () =>
  queryClient.invalidateQueries({ predicate: (query) => fromServer(query.queryKey) });

// A write the server keeps answering with a 5xx retries forever and never reaches `onError`. After
// STALLED_WRITE_FAILURES answers in a row it is logged once and the tab bar shows "동기화 지연" until it lands.
const stalls = new WriteStallTracker();
let writesStalled = false;
const stallListeners = new Set<() => void>();

queryClient.getMutationCache().subscribe((event) => {
  if (event.mutation && cancelledMutations.has(event.mutation)) return;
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

const cacheStorage = createCacheStorage(AsyncStorage, CACHE_KEY, uuid);
const cacheWrites = createPersistQueue(
  snapshot => cacheStorage.write(snapshot, new Date().toISOString().slice(0, 10)),
  cacheStorage.removeClient,
  // Not about the undo on screen, which still works.
  () => showToast('기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.', { tone: 'error', why: 'blocked' }),
);

export const flushPersistedClient = cacheWrites.flush;
const persister = {
  persistClient: cacheWrites.persistClient,
  removeClient: cacheWrites.removeClient,
  async restoreClient() {
    const snapshot = await cacheStorage.restoreClient();
    cacheWrites.restored(snapshot);
    return snapshot;
  },
};

// Writes pause while the device is offline and resume, in order, when it reconnects.
// TanStack starts online. A cold, offline launch must not turn a proven local history into a
// failed refresh before the first connectivity event arrives.
if (Platform.OS === 'web') {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) onlineManager.setOnline(false);
} else {
  onlineManager.setOnline(false);
  onlineManager.setEventListener(setOnline => observeConnectivity(NetInfo.addEventListener, setOnline));
  AppState.addEventListener('change', (state) => {
    focusManager.setFocused(state === 'active');
    if (state !== 'active') void flushPersistedClient();
  });
}

export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister,
  // Never expire: the row also holds writes queued offline, which must survive any idle stretch.
  maxAge: Number.POSITIVE_INFINITY,
  buster: 'v1',
  // Queries can opt out of the on-disk cache with `meta: { persist: false }`.
  dehydrateOptions: {
    shouldDehydrateQuery: query => query.meta?.persist !== false
      && (defaultShouldDehydrateQuery(query) || provenHistoryQuery(query.queryKey, query.state.data)),
    // Keep every unfinished write, including one that is between retries, so closing the app loses nothing.
    shouldDehydrateMutation: (mutation) => mutation.state.status === 'pending',
  },
};

/**
 * Snapshot in-place progress before the next attachment can fail, even without a query notification. Best effort: with
 * a full disk the writes still have to reach the server. A failed save shows its own message and is tried again, and a
 * restart from an older snapshot repeats a write under the same ID. If no save worked until then, that repeat can undo
 * what was changed or deleted since.
 */
export async function checkpointWrites() {
  persister.persistClient({ timestamp: Date.now(), buster: persistOptions.buster ?? '',
    clientState: dehydrate(queryClient, persistOptions.dehydrateOptions) });
  await flushPersistedClient();
}

type Key = readonly unknown[];
const settleQueue = new SettleQueue();

/** Stops in-flight reads from landing on top of an optimistic edit. */
export const hold = (...queryKeys: Key[]) =>
  Promise.all(queryKeys.map((queryKey) => queryClient.cancelQueries({ queryKey })));

/**
 * Reloads from the server once the last queued write has landed. Reloading between queued writes
 * would briefly undo the optimistic edits of the ones still waiting, so intermediate invalidation keys
 * are accumulated and flushed together when the final write settles.
 */
export const settle = (...queryKeys: Key[]) => {
  const keysToInvalidate = settleQueue.collect(queryClient.isMutating({ mutationKey: ['write'] }), ...queryKeys);
  if (!keysToInvalidate) return undefined;
  return Promise.all(keysToInvalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
};

const sessionGate = new SessionClaimGate(isConfigured);
let writesHydrated = false;
let resumingCount = 0;

export const claimedAccountId = () => sessionGate.claimedAccountId;
let checkedTransfer: string | null = null;

// Run only after BOTH the session claim and query hydration. No file scan, network or startup wait.
// A device without an import needs just the small manifest lookup, once per signed-in session.
function restoreTransferIfReady(): void {
  const owner = claimedAccountId();
  if (!writesHydrated || !owner || owner === checkedTransfer) return;
  checkedTransfer = owner;
  void AsyncStorage.getItem(transferKey(owner)).then(async (marker) => {
    if (!marker || claimedAccountId() !== owner) return;
    const { hydrateTransfer } = await import('../features/backup/offline');
    await hydrateTransfer(owner);
  }).catch(() => {
    if (claimedAccountId() === owner) showToast('가져온 데이터를 열지 못했어요. 원본 파일을 보관해 주세요.', { tone: 'error' });
  });
}

/** Registers an in-flight `claimLocalData` / sign-out cleanup so `resumeWrites()` never races it. */
export function trackSessionClaim(claim: Promise<unknown>): void {
  sessionGate.trackClaim(claim);
}

/** Updates the active claimed account (or null on sign-out) and opens the initial startup gate. */
export function setClaimedAccount(accountId: string | null): void {
  sessionGate.setAccount(accountId);
  if (!accountId) checkedTransfer = null;
  restoreTransferIfReady();
}

/** Sends the writes left over from the last run, oldest first, then refreshes what the screens show. */
export async function resumeWrites(): Promise<void> {
  writesHydrated = true;
  resumingCount += 1;
  try {
    const accountAtStart = await sessionGate.waitReady();
    if (!accountAtStart) return;
    restoreTransferIfReady();
    const pending = queryClient.getMutationCache().getAll().filter((mutation) => mutation.state.status === 'pending');
    if (pending.length === 0) return;
    // The restored lists already carry these writes' optimistic edits. Marking them fresh stops screens from
    // refetching on mount, which would show the server's state from before the writes, until the reload below.
    const now = Date.now();
    for (const query of queryClient.getQueryCache().getAll()) {
      if (query.state.data !== undefined) query.setState({ dataUpdatedAt: now, isInvalidated: false });
    }
    await Promise.all(pending.map((mutation) => mutation.continue().catch(() => {})));
    if (sessionGate.claimedAccountId !== accountAtStart) return;
    await invalidateAppQueries();
  } finally {
    resumingCount = Math.max(0, resumingCount - 1);
  }
}

/** Resumes any pending writes after a sign-in that happened after initial cache hydration. */
export function resumePendingWritesIfReady(): void {
  if (!writesHydrated || resumingCount > 0 || !sessionGate.claimedAccountId) return;
  const hasPending = queryClient.getMutationCache().getAll().some((mutation) => mutation.state.status === 'pending');
  if (hasPending) void resumeWrites();
}

/** Number of optimistic writes currently in flight or queued while offline. */
export function usePendingWriteCount(): number {
  return useIsMutating({ mutationKey: ['write'] });
}

/**
 * Before a sign-out, which discards the queue: tries to send what is waiting, for at most `ms`, and resolves with the
 * ids of the writes still unsent. Offline it doesn't wait.
 */
export async function sendPendingWrites(ms: number): Promise<string[]> {
  const waiting = () => queryClient.isMutating({ mutationKey: ['write'] });
  const unsent = () => queryClient.getMutationCache().findAll({ mutationKey: ['write'], status: 'pending' })
    .map((mutation) => String(mutation.mutationId));
  if (!waiting() || !onlineManager.isOnline()) return unsent();
  resumePendingWritesIfReady();
  await untilNone(waiting, (notify) => queryClient.getMutationCache().subscribe(notify), ms);
  return unsent();
}

/** Explicit clears include owner-scoped records. Sign-out passes null after detaching the replica. */
export async function clearLocalData(eraseAccount: string | null = claimedAccountId()): Promise<void> {
  const previousOwner = claimedAccountId();
  const detach = import('../features/meditation/transport').then(async m => {
    if (previousOwner) await m.detachMeditation(previousOwner, previousOwner === eraseAccount);
    if (eraseAccount && previousOwner !== eraseAccount) await m.detachMeditation(eraseAccount, true);
  });
  setClaimedAccount(null);
  const abortedError = new MutationAbortedError();
  const mutations = queryClient.getMutationCache().getAll();
  for (const mutation of mutations) {
    cancelledMutations.add(mutation);
    // Neutralize any active/retrying Retryer so a sleeping backoff timer never runs under another account or loops on 401.
    mutation.setOptions({
      ...mutation.options,
      retry: false,
      mutationFn: () => Promise.reject(abortedError),
      onSuccess: undefined,
      onError: undefined,
      onSettled: undefined,
    });
  }
  queryClient.getMutationCache().clear();
  for (const mutation of mutations) {
    if (mutation.state.isPaused) void mutation.continue().catch(() => {});
  }
  settleQueue.clear();
  stalls.clear();
  if (writesStalled) {
    writesStalled = false;
    stallListeners.forEach((listener) => listener());
  }
  await queryClient.cancelQueries();
  queryClient.clear();
  await Promise.all([persister.removeClient(), clearPendingQuickAdds(), resetAccountLocalStores(),
    detach,
    eraseAccount ? Promise.all([
      AsyncStorage.removeItem('local/meditation-tab/' + eraseAccount),
      eraseGrowth(eraseAccount), eraseMeditation(eraseAccount), erasePlanning(eraseAccount), erasePlanningExtras(eraseAccount), erasePlanningDrafts(eraseAccount),
      eraseNotes(eraseAccount), eraseReadingData(eraseAccount), eraseSteps(eraseAccount), eraseSkin(eraseAccount), eraseWorkouts(eraseAccount),
      import('../features/planning/native').then(m => m.detachPlanning(eraseAccount, true)),
    ]) : undefined]);
}
