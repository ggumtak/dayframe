import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useTheme } from '@/theme';

const angles = ['0deg', '60deg', '120deg', '180deg', '240deg', '300deg'] as const;

/** A single short burst lives with the newly checked box. It never holds up the row removal. */
export function CheckSpark({ color, size }: { color: string; size: number }) {
  const { completionEffect } = usePersonalPrefs();
  const { colors } = useTheme();
  const phase = useSharedValue(0);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, (1 - phase.value) * 2.3),
    transform: [{ translateY: -size * (0.5 + 0.57 * phase.value) }, { scaleY: 1 - phase.value * 0.55 }],
  }));
  useEffect(() => {
    if (completionEffect === 'off') return;
    phase.set(withTiming(1, { duration: 225, easing: Easing.out(Easing.quad) }));
    return () => cancelAnimation(phase);
  }, [phase, completionEffect]);
  if (completionEffect === 'off') return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {angles.map((rotate, i) => (
        <View key={rotate} style={[styles.arm, { transform: [{ rotate }] }]}>
          <Animated.View style={[styles.ray, { backgroundColor: i % 2 ? colors.accent : color }, style]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  arm: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  ray: { width: 2.5, height: 6, borderRadius: 2 },
});
