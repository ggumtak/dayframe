import { claimedAccountId, queryClient } from '@/data/client';
import { hasUnpublishedStart } from '@/data/focus';
import { keys } from '@/data/keys';
import { MeditationPill } from '@/features/meditation/Meditation';
import { meditating, useLiveId, useMeditation } from '@/features/meditation/transport';
import { taskRun } from '@/features/taskRun/store';
import { useSegments } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { registerAccountStoreReset } from '@/lib/localStore';
import type { FocusSession } from '@/lib/shared';
import { useTheme } from '@/theme';

import FocusLiveNotification, { type FocusLiveAction } from '../../../modules/focus-live-notification';
import { focusCatchUp } from './catchUp';
import { buildFocusLivePayload, liveNotificationSyncKey, liveSession } from './liveNotificationModel';
import { metaStore } from './meta';
import { useFocusSessionModReady } from './prefs';
import { restStore } from './rest';
import { useFocusStatus } from './runtime';

/** Full-screen modal routes presented above the root stack own their own top safe-area inset. */
const MODAL_ROUTES: ReadonlySet<string> = new Set(['habit/new']);

/** The 명상 whose bar was closed, until the Focus tab is opened or another one starts. */
let dismissedId: string | null = null;
const dismissedListeners = new Set<() => void>();

function subscribeDismissed(listener: () => void): () => void {
  dismissedListeners.add(listener);
  return () => {
    dismissedListeners.delete(listener);
  };
}

const getDismissed = () => dismissedId;

function setDismissed(next: string | null): void {
  if (dismissedId === next) return;
  dismissedId = next;
  dismissedListeners.forEach((listener) => listener());
}

registerAccountStoreReset(() => {
  setDismissed(null);
});

/**
 * Whether the bar of a running 명상 is on top. `Screen` then leaves out its own `insets.top`. The focus timer has no bar
 * inside the app: the status bar shows it there, and its pill floats over other apps only (FocusOverlay.kt).
 */
export function useMeditationBarVisible(): boolean {
  const segments = useSegments() as readonly string[];
  const dismissed = useSyncExternalStore(subscribeDismissed, getDismissed, getDismissed);
  const onFocusTab = segments[0] === '(tabs)' && segments[1] === 'focus';
  const id = useLiveId();

  useEffect(() => {
    if (dismissed !== null && (onFocusTab || id !== dismissed)) setDismissed(null);
  }, [dismissed, id, onFocusTab]);

  return !!id && !onFocusTab && !MODAL_ROUTES.has(segments.join('/')) && id !== dismissed;
}

/**
 * Keeps Android's native live ongoing Chronometer notification (status bar + notification shade) in sync
 * with the active focus timer or break, and handles quick-action button taps directly from the shade or overlay.
 */
export function FocusLiveNotificationBridge() {
  // The module is Android's alone. The web preview stands in for it to test a button answered late.
  if (!FocusLiveNotification) return null;
  return <FocusLiveNotificationBridgeInner />;
}

function FocusLiveNotificationBridgeInner() {
  const { colors } = useTheme();
  const {
    running, activeMod, isPaused, isRunningStopwatch, activeMode, rest, onBreak, targetName,
    togglePause, extendFiveMin, stop, completeFromPill, endRest, following, autoNextFocus,
  } = useFocusStatus();
  const [progressTick, setProgressTick] = useState(0);

  // Only countdowns and breaks show a percentage progress bar in the notification; refresh on coarse ~5% buckets
  // (15–60s) without subscribing to the 1-second UI clock. Stopwatch and paused states need zero periodic updates.
  const countdownProgressIntervalMs = useMemo(() => {
    if (running && !isPaused && !isRunningStopwatch) {
      const plannedMs = Math.max(60, running.planned_seconds + activeMod.extraSeconds) * 1000;
      return Math.max(15_000, Math.min(60_000, Math.floor(plannedMs / 20)));
    }
    if (!running && onBreak && rest) {
      const restMs = Math.max(60, rest.seconds) * 1000;
      return Math.max(15_000, Math.min(60_000, Math.floor(restMs / 20)));
    }
    return null;
  }, [running, isPaused, isRunningStopwatch, activeMod.extraSeconds, onBreak, rest]);

  useEffect(() => {
    if (countdownProgressIntervalMs === null) return;
    const timer = setInterval(() => setProgressTick((n) => n + 1), countdownProgressIntervalMs);
    return () => clearInterval(timer);
  }, [countdownProgressIntervalMs]);

  // A routine run's notification is drawn without JavaScript, in the accent saved here.
  useEffect(() => {
    FocusLiveNotification?.setAccent?.(colors.accent);
  }, [colors.accent]);

  const handlersRef = useRef({
    togglePause, extendFiveMin, stop, completeFromPill, endRest, isPaused,
  });
  useEffect(() => {
    handlersRef.current = {
      togglePause, extendFiveMin, stop, completeFromPill, endRest, isPaused,
    };
  });

  const answer = useCallback((action: FocusLiveAction, at?: number) => {
    if (meditating()) return;
    const h = handlersRef.current;
    if (action === 'pause' && !h.isPaused) h.togglePause(at);
    else if (action === 'resume' && h.isPaused) h.togglePause(at);
    else if (action === 'extend5') h.extendFiveMin();
    else if (action === 'stop') h.stop('completed', { at });
    else if (action === 'complete') h.completeFromPill(at);
    else if (action === 'cancel') h.stop('completed', { skipRest: true, at });
    else if (action === 'endRest') h.endRest();
  }, []);

  const sessionRef = useRef('');
  const tappedRef = useRef<{ action: FocusLiveAction; session: string; at: number } | null>(null);
  useEffect(() => {
    if (!FocusLiveNotification) return;
    const sub = FocusLiveNotification.addListener('onFocusLiveAction', ({ action, session: shown }: { action: FocusLiveAction; session?: string }) => {
      if (!shown || shown === sessionRef.current) return answer(action);
      // Tapped on a break or a round that Android began while this slept: first that one has to begin here too.
      tappedRef.current = { action, session: shown, at: Date.now() };
      focusCatchUp.run();
    });
    return () => {
      sub.remove();
    };
  }, [answer]);

  // A button tapped while the app was closed or swiped away opened it: it is answered once its own session is back
  // with its pauses, rounds and task run. Android hands it out once, and for about a minute only.
  const session = liveSession(running, rest);
  const active = metaStore.useValue().active?.id;
  // A round just begun has its sets and breaks only once they are written down for it (focus/runtime.tsx).
  const bound = !running || active === running.id;
  useEffect(() => {
    sessionRef.current = session;
    const tapped = tappedRef.current;
    if (!bound || tapped?.session !== session) return;
    tappedRef.current = null;
    if (Date.now() - tapped.at < 60_000) answer(tapped.action, tapped.at);
  }, [answer, bound, session]);
  const modReady = useFocusSessionModReady();
  const metaReady = metaStore.useHydrated();
  const runReady = taskRun.useHydrated();
  useEffect(() => {
    if (!session || !bound || !modReady || !metaReady || !runReady) return;
    const kept = FocusLiveNotification?.takeAction?.(session);
    if (kept) answer(kept.action, kept.at);
  }, [answer, bound, metaReady, modReady, runReady, session]);

  const lastKeyRef = useRef<string>('none');

  useEffect(() => {
    if (!FocusLiveNotification) return;
    void progressTick;
    const payload = buildFocusLivePayload({
      running,
      activeMod,
      isRunningStopwatch,
      activeMode,
      rest,
      targetName,
      nowMs: Date.now(),
      accentColor: colors.accent,
      following, autoNextFocus,
    });
    const syncKey = liveNotificationSyncKey(payload);
    if (syncKey === lastKeyRef.current) return;
    lastKeyRef.current = syncKey;
    if (!payload) {
      FocusLiveNotification.dismiss();
    } else {
      FocusLiveNotification.show(payload);
    }
  }, [running, activeMod, isRunningStopwatch, activeMode, rest, targetName, colors.accent, progressTick, following, autoNextFocus]);

  // What an earlier run of the app left up, for a session that ended elsewhere since. Only the server's own answer tells:
  // the saved list does not know a session a widget started. The widget shows one only once the server has it.
  useEffect(() => {
    let answered = false;
    let restReady = false;
    let off = () => {};
    const check = () => {
      if (!answered || !restReady) return;
      const sessions = queryClient.getQueryData<FocusSession[]>(keys.focus) ?? [];
      const shown = lastKeyRef.current !== 'none' || sessions.some((item) => item.status === 'running');
      // A break, or a start still to be sent, is not in the answer. A later one decides.
      if (!shown && (restStore.get() || hasUnpublishedStart(sessions))) return;
      off();
      if (!shown) FocusLiveNotification?.dismiss();
    };
    off = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
      if (event.query.queryKey.length !== keys.focus.length || event.query.queryKey[0] !== keys.focus[0]) return;
      answered = true;
      check();
    });
    restStore.getWhenReady().then(() => { restReady = true; check(); }, () => {});
    return () => { answered = false; off(); };
  }, []);

  // Only for a sign-out: the session goes on when the app is swiped away, and so does its notification.
  useEffect(() => () => {
    if (!claimedAccountId()) FocusLiveNotification?.dismiss();
  }, []);

  return null;
}

export function MeditationTopBar() {
  const visible = useMeditationBarVisible();
  const meditation = useMeditation();
  const live = meditation?.live;
  return visible && live ? <MeditationPill state={meditation} dismiss={() => setDismissed(live.id)} /> : null;
}
