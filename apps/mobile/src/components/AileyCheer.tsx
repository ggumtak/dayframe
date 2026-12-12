import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMotion } from '@/theme';

import { AileyBunny } from './AileyBunny';

/** A single quick hop. Only the wrapper moves, with no per-frame React work. */
export function AileyCheer({ size, still = false }: { size: number; still?: boolean }) {
  const { reduced } = useMotion();
  const progress = useSharedValue(0);
  const animate = !reduced && !still;
  useEffect(() => {
    if (!animate) return;
    progress.set(0);
    progress.set(withTiming(1, { duration: 440, easing: Easing.linear }));
    return () => cancelAnimation(progress);
  }, [animate, progress]);

  const hop = useAnimatedStyle(() => {
    const t = animate ? progress.value : 1;
    return {
      transform: [
        { translateY: size * interpolate(t, [0, 0.12, 0.38, 0.47, 0.73, 1], [0, 0.03, -0.12, -0.12, 0.02, 0]) },
        { rotate: `${interpolate(t, [0, 0.4, 0.75, 1], [0, -9, 3, 0])}deg` },
      ],
    };
  });
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={hop}>
        <AileyBunny size={size * 0.92} happy={!still} />
      </Animated.View>
    </View>
  );
}
