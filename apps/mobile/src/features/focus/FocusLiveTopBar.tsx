import { router, useSegments } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, FadeInUp, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { Icon, Txt } from '@/components/ui';
import { formatDuration } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import { radius, space, useMotion, useTheme } from '@/theme';

import FocusLiveNotification, { type FocusLiveAction } from '../../../modules/focus-live-notification';
import { buildFocusLivePayload, liveNotificationSyncKey } from './liveNotificationModel';
import { useFocusRuntime, useFocusStatus } from './runtime';

const RING_SIZE = 20;
const RING_STROKE = 2.4;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Full-screen modal routes presented above the root stack own their own top safe-area inset. */
const MODAL_ROUTES: ReadonlySet<string> = new Set(['habit/new']);

/**
 * Non-ticking visibility check used by `Screen` so pages remove duplicate `insets.top` padding whenever the
 * top-left live timer bar is shown (without re-rendering every 500ms).
 */
export function useFocusTopBarVisible(): boolean {
  const { isActive } = useFocusStatus();
  const segments = useSegments() as readonly string[];
  const onFocusTab = segments[0] === '(tabs)' && segments[1] === 'focus';
  const onModalRoute = MODAL_ROUTES.has(segments.join('/'));
  return isActive && !onFocusTab && !onModalRoute;
}

/**
 * Keeps Android's native live ongoing Chronometer notification (status bar + notification shade) in sync
 * with the active focus timer or break, and handles quick-action button taps directly from the shade.
 */
export function FocusLiveNotificationBridge() {
  if (Platform.OS !== 'android' || !FocusLiveNotification) return null;
  return <FocusLiveNotificationBridgeInner />;
}

function FocusLiveNotificationBridgeInner() {
  const { colors } = useTheme();
  const {
    running, activeMod, isRunningStopwatch, activeMode, rest, targetName, now,
    togglePause, extendFiveMin, stop, endRest,
  } = useFocusRuntime();

  // A routine run's notification is drawn without JavaScript, in the accent saved here.
  useEffect(() => {
    FocusLiveNotification?.setAccent?.(colors.accent);
  }, [colors.accent]);

  const handlersRef = useRef({ togglePause, extendFiveMin, stop, endRest, isPaused: activeMod.pausedAt !== null });
  useEffect(() => {
    handlersRef.current = { togglePause, extendFiveMin, stop, endRest, isPaused: activeMod.pausedAt !== null };
  });

  useEffect(() => {
    if (!FocusLiveNotification) return;
    const sub = FocusLiveNotification.addListener('onFocusLiveAction', ({ action }: { action: FocusLiveAction }) => {
      const h = handlersRef.current;
      if (action === 'pause' && !h.isPaused) h.togglePause();
      else if (action === 'resume' && h.isPaused) h.togglePause();
      else if (action === 'extend5') h.extendFiveMin();
      else if (action === 'stop') h.stop('completed');
      else if (action === 'endRest') h.endRest();
    });
    return () => {
      sub.remove();
    };
  }, []);

  const payload = useMemo(
    () => buildFocusLivePayload({
      running,
      activeMod,
      isRunningStopwatch,
      activeMode,
      rest,
      targetName,
      nowMs: now,
      accentColor: colors.accent,
    }),
    [running, activeMod, isRunningStopwatch, activeMode, rest, targetName, now, colors.accent],
  );

  const syncKey = useMemo(() => liveNotificationSyncKey(payload), [payload]);
  const lastKeyRef = useRef<string>('none');

  useEffect(() => {
    if (!FocusLiveNotification) return;
    if (syncKey === lastKeyRef.current) return;
    lastKeyRef.current = syncKey;
    if (!payload) {
      FocusLiveNotification.dismiss();
    } else {
      FocusLiveNotification.show(payload);
    }
  }, [syncKey, payload]);

  useEffect(() => () => {
    FocusLiveNotification?.dismiss();
  }, []);

  return null;
}

/**
 * Clock-app-inspired top-left live timer pill rendered above non-Focus screens whenever a Pomodoro, Timer,
 * Stopwatch, or Rest break is active: an elevated neutral pill with an accent progress ring.
 */
export function FocusLiveTopBar() {
  const visible = useFocusTopBarVisible();
  if (!visible) return null;
  return <FocusLiveTopBarInner />;
}

function FocusLiveTopBarInner() {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const { column } = useLayout();
  const {
    running, isPaused, activeMode, rest, onBreak, targetName, shown, ratio, togglePause, endRest,
  } = useFocusRuntime();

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
      ]}>
      <Animated.View
        entering={reduced ? undefined : FadeInUp.duration(180)}
        style={[
          styles.pill,
          {
            backgroundColor: pillBg,
            borderColor: pillBorder,
            shadowColor: colors.shadow,
          },
        ]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${accessSummary}, 집중 화면 열기`}
          onPress={() => {
            haptic.tap();
            router.navigate('/focus');
          }}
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

        {running ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isPaused ? '집중 이어하기' : '집중 일시정지'}
            hitSlop={8}
            onPress={togglePause}
            style={({ pressed }) => [
              styles.microBtn,
              { backgroundColor: actionBg, opacity: pressed ? 0.72 : 1 },
            ]}>
            <Icon name={isPaused ? 'play' : 'pause'} size={14} color={actionIconColor} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="휴식 종료"
            hitSlop={8}
            onPress={() => {
              haptic.tap();
              endRest();
            }}
            style={({ pressed }) => [
              styles.microBtn,
              { backgroundColor: actionBg, opacity: pressed ? 0.72 : 1 },
            ]}>
            <Icon name="x" size={14} color={actionIconColor} />
          </Pressable>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    paddingHorizontal: space.lg,
    paddingBottom: 6,
    alignItems: 'flex-start',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingLeft: 10,
    paddingRight: 4,
    paddingVertical: 3,
    gap: 8,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 3,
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
  microBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
