import Feather from '@expo/vector-icons/Feather';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, type TextStyle, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation, FadeInDown, FadeOutDown, interpolate, useAnimatedStyle, useSharedValue, withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AileyCheer } from '@/components/AileyCheer';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { dismissToast, getToastSnapshot, newToastHostId, registerToastHost, subscribeToastStore, triggerActiveToastAction } from '@/lib/toast';
import { elevation, radius, space, SPRING_GENTLE, type, useMotion, useTheme } from '@/theme';

const SWIPE_DISMISS_DISTANCE = 24;
const SWIPE_DISMISS_VELOCITY = 400;

function ToastKeyboardTracker({ onHeight }: { onHeight: (height: number) => void }) {
  useEffect(() => {
    const initial = Keyboard.metrics?.()?.height ?? 0;
    if (initial > 0) onHeight(initial);
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (event) => {
      onHeight(event.endCoordinates?.height ?? 0);
    });
    const onHide = Keyboard.addListener(hideEvent, () => {
      onHeight(0);
    });
    return () => {
      onShow.remove();
      onHide.remove();
      onHeight(0);
    };
  }, [onHeight]);
  return null;
}

type ActiveToast = NonNullable<ReturnType<typeof getToastSnapshot>['toast']>;

function ToastCard({ toast, carried, compact, width }: {
  toast: ActiveToast; carried?: boolean; compact: boolean; width: number;
}) {
  const { colors, isDark } = useTheme();
  const { reduced } = useMotion();
  const isError = toast.tone === 'error';
  const { completionEffect } = usePersonalPrefs();
  const cheer = toast.cheer && !carried && !isError && completionEffect === 'ailey';
  const small = compact && width < 226;
  // One neutral, inverted toast for every message; an error adds only a small red icon, never a red fill.
  const background = isDark ? colors.surfaceElevated : colors.text;
  const foreground = isDark ? colors.text : colors.background;

  const dragY = useSharedValue(0);
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);
  useEffect(() => {
    dragY.set(0);
  }, [toast.id, dragY]);

  // Gesture builder registers touch callbacks; reducedRef is read only during touch events.
  /* eslint-disable react-hooks/refs */
  const swipeDismiss = useMemo(() => Gesture.Pan()
    .activeOffsetY(6)
    .failOffsetX([-24, 24])
    .runOnJS(true)
    .onUpdate((event) => {
      dragY.set(Math.max(0, event.translationY));
    })
    .onEnd((event, success) => {
      if (success && (event.translationY > SWIPE_DISMISS_DISTANCE || event.velocityY > SWIPE_DISMISS_VELOCITY)) {
        dismissToast();
      } else {
        dragY.set(reducedRef.current ? 0 : withSpring(0, SPRING_GENTLE));
      }
    })
    .onFinalize((_event, success) => {
      if (!success) {
        dragY.set(reducedRef.current ? 0 : withSpring(0, SPRING_GENTLE));
      }
    }), [dragY]);
  /* eslint-enable react-hooks/refs */

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
    opacity: interpolate(dragY.value, [0, 64], [1, 0.35], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.duration(toast.cheer ? 110 : 180)}
      exiting={reduced ? undefined : FadeOutDown.duration(toast.cheer ? 85 : 160)}
      style={styles.toastOuter}>
      <GestureDetector gesture={swipeDismiss}>
        <Animated.View
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[
            styles.toast,
            (cheer || compact) && styles.compact,
            compact && !cheer && { paddingLeft: space.md },
            { backgroundColor: background },
            isDark && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
            elevation(colors, 2),
            dragStyle,
          ]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${toast.message}, 닫기`}
            onPress={dismissToast}
            style={({ pressed }) => [styles.messageHit, (cheer || compact) && { gap: space.xs }, pressed && styles.messagePressed]}>
            {cheer ? <AileyCheer size={small ? 34 : 46} /> : null}
            {isError ? <Feather name="alert-circle" size={18} color={colors.danger} /> : null}
            <Text style={[type.small as TextStyle, { color: foreground, flex: 1 }]} numberOfLines={2}>
              {toast.message}
            </Text>
          </Pressable>
          {toast.actionLabel ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={toast.actionLabel}
              hitSlop={8}
              onPress={() => { if (!triggerActiveToastAction()) dismissToast(); }}
              style={({ pressed }) => [
                styles.actionPill,
                compact && { paddingHorizontal: small ? space.xs : space.sm },
                isDark
                  ? { backgroundColor: pressed ? colors.border : colors.surfaceMuted }
                  : {
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.textMuted : 'transparent',
                  },
              ]}>
              <Text maxFontSizeMultiplier={compact ? 1.35 : undefined} style={[type.smallStrong as TextStyle, { color: isDark ? colors.accentText : colors.background }]}>
                {toast.actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

/**
 * Renders the toast from `lib/toast` when this is the top-most mounted host (the root one, or the one inside the
 * open Sheet), so a toast is never hidden under a sheet and never shows twice.
 */
export function ToastHost({
  inSheet = false,
  clearChecks,
  bottomOffset = 0,
  bottomInset = 0,
  rightInset = 0,
  leftInset = 0,
}: {
  /** Quick Add already avoids the keyboard. Keep actions immediately above its controls. */
  inSheet?: boolean | 'above';
  clearChecks?: 'left' | 'right';
  bottomOffset?: number;
  bottomInset?: number;
  rightInset?: number;
  leftInset?: number;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [hostId] = useState(newToastHostId);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const snapshot = useSyncExternalStore(subscribeToastStore, getToastSnapshot, getToastSnapshot);
  useEffect(() => registerToastHost(hostId), [hostId]);

  const toast = snapshot.hostId === hostId ? snapshot.toast : null;
  // Leave the check column tappable for every undo, including partial / reversed habit check-ins.
  // The cheer flag only controls animation. It must not move the undo button.
  const compact = !!(clearChecks && toast?.onAction && toast.actionLabel && toast.tone !== 'error');
  const left = leftInset + (compact && clearChecks === 'left' ? 64 : space.lg);
  const right = rightInset + (compact && clearChecks === 'right' ? 86 : space.lg);
  const inline = inSheet === 'above' || (inSheet && snapshot.carried && toast?.cheer);
  const bottom = Math.max(insets.bottom + bottomOffset + bottomInset, keyboardHeight) + (compact ? 5 : space.lg);

  return (
    <View
      pointerEvents="box-none"
      style={inline
        ? [styles.aboveSheet, { paddingTop: insets.top + space.xs }]
        : [styles.wrap, inSheet && { zIndex: 1 }, { bottom, left, right }]}>
      {toast ? (
        <>
          {!inline ? <ToastKeyboardTracker onHeight={setKeyboardHeight} /> : null}
          <ToastCard key={toast.cheer ? 'completion' : toast.id} toast={toast} carried={snapshot.carried}
            compact={compact} width={width - left - right} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  aboveSheet: { alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  wrap: { position: 'absolute', left: space.lg, right: space.lg, alignItems: 'center' },
  toastOuter: { maxWidth: 520, width: '100%' },
  toast: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.md, paddingHorizontal: space.lg,
    minHeight: 58, paddingVertical: space.sm, width: '100%',
  },
  compact: { paddingVertical: 2, paddingLeft: 4, paddingRight: space.sm, gap: space.xs, minHeight: 50 },
  messageHit: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 42,
  },
  messagePressed: { opacity: 0.78 },
  actionPill: {
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.sm, minHeight: 32, justifyContent: 'center',
  },
});
