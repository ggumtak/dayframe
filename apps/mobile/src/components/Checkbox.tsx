import Feather from '@expo/vector-icons/Feather';
import { memo, useEffect, useRef } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { CheckSpark } from '@/components/CheckSpark';
import { haptic } from '@/lib/haptics';
import { type PriorityLevel, priorityTone, SPRING_SNAPPY, useMotion, useTheme } from '@/theme';

/** The outline: firm enough to carry the priority colour at 20dp. */
const BORDER_WIDTH = 1.8;

type CheckProps = { checked: boolean; done?: boolean; size?: number; priority?: PriorityLevel };

function useCheckAppearance({ checked, done, size = 20, priority = 4 }: CheckProps) {
  const { colors } = useTheme();
  const tone = priorityTone(colors, priority);
  const fill = done ? colors.textFaint : tone.fill;
  return {
    fill,
    box: {
      width: size, height: size, borderRadius: Math.round(size * 0.25), borderWidth: size < 18 ? 1.5 : BORDER_WIDTH,
      borderColor: checked ? fill : tone.mark, backgroundColor: checked ? fill : tone.soft,
      alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    mark: checked ? <Feather name="check" size={Math.round(size * 0.7)} color={done ? colors.surface : colors.onAccent} /> : null,
  };
}

/** For a whole row that is already a checkbox. No nested touch target, sound or screen reader stop. */
export function CheckMark(props: CheckProps) {
  const { box, mark } = useCheckAppearance(props);
  return <View pointerEvents="none" aria-hidden style={box}>{mark}</View>;
}

/**
 * A task's check: a rounded square in the task's priority colour (DESIGN.md "우선순위 4색"). Unchecked, the outline is the
 * priority colour with its faint wash inside (no priority: the neutral `control` outline, empty). Checking fills it with
 * that colour (no priority: the accent) with a small bounce, so finishing something feels like something. `done` draws a
 * completed item that has settled: a quiet grey square with a check. The multi-select mark is round (`SelectBox`), so the
 * two never look alike.
 */
export const Checkbox = memo(function Checkbox({ checked, done, size = 20, priority = 4, onPress, label, canPress, hitSlop = 10 }: CheckProps & {
  onPress: () => void; label: string; hitSlop?: number;
  /** Optional guard (e.g. a sortable list's tap guard): when false, skips press animation, haptic and `onPress`. */
  canPress?: () => boolean;
}) {
  const { fill, box, mark } = useCheckAppearance({ checked, done, size, priority });
  const { reduced } = useMotion();
  const scale = useSharedValue(1);
  const checkScale = useSharedValue(checked ? 1 : 0.5);
  const wasChecked = useRef(checked);

  useEffect(() => {
    if (checked && !wasChecked.current) {
      if (reduced) {
        checkScale.set(1);
      } else {
        checkScale.set(0.5);
        checkScale.set(withSpring(1, SPRING_SNAPPY));
      }
    } else if (!checked) {
      checkScale.set(0.5);
    }
    wasChecked.current = checked;
  }, [checked, reduced, checkScale]);

  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const checkAnimated = useAnimatedStyle(() => ({ transform: [{ scale: checkScale.value }] }));

  return (
    <Pressable
      accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked }} aria-checked={checked} hitSlop={hitSlop}
      onPressIn={() => {
        if (canPress && !canPress()) return;
        if (!reduced) scale.set(withTiming(0.88, { duration: 70 }));
      }}
      onPressOut={() => {
        if (!reduced) scale.set(withSpring(1, SPRING_SNAPPY));
      }}
      onPress={() => {
        if (canPress && !canPress()) return;
        if (!reduced) {
          scale.set(withSequence(withTiming(0.82, { duration: 80 }), withSpring(1, { damping: 9, stiffness: 320 })));
        }
        if (checked) haptic.light();
        else haptic.success();
        onPress();
      }}>
      <Animated.View style={[box, animated]}>
        {checked ? <Animated.View style={checkAnimated}>{mark}</Animated.View> : null}
      </Animated.View>
      {checked && !done && !reduced ? <CheckSpark size={size} color={fill} /> : null}
    </Pressable>
  );
});
