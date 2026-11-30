import Feather from '@expo/vector-icons/Feather';
import { type ReactNode, useRef } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

const DELETE_THRESHOLD = 72;

/**
 * Wraps a completed-record row so swiping right-to-left deletes it immediately (or on tapping the red action).
 * Disabled while multi-select mode is active so taps stay unambiguous.
 */
export function SwipeDeleteRow({
  enabled = true,
  label = '삭제',
  onDelete,
  children,
}: {
  enabled?: boolean;
  label?: string;
  onDelete: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const swipe = useRef<SwipeableMethods>(null);

  if (!enabled) return <>{children}</>;

  const trigger = () => {
    swipe.current?.close();
    haptic.warning();
    onDelete();
  };

  return (
    <Swipeable
      ref={swipe}
      friction={1.6}
      overshootFriction={8}
      rightThreshold={DELETE_THRESHOLD}
      renderRightActions={() => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={trigger}
          style={[styles.action, { backgroundColor: colors.danger }]}>
          <Feather name="trash-2" size={18} color={colors.onDanger} />
          <Text style={[styles.label, { color: colors.onDanger }]}>삭제</Text>
        </Pressable>
      )}
      onSwipeableWillOpen={(direction) => {
        if (direction !== 'left') return;
        trigger();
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
  label: {
    fontSize: 12,
    fontWeight: '700',
  },
});
