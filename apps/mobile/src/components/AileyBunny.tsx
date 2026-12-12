import { memo, useId } from 'react';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Stop } from 'react-native-svg';

import { bunnyColors as ink } from '@/theme/tokens';

/** Ailey's portrait. Keep the eyes and ears distinct even in a 34 dp header. */
export const AileyBunny = memo(function AileyBunny({ size, happy = false }: { size: number; happy?: boolean }) {
  const fur = 'ailey' + useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <Svg width={size} height={size} viewBox="0 0 96 96" pointerEvents="none"
      accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Defs>
        <LinearGradient id={fur} x1="0%" y1="0%" x2="15%" y2="100%">
          <Stop offset="0%" stopColor={ink.crown} />
          <Stop offset="72%" stopColor={ink.fur} />
          <Stop offset="100%" stopColor={ink.chin} />
        </LinearGradient>
      </Defs>
      <G stroke={ink.outline} strokeWidth={3.4} strokeLinejoin="round" fill={`url(#${fur})`}>
        <Path d="M28 37C16 23 17 6 27 5C38 3 42 23 43 31M53 30C57 10 69 4 77 12C83 18 78 26 70 37" />
        <Path d="M47 27C21 27 13 41 10 53C3 73 21 84 47 84C78 84 94 72 85 51C80 36 69 27 47 27Z" />
      </G>
      <Path fill={ink.innerEar} d="M30 29C26 23 23 13 28 12C32 11 35 20 36 28ZM60 28C63 20 68 14 72 17C76 20 71 26 67 31Z" />
      <G fill={ink.blush}>
        <Ellipse cx={22} cy={64} rx={7.5} ry={4.5} />
        <Ellipse cx={74} cy={64} rx={7.5} ry={4.5} />
      </G>
      {happy ? (
        <Path d="M24 56Q30 46 36 56M60 56Q66 46 72 56" stroke={ink.eyes} strokeWidth={5.4} strokeLinecap="round" fill="none" />
      ) : (
        <G fill={ink.eyes}>
          <Ellipse cx={30} cy={55} rx={5.6} ry={6.8} />
          <Ellipse cx={66} cy={55} rx={5.6} ry={6.8} />
          <Circle cx={28.5} cy={52.5} r={2} fill={ink.glint} />
          <Circle cx={64.5} cy={52.5} r={2} fill={ink.glint} />
        </G>
      )}
      <Path d="M42 62Q45 66 48 61Q51 66 54 62" stroke={ink.smile} strokeWidth={3} strokeLinecap="round" fill="none" />
      <Ellipse cx={48} cy={58} rx={3.3} ry={2.4} fill={ink.nose} />
      <G stroke={ink.outline} strokeWidth={3}>
        <Ellipse cx={28} cy={82} rx={10} ry={8} rotation={18} origin="28,82" fill={ink.paws} />
        <Ellipse cx={68} cy={82} rx={10} ry={8} rotation={-18} origin="68,82" fill={ink.paws} />
      </G>
      <Path d="M71 31C64 25 64 20 69 19C72 18 76 21 76 23C81 16 89 20 86 26C85 30 79 34 75 36Z"
        fill={ink.heart} stroke={ink.heartEdge} strokeWidth={2.7} strokeLinejoin="round" />
    </Svg>
  );
});
