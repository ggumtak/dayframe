import Feather from '@expo/vector-icons/Feather';
import { type ComponentProps, type ReactNode, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Extrapolation, interpolate, type SharedValue, useAnimatedReaction, useAnimatedStyle,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { registerOpenSwipe, unregisterOpenSwipe } from '@/components/SortableList';
import type { IconName } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

/** Right-to-left: how far the row must travel before it stays open on the [삭제] button. */
const DELETE_THRESHOLD = 40;
/** Left-to-right: how far before the positive action runs. */
const RIGHT_THRESHOLD = 72;
/** Horizontal travel before a swipe starts at all, so vertical scrolling stays vertical (see TaskRow). */
const SWIPE_ACTIVE_OFFSET = 20;

function triggerThresholdHaptic() {
  haptic.tap();
}

function SwipeIconMotion({ translation, side, threshold, children }: {
  translation: SharedValue<number>; side: 'left' | 'right'; threshold: number; children: ReactNode;
}) {
  const anim = useAnimatedStyle(() => {
    const dist = side === 'left' ? translation.value : -translation.value;
    if (dist <= 0) return { opacity: 0, transform: [{ scale: 0.75 }] };
    return {
      opacity: interpolate(dist, [0, threshold * 0.7, threshold], [0.55, 0.92, 1], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(dist, [0, threshold * 0.85, threshold], [0.75, 1, 1.1], Extrapolation.CLAMP) }],
    };
  }, [side, threshold, translation]);
  return <Animated.View style={anim}>{children}</Animated.View>;
}

function SwipeSide({ translation, side, threshold, style, children }: {
  translation: SharedValue<number>; side: 'left' | 'right'; threshold: number;
  style: ComponentProps<typeof Animated.View>['style']; children: ReactNode;
}) {
  useAnimatedReaction(
    () => (side === 'left' ? translation.value >= threshold : translation.value <= -threshold),
    (crossed, prev) => {
      if (crossed && !prev) {
        scheduleOnRN(triggerThresholdHaptic);
      }
    },
    [side, threshold, translation],
  );
  const shown = useAnimatedStyle(() => {
    const dist = side === 'left' ? translation.value : -translation.value;
    if (dist <= 0) return { opacity: 0 };
    return {
      opacity: interpolate(dist, [0, threshold * 0.45, threshold], [0.45, 0.9, 1], Extrapolation.CLAMP),
    };
  }, [side, threshold, translation]);
  return <Animated.View style={[style, shown]}>{children}</Animated.View>;
}

/**
 * Wraps a row so swiping right-to-left reveals a red [삭제] button that deletes only when tapped (UX law 4: a swipe
 * alone never deletes). With `onSwipeRight`, swiping left-to-right runs that positive action at once (다시 열기 on a
 * finished task); the caller's toast carries the undo. Off while multi-select is active so taps stay unambiguous.
 */
export function SwipeDeleteRow({
  enabled = true,
  label = '삭제',
  onDelete,
  onSwipeRight,
  rightLabel = '다시 열기',
  rightIcon = 'rotate-ccw',
  children,
}: {
  enabled?: boolean;
  /** Screen-reader label of the delete button ("<title> 삭제"). */
  label?: string;
  onDelete: () => void;
  onSwipeRight?: () => void;
  rightLabel?: string;
  rightIcon?: IconName;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const swipe = useRef<SwipeableMethods>(null);
  const swipeToken = useMemo(() => ({ close: () => swipe.current?.close() }), []);
  const actionLock = useRef(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lockAction = useCallback(() => {
    actionLock.current = true;
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => {
      lockTimer.current = null;
      actionLock.current = false;
    }, 350);
  }, []);

  useEffect(() => {
    if (!enabled) {
      swipe.current?.close();
      unregisterOpenSwipe(swipeToken);
    }
  }, [enabled, swipeToken]);

  useEffect(() => () => {
    unregisterOpenSwipe(swipeToken);
    if (lockTimer.current) {
      clearTimeout(lockTimer.current);
      lockTimer.current = null;
    }
  }, [swipeToken]);

  const remove = () => {
    if (actionLock.current) return;
    lockAction();
    swipe.current?.close();
    unregisterOpenSwipe(swipeToken);
    haptic.warning();
    onDelete();
  };

  return (
    <Swipeable
      ref={swipe}
      enabled={enabled}
      friction={1.25}
      overshootFriction={8}
      leftThreshold={RIGHT_THRESHOLD}
      rightThreshold={DELETE_THRESHOLD}
      dragOffsetFromLeft={onSwipeRight ? SWIPE_ACTIVE_OFFSET : 9999}
      dragOffsetFromRight={-SWIPE_ACTIVE_OFFSET}
      onSwipeableOpenStartDrag={() => {
        registerOpenSwipe(swipeToken);
      }}
      onSwipeableClose={() => {
        unregisterOpenSwipe(swipeToken);
      }}
      renderLeftActions={onSwipeRight ? (_progress, translation) => (
        <SwipeSide translation={translation} side="left" threshold={RIGHT_THRESHOLD} style={[styles.left, { backgroundColor: colors.accent }]}>
          <SwipeIconMotion translation={translation} side="left" threshold={RIGHT_THRESHOLD}>
            <Feather name={rightIcon} size={18} color={colors.onAccent} />
          </SwipeIconMotion>
          <Text style={[styles.label, { color: colors.onAccent }]}>{rightLabel}</Text>
        </SwipeSide>
      ) : undefined}
      renderRightActions={(_progress, translation) => (
        <SwipeSide translation={translation} side="right" threshold={DELETE_THRESHOLD} style={styles.right}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={remove}
            style={[styles.action, { backgroundColor: colors.danger }]}>
            <SwipeIconMotion translation={translation} side="right" threshold={DELETE_THRESHOLD}>
              <Feather name="trash-2" size={18} color={colors.onDanger} />
            </SwipeIconMotion>
            <Text style={[styles.label, { color: colors.onDanger }]}>삭제</Text>
          </Pressable>
        </SwipeSide>
      )}
      onSwipeableWillOpen={(direction) => {
        registerOpenSwipe(swipeToken);
        // 'right' = the left actions opened (a left-to-right swipe). The delete side only opens; it never acts.
        if (direction !== 'right' || !onSwipeRight) return;
        swipe.current?.close();
        unregisterOpenSwipe(swipeToken);
        if (actionLock.current) return;
        lockAction();
        haptic.success();
        onSwipeRight();
      }}>
      {children}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  right: { flexDirection: 'row' },
  action: {
    width: 80,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: space.sm,
  },
  left: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.xl },
  label: {
    fontSize: 12,
    fontWeight: '700',
  },
});
