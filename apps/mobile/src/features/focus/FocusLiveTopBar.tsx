import { router, useSegments } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, FadeInUp, FadeOutUp, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming,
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

/**
 * Non-ticking visibility check used by `Screen` so pages remove duplicate `insets.top` padding whenever the
 * top-left live timer bar is shown (without re-rendering every 500ms).
 */
export function useFocusTopBarVisible(): boolean {
  const { isActive } = useFocusStatus();
  const segments = useSegments() as readonly string[];
  const onFocusTab = segments[0] === '(tabs)' && segments[1] === 'focus';
  return isActive && !onFocusTab;
}

/**
 * Keeps Android's native live ongoing Chronometer notification (status bar + notification shade) in sync
 * with the active focus timer or break, and handles quick-action button taps directly from the shade.
 */
export function FocusLiveNotificationBridge() {
  const { colors } = useTheme();
  const {
    running, activeMod, isRunningStopwatch, activeMode, rest, targetName, now,
    togglePause, extendFiveMin, stop, endRest,
  } = useFocusRuntime();

  const handlersRef = useRef({ togglePause, extendFiveMin, stop, endRest, isPaused: activeMod.pausedAt !== null });
  useEffect(() => {
    handlersRef.current = { togglePause, extendFiveMin, stop, endRest, isPaused: activeMod.pausedAt !== null };
  });

  useEffect(() => {
    if (Platform.OS !== 'android' || !FocusLiveNotification) return;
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
    if (Platform.OS !== 'android' || !FocusLiveNotification) return;
    if (syncKey === lastKeyRef.current) return;
    lastKeyRef.current = syncKey;
    if (!payload) {
      FocusLiveNotification.dismiss();
    } else {
      FocusLiveNotification.show(payload);
    }
  }, [syncKey, payload]);

  useEffect(() => () => {
    if (Platform.OS === 'android' && FocusLiveNotification) {
      FocusLiveNotification.dismiss();
    }
  }, []);

  return null;
}

/**
 * Clock-app-inspired top-left live timer pill rendered above non-Focus screens whenever a Pomodoro, Timer,
 * Stopwatch, or Rest break is active, styled in Dayframe's Habitica Royal Purple & Gold / Gem palette.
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
    running, isPaused, isRunningStopwatch, activeMode, rest, onBreak, targetName, shown, ratio, togglePause, endRest,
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
  const label = onBreak
    ? (rest?.long ? '긴 휴식' : '휴식 중')
    : isPaused
      ? (targetName ? `${targetName} · 일시정지` : '일시정지')
      : (targetName ?? modeTitle);

  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - clampedRatio);

  // Palette harmony: Royal Purple + Gold for active focus, Gem Emerald for break, muted elevated for paused.
  const pillBg = onBreak
    ? colors.gemSoft
    : isPaused
      ? colors.surfaceElevated
      : colors.rpgHeader;
  const pillBorder = onBreak
    ? colors.gem
    : isPaused
      ? colors.border
      : colors.rpgHeaderBorder;
  const timeColor = onBreak
    ? colors.gem
    : isPaused
      ? colors.text
      : colors.rpgHeaderText;
  const labelColor = onBreak
    ? colors.textMuted
    : isPaused
      ? colors.textMuted
      : colors.rpgHeaderMuted;
  const ringTrack = onBreak
    ? colors.border
    : isPaused
      ? colors.surfaceMuted
      : colors.rpgHeaderAlt;
  const ringArc = onBreak
    ? colors.gem
    : isPaused
      ? colors.textFaint
      : colors.rpgHeaderGold;
  const actionBg = onBreak
    ? colors.surfaceElevated
    : isPaused
      ? colors.accent
      : colors.rpgHeaderAlt;
  const actionIconColor = onBreak
    ? colors.gem
    : isPaused
      ? colors.onAccent
      : colors.rpgHeaderText;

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
        exiting={reduced ? undefined : FadeOutUp.duration(140)}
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
          accessibilityLabel={`${label} ${formatDuration(shown)}, 집중 화면 열기`}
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
                { backgroundColor: isRunningStopwatch ? colors.rpgHeaderMp : ringArc },
                dotStyle,
              ]}
            />
          </View>
          <Txt variant="smallStrong" tabular style={[styles.timeText, { color: timeColor }]}>
            {formatDuration(shown)}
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
            hitSlop={6}
            onPress={togglePause}
            style={({ pressed }) => [
              styles.microBtn,
              { backgroundColor: actionBg, opacity: pressed ? 0.72 : 1 },
            ]}>
            <Icon name={isPaused ? 'play' : 'pause'} size={12} color={actionIconColor} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="휴식 종료"
            hitSlop={6}
            onPress={() => {
              haptic.tap();
              endRest();
            }}
            style={({ pressed }) => [
              styles.microBtn,
              { backgroundColor: actionBg, opacity: pressed ? 0.72 : 1 },
            ]}>
            <Icon name="x" size={12} color={actionIconColor} />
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
    paddingLeft: 8,
    paddingRight: 5,
    paddingVertical: 4,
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
    gap: 7,
    paddingVertical: 1,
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
  },
  sep: {
    width: 1,
    height: 11,
    opacity: 0.7,
  },
  labelText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    flexShrink: 1,
    maxWidth: 160,
  },
  microBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
