import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMotion } from '@/theme';

// See scripts/art/ailey.py. One decode and a clipped translation on the UI thread.
// The last frame is the resting pose. No looping or frame-by-frame JS timers.
const COLUMNS = 6;
const ROWS = 4;
const FRAMES = COLUMNS * ROWS;
const atlas = require('../../assets/images/ailey-cheer.png');

export function AileyCheer({ size, still = false }: { size: number; still?: boolean }) {
  const { reduced } = useMotion();
  const [loaded, setLoaded] = useState(false);
  const progress = useSharedValue(0);
  const animate = !reduced && !still;
  useEffect(() => {
    if (!loaded || !animate) return;
    progress.set(0);
    progress.set(withTiming(FRAMES, { duration: 1000, easing: Easing.linear }));
    return () => cancelAnimation(progress);
  }, [animate, loaded, progress]);

  const pose = useAnimatedStyle(() => {
    const index = animate ? Math.min(FRAMES - 1, Math.floor(progress.value)) : FRAMES - 1;
    return {
      transform: [{ translateX: -(index % COLUMNS) * size }, { translateY: -Math.floor(index / COLUMNS) * size }],
    };
  });
  const sheet = { width: COLUMNS * size, height: ROWS * size };
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, overflow: 'hidden', flexShrink: 0 }}>
      <Animated.View style={[sheet, pose]}>
        <Image accessible={false} source={atlas} resizeMode="stretch" fadeDuration={0} style={sheet}
          onLoad={() => setLoaded(true)} />
      </Animated.View>
    </View>
  );
}
