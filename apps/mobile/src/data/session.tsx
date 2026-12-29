import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { flushWriters } from '@/features/notes/writer';
import { bindPreferences, preferenceOwnerKey, unbindPreferences } from '@/features/settings/accountPreferences';
import { usePreferenceSync } from '@/features/settings/usePreferenceSync';
import {
  bindRecords, detachRecords, onRecordChange, programSnapshot, recordOwner, recordOwnerKey, workoutSnapshot,
} from '@/features/sync/storage';
import { programRestEnd } from '@/features/workout/program/state';
import { programDiskPrefix } from '@/features/workout/program/replica';
import { useRecordSync } from '@/features/sync/useRecordSync';
import { useFilterNames } from '@/features/tasks/useFilterNames';
import { accountHere, accountLeft } from '@/features/widget/accountLeft';
import { dropWorkoutPill, resumeWorkoutPill, useWorkoutPill } from '@/features/workout/useWorkoutPill';
import { useWorkoutPresses } from '@/features/workout/useWorkoutPresses';
import { restAlert } from '@/features/workout/workoutPill';
import { api, errorMessage } from '@/lib/api';
import { liveOf, workoutPrefix } from '@/features/workout/state';
import { cancelAlert, scheduleAlert } from '@/lib/alerts';
import { auth, AUTH_STORAGE_KEY } from '@/lib/auth';
import { deviceTimeZone } from '@/lib/dates';
import { isConfigured } from '@/lib/env';
import type { NewTaskDate, User } from '@/lib/shared';
import { sessionOwner } from '@/lib/storedSession';
import { showToast } from '@/lib/toast';

import FocusLiveNotification from '../../modules/focus-live-notification';
import { clearLocalData, queryClient, resumePendingWritesIfReady, setClaimedAccount, trackSessionClaim } from './client';
import { keys } from './keys';
import { claimPlan } from './ownership';

export interface Account { id: string; email: string | null }

interface SessionValue { account: Account | null; isLoading: boolean; signOut: () => Promise<void> }

const SessionContext = createContext<SessionValue>({ account: null, isLoading: true, signOut: async () => {} });
const ACCOUNT_KEY = 'dayframe-account';

/** The account saved on this device, read without the network. Null only without a session; undefined: whose it is cannot be read. */
const storedAccount = (): Promise<Account | null | undefined> =>
  AsyncStorage.getItem(AUTH_STORAGE_KEY).then(sessionOwner, () => undefined);

// Cached lists and queued writes belong to one account. They are wiped only when a different
// account signs in or on an explicit sign-out, never because a token refresh failed while offline.
let ownership: Promise<void> = Promise.resolve();
async function detachAccount(previous: string | null) {
  dropWorkoutPill();
  // A note being typed is saved while its account is still the open one.
  if (previous) await flushWriters(previous);
  if (previous) await import('../features/meditation/transport').then(m => m.detachMeditation(previous, false));
  await detachRecords(previous);
  if (previous) await import('../features/planning/native').then(m => m.detachPlanning(previous));
}

function claimLocalData(account: Account, metadata?: unknown): Promise<void> {
  const open = recordOwner();
  // Before anything is awaited: what is still being saved must not bring its title back.
  if (open && open !== account.id) dropWorkoutPill();
  const claim = ownership.then(async () => {
    const found = await AsyncStorage.multiGet([ACCOUNT_KEY, recordOwnerKey, preferenceOwnerKey]);
    const [marker, records, preferences] = found.map(([, value]) => value);
    const { clear, previous } = claimPlan(account.id, { marker, records, preferences });
    if (clear) {
      await cancelAlert('workout');
      await detachAccount(previous);
      await clearLocalData(null);
    }
    await bindRecords(account.id, previous);
    await bindPreferences(account.id, previous, metadata);
    if (marker !== account.id) await AsyncStorage.setItem(ACCOUNT_KEY, account.id);
  });
  trackSessionClaim(claim);
  ownership = claim.catch(() => {});
  return claim;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [isLoading, setLoading] = useState(isConfigured);

  usePreferenceSync(account?.id);
  useRecordSync(account?.id);
  useFilterNames(account?.id);

  const owner = account?.id;
  // Planning's foreground observer, clock and device sync live in PlanningBridge (one per signed-in shell).

  // Observe durable rest changes even when the tab isn't mounted. A cold start
  // must not cancel an OS alarm while its local page is still loading.
  useEffect(() => {
    if (!owner) return;
    // An app that has the buttons sets it by itself, from what the status bar shows. One from before may have left some.
    if (FocusLiveNotification?.workoutPresses) {
      void cancelAlert('workout');
      return;
    }
    let last: number | undefined;
    function refresh(id: string) {
      const book = workoutSnapshot(id);
      if (book === undefined) return;
      const routine = book && liveOf(book);
      const programs = programSnapshot(id);
      const end = routine ? routine.rest?.end ?? 0 : programs && programRestEnd(programs);
      if (end == null) return;
      if (end === last) return;
      last = end;
      void (end > Date.now() ? scheduleAlert('workout', end, restAlert.title, restAlert.body) : cancelAlert('workout'));
    }
    refresh(owner);
    const regular = onRecordChange(workoutPrefix(owner), () => refresh(owner));
    const programs = onRecordChange(programDiskPrefix(owner), () => refresh(owner));
    return () => { regular(); programs(); };
  }, [owner]);
  // After the effect above: drawing holds everything up for a moment, and the alert must not wait for it.
  useWorkoutPill(owner);
  useWorkoutPresses(owner);

  useEffect(() => {
    if (!isConfigured) {
      setClaimedAccount(null);
      return;
    }
    let active = true;
    let settled = false;
    let request = 0;
    const apply = (next: Account | null, metadata?: unknown) => {
      if (!active) return;
      settled = true;
      const version = ++request;
      if (next) {
        void claimLocalData(next, metadata).then(() => {
          if (!active || version !== request) return;
          setClaimedAccount(next.id);
          accountHere();
          resumeWorkoutPill();
          setAccount((current) => (current?.id === next.id && current.email === next.email ? current : next));
          setLoading(false);
          resumePendingWritesIfReady();
        }).catch(() => {
          if (!active || version !== request) return;
          setClaimedAccount(null);
          setAccount(null);
          setLoading(false);
          showToast('계정 기록을 열지 못했어요. 앱을 다시 열어 주세요.', { tone: 'error' });
        });
      } else {
        setClaimedAccount(null);
        setAccount(null);
        setLoading(false);
      }
    };

    // Show the signed-in app straight from storage; the auth client may spend a long time
    // retrying a token refresh when the device starts up offline.
    void storedAccount().then((stored) => {
      if (stored && !settled) apply(stored);
    });

    const { data } = auth.onAuthStateChange((event, session) => {
      // One stored without its user belongs to nobody known: that is not a sign-out either.
      if (session?.user?.id?.trim()) apply({ id: session.user.id, email: session.user.email ?? null }, session.user.user_metadata);
      else if (event === 'SIGNED_OUT') {
        const version = ++request;
        // Both at once, Android told of the alert first: at the very end of a rest it would still sound.
        const silenced = cancelAlert('workout');
        dropWorkoutPill();
        setClaimedAccount(null);
        const cleanup = ownership.then(async () => {
          const previous = await AsyncStorage.getItem(ACCOUNT_KEY);
          if (previous) await detachAccount(previous);
          await unbindPreferences();
        });
        trackSessionClaim(cleanup);
        ownership = cleanup.catch(() => {});
        void silenced.catch(() => {});
        void cleanup.finally(() => {
          if (!active || version !== request) return;
          settled = true;
          setAccount(null);
          setLoading(false);
        });
      }
      // No session without a sign-out means the refresh could not reach the server: keep what is stored.
      else void storedAccount().then((stored) => {
        // Only without an account there is no workout either. One that could not be opened keeps its title and its alert.
        if (stored === null) dropWorkoutPill();
        // It may have ended while the app was closed, before anything here could hear of it.
        if (stored === null) void accountLeft();
        apply(stored ?? null);
      });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<SessionValue>(() => ({
    account, isLoading,
    signOut: async () => {
      dropWorkoutPill();
      setClaimedAccount(null);
      const cleanup = ownership.then(async () => {
        const previous = await AsyncStorage.getItem(ACCOUNT_KEY);
        await detachAccount(previous);
        await unbindPreferences();
        await clearLocalData(null);
        await AsyncStorage.removeItem(ACCOUNT_KEY);
      });
      trackSessionClaim(cleanup);
      ownership = cleanup.catch(() => {});
      await cleanup;
      // Alerts and the widget must not keep showing this account's tasks.
      await Promise.all([cancelAlert('workout'), accountLeft()]).catch(() => {});
      await auth.signOut({ scope: 'local' });
    },
  }), [account, isLoading]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

/** The profile, with a new account's default time zone set from the device once. */
export function useProfile() {
  const query = useQuery({ queryKey: keys.me, queryFn: api.me });
  const profile = query.data;
  useEffect(() => {
    const zone = deviceTimeZone();
    if (profile?.timezone === 'UTC' && zone !== 'UTC') {
      api.updateMe({ timezone: zone }).then((updated) => queryClient.setQueryData(keys.me, updated)).catch(() => {});
    }
  }, [profile?.timezone]);
  return query;
}

/**
 * Where a task written without a date lands: on today (the default) or undated in the list. Kept on the
 * profile, so the app's quick entry and the AI connection follow the same choice.
 */
export function useNewTaskDate(): [NewTaskDate, (next: NewTaskDate) => void] {
  const { data: profile } = useProfile();
  const value: NewTaskDate = profile?.new_task_date === 'none' ? 'none' : 'today';
  const set = useCallback((next: NewTaskDate) => {
    saveNewTaskDate(next).catch((error: unknown) => showToast(errorMessage(error), { tone: 'error' }));
  }, []);
  return [value, set];
}

/** Shows the choice at once and takes it back when the server did not save it. */
export async function saveNewTaskDate(next: NewTaskDate): Promise<void> {
  const before = queryClient.getQueryData<User>(keys.me);
  if (before) queryClient.setQueryData<User>(keys.me, { ...before, new_task_date: next });
  try {
    queryClient.setQueryData(keys.me, await api.updateMe({ new_task_date: next }));
  } catch (error) {
    if (before) queryClient.setQueryData(keys.me, before);
    throw error;
  }
}
