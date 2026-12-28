import Feather from '@expo/vector-icons/Feather';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type GestureResponderEvent, Keyboard, Platform, Pressable, StyleSheet, Text, type TextStyle, useWindowDimensions, View } from 'react-native';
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
/** All counted from where the finger came down. Sideways needs more, so that a slip on 실행 취소 does not lose it. */
const SWIPE_DOWN_DISTANCE = 30;
const SWIPE_DOWN_VELOCITY = 400;
const SWIPE_ASIDE_DISTANCE = 56;
const SWIPE_ASIDE_VELOCITY = 600;
/** A quick flick must still have gone this far, and away from where it began. */
const FLICK_DISTANCE = 12;
/** Come back this far from its farthest point, sideways or down, a swipe was taken back and closes nothing. */
const TAKEN_BACK = 16;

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

type CardProps = { toast: ActiveToast; carried?: boolean; narrow: boolean; stacked: boolean };

/** Stays while one completion follows another: it comes in once, and TalkBack hears of a change in it. */
function ToastCard(props: CardProps) {
  const { reduced } = useMotion();
  const { cheer, id } = props.toast;
  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.duration(cheer ? 110 : 180)}
      exiting={reduced ? undefined : FadeOutDown.duration(cheer ? 85 : 160)}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={styles.toastOuter}>
      <ToastBody key={id} {...props} />
    </Animated.View>
  );
}

/** One message with a drag of its own: a finger that came down on it does nothing to the next. */
function ToastBody({ toast, carried, narrow, stacked }: CardProps) {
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
  /** Where the finger came down, and the farthest it went from there. */
  const pathRef = useRef({ x: 0, y: 0, farX: 0, farY: 0 });
  /** A second finger came down on the message, or anywhere while 실행 취소 was held: nothing of it is meant. */
  const manyRef = useRef(false);
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);

  // Gesture builder registers touch callbacks; the refs are read only during touch events.
  /* eslint-disable react-hooks/refs */
  const gesture = useMemo(() => {
    const here = () => getToastSnapshot().toast?.id === toast.id;
    const settle = () => {
      dragX.set(reducedRef.current ? 0 : withSpring(0, SPRING_GENTLE));
      dragY.set(reducedRef.current ? 0 : withSpring(0, SPRING_GENTLE));
    };
    // Down, left or right. Swiped away is the same as timed out: what an undo held back is sent, no button is pressed.
    const swipe = Gesture.Pan()
      .activeOffsetX([-12, 12])
      // Upwards too, though it closes nothing: a finger that slid off 실행 취소 must not press it.
      .activeOffsetY([-12, 6])
      .maxPointers(1)
      .runOnJS(true)
      .onBegin((event) => {
        pathRef.current = { x: event.absoluteX, y: event.absoluteY, farX: 0, farY: 0 };
        manyRef.current = false;
      })
      .onUpdate((event) => {
        const path = pathRef.current;
        const x = event.absoluteX - path.x;
        if (Math.abs(x) > Math.abs(path.farX)) path.farX = x;
        path.farY = Math.max(path.farY, event.absoluteY - path.y);
        if (!here()) return;
        dragX.set(event.translationX);
        dragY.set(Math.max(0, event.translationY));
      })
      .onEnd((event, success) => {
        const path = pathRef.current;
        const x = event.absoluteX - path.x;
        const y = event.absoluteY - path.y;
        const back = Math.abs(path.farX - x) > TAKEN_BACK || path.farY - y > TAKEN_BACK;
        const down = y > SWIPE_DOWN_DISTANCE || (event.velocityY > SWIPE_DOWN_VELOCITY && y > FLICK_DISTANCE);
        const aside = Math.abs(x) > SWIPE_ASIDE_DISTANCE
          || (Math.abs(event.velocityX) > SWIPE_ASIDE_VELOCITY && Math.abs(x) > FLICK_DISTANCE);
        if (success && (down || aside) && !back && !manyRef.current && here()) dismissToast();
        else settle();
      })
      .onFinalize((_event, success) => {
        if (!success) settle();
      });
    if (!plain) return swipe;
    const tap = Gesture.Tap().maxDistance(12).runOnJS(true)
      .onTouchesDown((event) => { if (event.numberOfTouches > 1) manyRef.current = true; })
      .onEnd((_event, success) => { if (success && !manyRef.current && here()) dismissToast(); });
    return Gesture.Exclusive(swipe, tap);
  }, [dragX, dragY, plain, toast.id]);
  /* eslint-enable react-hooks/refs */

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }],
    opacity: interpolate(Math.max(dragY.value, Math.abs(dragX.value) / 2), [0, 64], [1, 0.35], Extrapolation.CLAMP),
  }));

  /** A press counts for the message it was made on. TalkBack presses without a touch. */
  const press = (act: () => void) => (event: GestureResponderEvent) => {
    const many = manyRef.current && !!event.nativeEvent.touches;
    manyRef.current = false;
    if (!many && getToastSnapshot().toast?.id === toast.id) act();
  };
  /** Told to the button that is held of every finger that comes down, also beside the message. */
  const onResponderStart = (event: GestureResponderEvent) => {
    manyRef.current = (event.nativeEvent.touches?.length ?? 0) > 1;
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
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[styles.toast, !plain && styles.touchable, stacked && styles.stacked, dragStyle]}>
        {/* The pill is drawn shorter than the 48 dp the undo button and an error can be tapped in. */}
        <View pointerEvents="none" style={[styles.pill, !plain && styles.pillInset, { backgroundColor: colors.toast, borderColor: colors.toastBorder }]} />
        {cheer ? <AileyCheer size={narrow ? 32 : 38} /> : null}
        {isError && !hasAction ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${toast.message}, 닫기`} onPress={press(dismissToast)} onResponderStart={onResponderStart}
            style={({ pressed }) => [styles.dismiss, pressed && styles.pressed]}>
            {message}
          </Pressable>
        ) : message}
        {hasAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toast.actionLabel}
            onPress={press(triggerActiveToastAction)} onResponderStart={onResponderStart}
            style={({ pressed }) => [styles.action, !!toast.extra && styles.actionBeside, pressed && styles.pressed]}>
            <Text maxFontSizeMultiplier={1.35} style={[type.smallStrong as TextStyle, { color: colors.accentText }]}>
              {toast.actionLabel}
            </Text>
          </Pressable>
        ) : null}
        {hasAction && toast.extra ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toast.extra.label}
            onPress={press(triggerActiveToastExtra)} onResponderStart={onResponderStart}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
            <Text maxFontSizeMultiplier={1.35} style={[type.smallStrong as TextStyle, { color: colors.accentText }]}>
              {toast.extra.label}
            </Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </GestureDetector>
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
