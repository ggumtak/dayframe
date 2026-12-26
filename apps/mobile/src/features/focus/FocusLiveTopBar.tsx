import { claimedAccountId, queryClient } from '@/data/client';
import { hasUnpublishedStart } from '@/data/focus';
import { keys } from '@/data/keys';
import { MeditationPill } from '@/features/meditation/Meditation';
import { meditating, useLiveId, useMeditation } from '@/features/meditation/transport';
import { taskRun } from '@/features/taskRun/store';
import { router, useSegments } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation, FadeIn, FadeInUp, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withRepeat,
  withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { Icon, Txt } from '@/components/ui';
import { formatDuration } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { FocusSession } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { elevation, radius, space, SPRING_GENTLE, SPRING_SNAPPY, useMotion, useTheme } from '@/theme';

import FocusLiveNotification, { type FocusLiveAction } from '../../../modules/focus-live-notification';
import { buildFocusLivePayload, liveNotificationSyncKey, liveSession } from './liveNotificationModel';
import { metaStore } from './meta';
import {
  DISMISS_TARGET_BOTTOM_OFFSET, DISMISS_TARGET_SIZE, focusPillSessionKey, isInsideDismissZone,
  isPillDismissedForSession, PILL_AUTO_COLLAPSE_MS, shouldResetDismissedPill, togglePillExpanded,
} from './pillModel';
import { useFocusSessionModReady } from './prefs';
import { restStore } from './rest';
import { useFocusRuntime, useFocusStatus } from './runtime';

const RING_SIZE = 20;
const RING_STROKE = 2.4;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Full-screen modal routes presented above the root stack own their own top safe-area inset. */
const MODAL_ROUTES: ReadonlySet<string> = new Set(['habit/new']);

/** Session key for which the user dismissed the in-app floating pill (cleared on Focus tab visit or new session). */
let dismissedPillKey: string | null = null;
const dismissedListeners = new Set<() => void>();

function subscribeDismissedPill(listener: () => void): () => void {
  dismissedListeners.add(listener);
  return () => {
    dismissedListeners.delete(listener);
  };
}

function getDismissedPillKey(): string | null {
  return dismissedPillKey;
}

function setDismissedPillKey(next: string | null): void {
  if (dismissedPillKey === next) return;
  dismissedPillKey = next;
  dismissedListeners.forEach((listener) => listener());
}

registerAccountStoreReset(() => {
  setDismissedPillKey(null);
});

interface PillDragState {
  active: boolean;
  overTarget: boolean;
}

let pillDragState: PillDragState = { active: false, overTarget: false };
const dragListeners = new Set<() => void>();

function subscribePillDrag(listener: () => void): () => void {
  dragListeners.add(listener);
  return () => {
    dragListeners.delete(listener);
  };
}

function getPillDragState(): PillDragState {
  return pillDragState;
}

function setPillDragState(active: boolean, overTarget: boolean): void {
  if (pillDragState.active === active && pillDragState.overTarget === overTarget) return;
  pillDragState = { active, overTarget };
  dragListeners.forEach((listener) => listener());
}

/**
 * Non-ticking visibility check used by `Screen` so pages remove duplicate `insets.top` padding whenever the
 * top-left live timer bar is shown (without re-rendering every 500ms).
 */
export function useFocusTopBarVisible(): boolean {
  const { isActive, running, rest } = useFocusStatus();
  const segments = useSegments() as readonly string[];
  const dismissedKey = useSyncExternalStore(
    subscribeDismissedPill,
    getDismissedPillKey,
    getDismissedPillKey,
  );
  const onFocusTab = segments[0] === '(tabs)' && segments[1] === 'focus';
  const onModalRoute = MODAL_ROUTES.has(segments.join('/'));
  const meditation = useLiveId();
  const sessionKey = meditation ? 'meditation:' + meditation : focusPillSessionKey(running, rest);

  useEffect(() => {
    if (shouldResetDismissedPill(dismissedKey, sessionKey, onFocusTab)) {
      setDismissedPillKey(null);
    }
  }, [dismissedKey, sessionKey, onFocusTab]);

  if ((!isActive && !meditation) || onFocusTab || onModalRoute) return false;
  if (isPillDismissedForSession(dismissedKey, sessionKey)) return false;
  return true;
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
    togglePause, extendFiveMin, stop, completeFromPill, endRest,
  } = useFocusStatus();
  const [progressTick, setProgressTick] = useState(0);

  // Only countdowns and breaks show a percentage progress bar in the notification; refresh on coarse ~5% buckets
  // (15–60s) without subscribing to the 1-second UI clock. Stopwatch and paused states need zero periodic updates.
  const countdownProgressIntervalMs = useMemo(() => {
    // Android 16+ uses the system clock layout. Only the legacy RemoteViews has a progress bar.
    if (Platform.OS === 'android' && Platform.Version >= 36) return null;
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

  useEffect(() => {
    if (!FocusLiveNotification) return;
    const sub = FocusLiveNotification.addListener('onFocusLiveAction', event => {
      if (event?.action) answer(event.action);
    });
    return () => {
      sub.remove();
    };
  }, [answer]);

  // A button tapped while the app was closed or swiped away opened it: it is answered once its own session is back
  // with its pauses, rounds and task run. Android hands it out once, and for about a minute only.
  const session = liveSession(running, rest);
  const modReady = useFocusSessionModReady();
  const metaReady = metaStore.useHydrated();
  const runReady = taskRun.useHydrated();
  useEffect(() => {
    if (!session || !modReady || !metaReady || !runReady) return;
    const kept = FocusLiveNotification?.takeAction?.(session);
    if (kept) answer(kept.action, kept.at);
  }, [answer, metaReady, modReady, runReady, session]);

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
    });
    const syncKey = liveNotificationSyncKey(payload);
    if (syncKey === lastKeyRef.current) return;
    lastKeyRef.current = syncKey;
    if (!payload) {
      FocusLiveNotification.dismiss();
    } else {
      FocusLiveNotification.show(payload);
    }
  }, [running, activeMod, isRunningStopwatch, activeMode, rest, targetName, colors.accent, progressTick]);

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

/**
 * Clock-app-inspired top-left live timer pill rendered above non-Focus screens whenever a Pomodoro, Timer,
 * Stopwatch, or Rest break is active: compact by default, a body tap opens a second line with its other actions in
 * words, and can be dragged down to the bottom target to hide for the current session.
 */
export function FocusLiveTopBar() {
  const visible = useFocusTopBarVisible();
  const meditation = useMeditation();
  if (!visible) return null;
  if (meditation?.live) return <MeditationPill state={meditation} dismiss={() => setDismissedPillKey('meditation:' + meditation.live!.id)} />;
  return <FocusLiveTopBarInner />;
}

/** Root-level bottom-center drop target displayed while the in-app floating focus pill is being dragged. */
export function FocusPillDismissZone() {
  const dragState = useSyncExternalStore(subscribePillDrag, getPillDragState, getPillDragState);
  return (
    <View pointerEvents="none" style={styles.dismissOverlay}>
      {dragState.active ? <FocusPillDismissTarget overTarget={dragState.overTarget} /> : null}
    </View>
  );
}

function FocusPillDismissTarget({ overTarget }: { overTarget: boolean }) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const scale = useSharedValue(1);

  useEffect(() => {
    const next = overTarget ? 1.18 : 1;
    scale.set(reduced ? next : withSpring(next, SPRING_SNAPPY));
  }, [overTarget, reduced, scale]);

  const circleAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View
      entering={reduced ? undefined : FadeIn.duration(140)}
      exiting={reduced ? undefined : FadeOut.duration(120)}
      style={[
        styles.dismissAnchor,
        { bottom: insets.bottom + DISMISS_TARGET_BOTTOM_OFFSET },
      ]}>
      <Animated.View
        style={[
          styles.dismissCircle,
          elevation(colors, 2),
          {
            backgroundColor: overTarget ? colors.danger : colors.surfaceElevated,
            borderColor: overTarget ? colors.danger : colors.border,
          },
          circleAnimatedStyle,
        ]}>
        <Icon name="x" size={24} color={overTarget ? colors.onDanger : colors.textMuted} />
      </Animated.View>
      <Txt
        variant="caption"
        tone={overTarget ? 'danger' : 'muted'}
        style={[styles.dismissCaption, overTarget && styles.dismissCaptionActive]}>
        숨기기
      </Txt>
    </Animated.View>
  );
}

/** What the check does, by what the session is linked to. */
const COMPLETE_LABEL = { task: '할 일 완료', habit: '습관 완료', none: '집중 완료' } as const;

function PillWord({ label, accessibilityLabel, strong, background, onPress }: {
  label: string; accessibilityLabel?: string;
  /** The one that finishes what the session is for, with a check mark. */
  strong?: boolean; background: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} hitSlop={4} onPress={onPress}
      style={({ pressed }) => [styles.word, { backgroundColor: strong ? colors.accentSoft : background, opacity: pressed ? 0.72 : 1 }]}>
      {strong ? <Icon name="check" size={13} color={colors.accentText} /> : null}
      <Txt variant="smallStrong" tone={strong ? 'accent' : 'default'} numberOfLines={1} style={styles.wordText}>{label}</Txt>
    </Pressable>
  );
}

function FocusLiveTopBarInner() {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { column } = useLayout();
  const {
    running, isPaused, activeMode, rest, onBreak, targetName, activeTarget, shown, ratio,
    togglePause, stop, completeFromPill, endRest, extendBreak,
  } = useFocusRuntime();

  const [expanded, setExpanded] = useState(false);
  const [collapseTick, setCollapseTick] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const sessionKey = focusPillSessionKey(running, rest);

  // Collapse if the active session switches (e.g., focus round finishes and enters a break).
  const prevSessionKeyRef = useRef(sessionKey);
  useEffect(() => {
    if (prevSessionKeyRef.current !== sessionKey) {
      prevSessionKeyRef.current = sessionKey;
      setExpanded(false);
    }
  }, [sessionKey]);

  // Auto-collapse expanded controls after 5 seconds of inactivity.
  useEffect(() => {
    if (!expanded) return;
    const timer = setTimeout(() => setExpanded(false), PILL_AUTO_COLLAPSE_MS);
    return () => clearTimeout(timer);
  }, [expanded, collapseTick]);

  // Always clear the root drag target if the pill unmounts mid-drag (e.g., timer finishes).
  useEffect(() => () => {
    setPillDragState(false, false);
  }, []);

  const shouldPulse = !!running && !isPaused && !reduced;
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (!shouldPulse) {
      cancelAnimation(pulse);
      pulse.set(1);
      return;
    }
    pulse.set(
      withRepeat(
        withSequence(withTiming(0.35, { duration: 750 }), withTiming(1, { duration: 750 })),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(pulse);
  }, [shouldPulse, pulse]);
  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const dragScale = useSharedValue(1);
  const wasOverTargetRef = useRef(false);
  const dragMetaRef = useRef({
    screenWidth,
    screenHeight,
    insetsBottom: insets.bottom,
    sessionKey,
    reduced,
  });
  useEffect(() => {
    dragMetaRef.current = {
      screenWidth,
      screenHeight,
      insetsBottom: insets.bottom,
      sessionKey,
      reduced,
    };
  }, [screenWidth, screenHeight, insets.bottom, sessionKey, reduced]);

  // Gesture callbacks run on JS thread and read refs only during active touch events.
  /* eslint-disable react-hooks/refs */
  const panGesture = useMemo(() => Gesture.Pan()
    .minDistance(8)
    .runOnJS(true)
    .onStart(() => {
      wasOverTargetRef.current = false;
      setExpanded(false);
      setIsDragging(true);
      setPillDragState(true, false);
      dragScale.set(dragMetaRef.current.reduced ? 1 : withTiming(1.04, { duration: 120 }));
    })
    .onUpdate((event) => {
      translateX.set(event.translationX);
      translateY.set(event.translationY);
      const meta = dragMetaRef.current;
      const over = isInsideDismissZone(
        { x: event.absoluteX, y: event.absoluteY },
        meta.screenWidth,
        meta.screenHeight,
        meta.insetsBottom,
      );
      if (over !== wasOverTargetRef.current) {
        wasOverTargetRef.current = over;
        setPillDragState(true, over);
        if (over) haptic.tap();
      }
    })
    .onEnd((event, success) => {
      const meta = dragMetaRef.current;
      const over = success && isInsideDismissZone(
        { x: event.absoluteX, y: event.absoluteY },
        meta.screenWidth,
        meta.screenHeight,
        meta.insetsBottom,
      );
      wasOverTargetRef.current = false;
      setIsDragging(false);
      setPillDragState(false, false);
      dragScale.set(meta.reduced ? 1 : withTiming(1, { duration: 120 }));
      if (over && meta.sessionKey) {
        haptic.light();
        setDismissedPillKey(meta.sessionKey);
        showToast('집중 미니 바를 숨겼습니다. 집중 탭에서 다시 볼 수 있어요.', { why: 'unseen' });
        return;
      }
      translateX.set(meta.reduced ? 0 : withSpring(0, SPRING_GENTLE));
      translateY.set(meta.reduced ? 0 : withSpring(0, SPRING_GENTLE));
    })
    .onFinalize((_event, success) => {
      if (!success) {
        const meta = dragMetaRef.current;
        wasOverTargetRef.current = false;
        setIsDragging(false);
        setPillDragState(false, false);
        dragScale.set(meta.reduced ? 1 : withTiming(1, { duration: 120 }));
        translateX.set(meta.reduced ? 0 : withSpring(0, SPRING_GENTLE));
        translateY.set(meta.reduced ? 0 : withSpring(0, SPRING_GENTLE));
      }
    }), [dragScale, translateX, translateY]);
  /* eslint-enable react-hooks/refs */

  const dragStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: dragScale.value },
    ],
  }));

  const handleToggleExpand = useCallback(() => {
    haptic.tap();
    setExpanded((prev) => togglePillExpanded(prev, isDragging));
  }, [isDragging]);

  const handleOpenFocus = useCallback(() => {
    haptic.tap();
    setExpanded(false);
    router.navigate('/focus');
  }, []);

  const handleComplete = useCallback(() => {
    setExpanded(false);
    completeFromPill();
  }, [completeFromPill]);

  const handleCancel = useCallback(() => {
    setExpanded(false);
    stop('completed', { skipRest: true });
  }, [stop]);

  const handlePauseToggle = useCallback(() => {
    togglePause();
    if (expanded) setCollapseTick((t) => t + 1);
  }, [expanded, togglePause]);

  const handleEndRest = useCallback(() => {
    haptic.tap();
    setExpanded(false);
    endRest();
  }, [endRest]);

  const handleExtendBreak = useCallback(() => {
    extendBreak(5);
    setCollapseTick((t) => t + 1);
  }, [extendBreak]);

  if (!running && !onBreak) return null;

  const modeTitle = activeMode === 'pomodoro' ? '뽀모도로' : activeMode === 'timer' ? '타이머' : '스톱워치';
  const durationText = formatDuration(shown);
  const timeDisplay = onBreak && targetName
    ? `${rest?.long ? '긴 휴식' : '휴식'} ${durationText}`
    : durationText;
  const label = onBreak
    ? (targetName ?? (rest?.long ? '긴 휴식' : '휴식 중'))
    : isPaused
      ? (targetName ? `${targetName} · 일시정지` : '일시정지')
      : (targetName ?? modeTitle);
  const accessSummary = onBreak
    ? `${rest?.long ? '긴 휴식' : '휴식'} ${durationText}${targetName ? ` · ${targetName}` : ''}`
    : `${label} ${durationText}`;

  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - clampedRatio);

  // A quiet elevated pill: the accent draws only the progress ring while focusing, and tints the pill during a break.
  const pillBg = onBreak ? colors.accentSoft : colors.surfaceElevated;
  const pillBorder = colors.border;
  const timeColor = onBreak ? colors.accentText : isPaused ? colors.textMuted : colors.text;
  const labelColor = colors.textMuted;
  const ringTrack = onBreak ? colors.border : colors.surfaceMuted;
  const ringArc = onBreak ? colors.accentText : isPaused ? colors.textFaint : colors.accent;
  const actionBg = onBreak ? colors.surfaceElevated : colors.surfaceMuted;
  const actionIconColor = colors.accentText;

  return (
    <View
      style={[
        styles.host,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top + 6,
          paddingHorizontal: space.lg + column.inset,
        },
        isDragging && styles.hostDragging,
      ]}>
      <GestureDetector gesture={panGesture}>
        <Animated.View style={[styles.dragWrap, dragStyle]}>
          <Animated.View
            entering={reduced ? undefined : FadeInUp.duration(180)}
            layout={reduced ? undefined : LinearTransition.duration(200)}
            style={[
              styles.pill,
              {
                backgroundColor: pillBg,
                borderColor: pillBorder,
                shadowColor: colors.shadow,
              },
              expanded && styles.pillOpen,
              isDragging && styles.pillDragging,
            ]}>
            <View style={styles.pillRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${accessSummary}, ${expanded ? '컨트롤 접기' : '컨트롤 펼치기'}`}
              accessibilityState={{ expanded }}
              onPress={handleToggleExpand}
              style={({ pressed }) => [styles.pillMain, pressed && { opacity: 0.78 }]}>
              <View style={styles.ringWrap}>
                <Svg width={RING_SIZE} height={RING_SIZE}>
                  <Circle
                    cx={RING_SIZE / 2}
                    cy={RING_SIZE / 2}
                    r={RING_RADIUS}
                    stroke={ringTrack}
                    strokeWidth={RING_STROKE}
                    fill="none"
                  />
                  <Circle
                    cx={RING_SIZE / 2}
                    cy={RING_SIZE / 2}
                    r={RING_RADIUS}
                    stroke={ringArc}
                    strokeWidth={RING_STROKE}
                    strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
                    fill="none"
                    transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
                  />
                </Svg>
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.ringDot,
                    { backgroundColor: ringArc },
                    dotStyle,
                  ]}
                />
              </View>
              <Txt variant="smallStrong" tabular style={[styles.timeText, { color: timeColor }]}>
                {timeDisplay}
              </Txt>
              <View style={[styles.sep, { backgroundColor: pillBorder }]} />
              <Txt variant="caption" numberOfLines={1} style={[styles.labelText, { color: labelColor }]}>
                {label}
              </Txt>
            </Pressable>

              {running || !expanded ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={!running ? '휴식 건너뛰기' : isPaused ? '집중 이어하기' : '집중 일시정지'}
                  hitSlop={expanded ? 4 : 8}
                  onPress={running ? handlePauseToggle : handleEndRest}
                  style={({ pressed }) => [
                    styles.microBtn,
                    { backgroundColor: actionBg, opacity: pressed ? 0.72 : 1 },
                  ]}>
                  <Icon name={!running ? 'x' : isPaused ? 'play' : 'pause'} size={14} color={actionIconColor} />
                </Pressable>
              ) : null}
            </View>

            {expanded ? (
              <Animated.View
                entering={reduced ? undefined : FadeIn.duration(160)}
                exiting={reduced ? undefined : FadeOut.duration(120)}
                style={styles.words}>
                {running ? (
                  <>
                    <PillWord strong label={COMPLETE_LABEL[activeTarget?.kind ?? 'none']} background={actionBg} onPress={handleComplete} />
                    <PillWord label="기록하고 종료" background={actionBg} onPress={handleCancel} />
                  </>
                ) : (
                  <>
                    <PillWord label="휴식 건너뛰기" background={actionBg} onPress={handleEndRest} />
                    <PillWord label="+5분" accessibilityLabel="휴식 5분 연장" background={actionBg} onPress={handleExtendBreak} />
                  </>
                )}
                <PillWord label="타이머 열기" background={actionBg} onPress={handleOpenFocus} />
              </Animated.View>
            ) : null}
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    paddingHorizontal: space.lg,
    paddingBottom: 6,
    alignItems: 'flex-start',
    zIndex: 1000,
    overflow: 'visible',
  },
  hostDragging: {
    zIndex: 1001,
    elevation: 16,
  },
  dragWrap: {
    maxWidth: '100%',
    alignSelf: 'flex-start',
  },
  pill: {
    maxWidth: '100%',
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingLeft: 10,
    paddingRight: 4,
    paddingVertical: 3,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 3,
  },
  // Two lines need a corner that does not cut into the lower one.
  pillOpen: { borderRadius: radius.xl, paddingRight: 10, paddingBottom: 10 },
  pillRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pillDragging: {
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.24,
    shadowRadius: 14,
    elevation: 16,
  },
  pillMain: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    gap: 7,
    paddingVertical: 2,
  },
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringDot: {
    position: 'absolute',
    width: 5,
    height: 5,
    borderRadius: 3,
  },
  timeText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
    flexShrink: 0,
  },
  sep: {
    width: 1,
    height: 11,
    opacity: 0.7,
    flexShrink: 0,
  },
  labelText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    flexShrink: 1,
    minWidth: 0,
  },
  words: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  word: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    minHeight: 40, paddingHorizontal: 10, borderRadius: radius.pill,
  },
  wordText: { flexShrink: 1 },
  microBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dismissOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 999,
    elevation: 15,
  },
  dismissAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  dismissCircle: {
    width: DISMISS_TARGET_SIZE,
    height: DISMISS_TARGET_SIZE,
    borderRadius: DISMISS_TARGET_SIZE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissCaption: {
    position: 'absolute',
    top: DISMISS_TARGET_SIZE + 8,
    fontWeight: '600',
  },
  dismissCaptionActive: {
    fontWeight: '700',
  },
});
