import Feather from '@expo/vector-icons/Feather';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, type TextStyle, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation, FadeInDown, FadeOutDown, interpolate, useAnimatedStyle, useSharedValue, withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AileyCheer } from '@/components/AileyCheer';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { getSpoken, subscribeSpoken } from '@/lib/say';
import {
  dismissToast, getToastSnapshot, newToastHostId, registerToastHost, subscribeToastStore, toastLinesFor, triggerActiveToastAction,
  triggerActiveToastExtra,
} from '@/lib/toast';
import { radius, space, SPRING_GENTLE, type, useMotion, useTheme } from '@/theme';

const PILL_INSET = 14;
const SWIPE_DISMISS_DISTANCE = 24;
const SWIPE_DISMISS_VELOCITY = 400;
/** Counted from where the swipe is taken up, 12 dp in. Sideways needs more, so that a slip on 실행 취소 does not lose it. */
const SWIPE_ASIDE_DISTANCE = 44;
const SWIPE_ASIDE_VELOCITY = 600;
/** A touch this soon after a message came was meant for the one before, or for what is under it. */
const TOO_SOON_MS = 150;
const now = () => performance.now();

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

function ToastCard({ toast, carried, narrow, stacked }: {
  toast: ActiveToast; carried?: boolean; narrow: boolean; stacked: boolean;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const { fontScale } = useWindowDimensions();
  const isError = toast.tone === 'error';
  const hasAction = !!(toast.actionLabel && toast.onAction);
  // A plain message takes touches only where it is drawn. A tap closes it, so what is under it is free at once.
  const plain = !isError && !hasAction;
  // An undo with a time of its own also says what it left (지난 할 일 삭제), which a 320 dp screen cut off.
  const lines = toastLinesFor(toast, fontScale > 1.3) + (hasAction && toast.duration ? 2 : 0);
  const { completionEffect } = usePersonalPrefs();
  const cheer = toast.cheer && !carried && !isError && completionEffect === 'ailey';

  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  /** The message the finger came down on. The next one may take its place under the finger, and is not swiped with it. */
  const heldRef = useRef<ActiveToast['id'] | null>(null);
  const heldYRef = useRef(0);
  /** A second finger came down: neither a swipe, a tap nor a press on 실행 취소 is meant. */
  const spoiltRef = useRef(false);
  const drawnRef = useRef({ id: toast.id, at: 0 });
  useLayoutEffect(() => {
    drawnRef.current = { id: toast.id, at: now() };
    spoiltRef.current = false;
  }, [toast.id]);
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);
  useEffect(() => {
    dragX.set(0);
    dragY.set(0);
  }, [toast.id, dragX, dragY]);

  // Gesture builder registers touch callbacks; the refs are read only during touch events.
  /* eslint-disable react-hooks/refs */
  const gesture = useMemo(() => {
    const hold = (event: { absoluteY: number }) => {
      const { id, at } = drawnRef.current;
      heldRef.current = now() - at < TOO_SOON_MS ? null : id;
      heldYRef.current = event.absoluteY;
      spoiltRef.current = false;
    };
    const held = () => heldRef.current !== null && getToastSnapshot().toast?.id === heldRef.current;
    const settle = () => {
      dragX.set(reducedRef.current ? 0 : withSpring(0, SPRING_GENTLE));
      dragY.set(reducedRef.current ? 0 : withSpring(0, SPRING_GENTLE));
    };
    // Down, left or right. Swiped away is the same as timed out: what an undo held back is sent, no button is pressed.
    const swipe = Gesture.Pan()
      .activeOffsetX([-12, 12])
      // Upwards too, though it closes nothing: a finger that slid off 실행 취소 must not press it.
      .activeOffsetY([-12, 6])
      .runOnJS(true)
      .onBegin(hold)
      .onTouchesDown((event) => {
        if (event.numberOfTouches < 2) return;
        spoiltRef.current = true;
        heldRef.current = null;
        settle();
      })
      .onUpdate((event) => {
        if (!held()) return;
        dragX.set(event.translationX);
        dragY.set(Math.max(0, event.translationY));
      })
      .onEnd((event, success) => {
        const { translationX: x, translationY: y, velocityX, velocityY } = event;
        // Also below where the finger came down: one that slid up off 실행 취소 and part of the way back closes nothing.
        const down = (y > SWIPE_DISMISS_DISTANCE || velocityY > SWIPE_DISMISS_VELOCITY) && event.absoluteY - heldYRef.current > 6;
        const aside = Math.abs(x) > SWIPE_ASIDE_DISTANCE || (Math.abs(velocityX) > SWIPE_ASIDE_VELOCITY && velocityX * x > 0);
        if (success && (down || aside) && held()) dismissToast();
        else settle();
      })
      .onFinalize((_event, success) => {
        if (!success) settle();
      });
    if (!plain) return swipe;
    return Gesture.Exclusive(swipe, Gesture.Tap().maxDistance(12).runOnJS(true).onBegin(hold).onEnd((_event, success) => {
      if (success && held()) dismissToast();
    }));
  }, [dragX, dragY, plain]);
  /* eslint-enable react-hooks/refs */

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }],
    opacity: interpolate(Math.max(dragY.value, Math.abs(dragX.value) / 2), [0, 64], [1, 0.35], Extrapolation.CLAMP),
  }));

  /** A press counts for the message it was made on. */
  const press = (act: () => void) => () => {
    if (!spoiltRef.current && getToastSnapshot().toast?.id === toast.id) act();
  };

  const message = (
    <>
      {isError ? <Feather name="alert-circle" size={16} color={colors.danger} /> : null}
      <Text
        numberOfLines={lines}
        ellipsizeMode={lines === 1 ? 'middle' : 'tail'}
        style={[type.small as TextStyle, styles.message, !plain && styles.messageInset, stacked && styles.stackedMessage, { color: colors.text }]}>
        {toast.message}
      </Text>
    </>
  );

  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.duration(toast.cheer ? 110 : 180)}
      exiting={reduced ? undefined : FadeOutDown.duration(toast.cheer ? 85 : 160)}
      style={styles.toastOuter}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[styles.toast, !plain && styles.touchable, stacked && styles.stacked, dragStyle]}>
          {/* The pill is drawn shorter than the 48 dp the undo button and an error can be tapped in. */}
          <View pointerEvents="none" style={[styles.pill, !plain && styles.pillInset, { backgroundColor: colors.toast, borderColor: colors.toastBorder }]} />
          {cheer ? <AileyCheer size={narrow ? 32 : 38} /> : null}
          {isError && !hasAction ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`${toast.message}, 닫기`} onPress={press(dismissToast)}
              style={({ pressed }) => [styles.dismiss, pressed && styles.pressed]}>
              {message}
            </Pressable>
          ) : message}
          {/* Keyed by the message, so a press begun on the one before does not count for this one. */}
          {hasAction ? (
            <Pressable
              key={toast.id}
              accessibilityRole="button"
              accessibilityLabel={toast.actionLabel}
              onPress={press(triggerActiveToastAction)}
              style={({ pressed }) => [styles.action, !!toast.extra && styles.actionBeside, pressed && styles.pressed]}>
              <Text maxFontSizeMultiplier={1.35} style={[type.smallStrong as TextStyle, { color: colors.accentText }]}>
                {toast.actionLabel}
              </Text>
            </Pressable>
          ) : null}
          {hasAction && toast.extra ? (
            <Pressable
              key={toast.id + '-extra'}
              accessibilityRole="button"
              accessibilityLabel={toast.extra.label}
              onPress={press(triggerActiveToastExtra)}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text maxFontSizeMultiplier={1.35} style={[type.smallStrong as TextStyle, { color: colors.accentText }]}>
                {toast.extra.label}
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
  inFlow = false,
  clearChecks,
  bottomOffset = 0,
  bottomInset = 0,
  rightInset = 0,
  leftInset = 0,
}: {
  /** Quick Add already avoids the keyboard. Keep actions immediately above its controls. */
  inSheet?: boolean | 'above';
  /** Takes up its own height where it stands, instead of lying over what is there. */
  inFlow?: boolean;
  clearChecks?: 'left' | 'right';
  bottomOffset?: number;
  bottomInset?: number;
  rightInset?: number;
  leftInset?: number;
}) {
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const [hostId] = useState(newToastHostId);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const snapshot = useSyncExternalStore(subscribeToastStore, getToastSnapshot, getToastSnapshot);
  useEffect(() => registerToastHost(hostId), [hostId]);

  const toast = snapshot.hostId === hostId ? snapshot.toast : null;
  const hasAction = !!(toast?.onAction && toast.actionLabel);
  const spoken = useSyncExternalStore(subscribeSpoken, getSpoken, getSpoken);
  const isError = toast?.tone === 'error';
  // Stay out of the check column, for an undo and for a plain message. An error is rare and needs the width to be read.
  const clear = isError ? undefined : clearChecks;
  const left = leftInset + (clear === 'left' ? 64 : space.lg);
  // A plain message sits in the middle; an undo may reach further right, away from the checks.
  const right = Math.max(rightInset + (clear === 'right' ? 86 : space.lg), clear === 'left' && !hasAction ? left : 0);
  const inline = inFlow || inSheet === 'above' || (inSheet && snapshot.carried && toast?.cheer);
  // The same 8 dp gap for both: a tappable toast has 4 dp of touch area below the drawn pill.
  const gap = hasAction || isError ? space.xs : space.sm;
  const bottom = Math.max(insets.bottom + bottomOffset + bottomInset, keyboardHeight) + gap;

  return (
    <View
      pointerEvents="box-none"
      style={inline
        ? [styles.aboveSheet, inFlow ? !toast && styles.empty : { paddingTop: insets.top + space.xs }]
        : [styles.wrap, inSheet && { zIndex: 1 }, { bottom, left, right }]}>
      {/* `say`: read out, never drawn. It stays mounted, because a live region reports a change of its text. */}
      <Text accessibilityLiveRegion="polite" pointerEvents="none" style={styles.spoken}>{snapshot.hostId === hostId ? spoken : ''}</Text>
      {toast ? (
        <>
          {!inline ? <ToastKeyboardTracker onHeight={setKeyboardHeight} /> : null}
          <ToastCard key={toast.cheer ? 'completion' : toast.id} toast={toast} carried={snapshot.carried}
            narrow={width - left - right < 226}
            stacked={!!toast.extra && width - left - right < 300 * Math.min(1.35, fontScale)} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  aboveSheet: { alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  empty: { paddingBottom: 0 },
  spoken: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', color: 'transparent' },
  wrap: { position: 'absolute', left: space.lg, right: space.lg, alignItems: 'center' },
  toastOuter: { maxWidth: '100%' },
  toast: { flexDirection: 'row', alignItems: 'center', gap: space.sm, maxWidth: 420, paddingHorizontal: PILL_INSET },
  touchable: { minHeight: 48 },
  pill: { ...StyleSheet.absoluteFill, borderRadius: 18, borderWidth: 1 },
  pillInset: { top: space.xs, bottom: space.xs, borderRadius: radius.xl },
  message: { flexShrink: 1, marginVertical: 9 },
  messageInset: { marginVertical: space.md },
  dismiss: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 1, minHeight: 48 },
  action: {
    minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: PILL_INSET, marginLeft: -space.xs, marginRight: -PILL_INSET,
  },
  // Two choices on a narrow screen go below the message, which keeps the full width.
  stacked: { flexWrap: 'wrap', justifyContent: 'flex-end' },
  stackedMessage: { flexBasis: '100%', marginBottom: 0 },
  // Two choices: the first gives its outer inset back to the second.
  actionBeside: { marginRight: 0, paddingHorizontal: space.sm },
  pressed: { opacity: 0.6 },
});
