import Feather from '@expo/vector-icons/Feather';
import { type ReactNode, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import type { IconName } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

/** Right-to-left: how far the row must travel before it stays open on the [삭제] button. */
const DELETE_THRESHOLD = 40;
/** Left-to-right: how far before the positive action runs. */
const RIGHT_THRESHOLD = 72;
/** Horizontal travel before a swipe starts at all, so vertical scrolling stays vertical (see TaskRow). */
const SWIPE_ACTIVE_OFFSET = 20;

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

  useEffect(() => {
    if (!enabled) swipe.current?.close();
  }, [enabled]);

  const remove = () => {
    swipe.current?.close();
    haptic.warning();
    onDelete();
  };

  return (
    <Swipeable
      ref={swipe}
      enabled={enabled}
      friction={1.6}
      overshootFriction={8}
      leftThreshold={RIGHT_THRESHOLD}
      rightThreshold={DELETE_THRESHOLD}
      dragOffsetFromLeft={SWIPE_ACTIVE_OFFSET}
      dragOffsetFromRight={-SWIPE_ACTIVE_OFFSET}
      renderLeftActions={onSwipeRight ? () => (
        <View style={[styles.left, { backgroundColor: colors.accent }]}>
          <Feather name={rightIcon} size={18} color={colors.onAccent} />
          <Text style={[styles.label, { color: colors.onAccent }]}>{rightLabel}</Text>
        </View>
      ) : undefined}
      renderRightActions={() => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={remove}
          style={[styles.action, { backgroundColor: colors.danger }]}>
          <Feather name="trash-2" size={18} color={colors.onDanger} />
          <Text style={[styles.label, { color: colors.onDanger }]}>삭제</Text>
        </Pressable>
      )}
      onSwipeableWillOpen={(direction) => {
        // 'right' = the left actions opened (a left-to-right swipe). The delete side only opens; it never acts.
        if (direction !== 'right' || !onSwipeRight) return;
        swipe.current?.close();
        haptic.success();
        onSwipeRight();
      }}>
      {children}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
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
