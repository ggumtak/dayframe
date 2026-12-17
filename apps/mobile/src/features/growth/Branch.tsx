import { memo, useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path } from 'react-native-svg';

import { useTheme } from '@/theme';

import { drawing } from './bough';

export const Branch = memo(function Branch({ count }: { count: number }) {
  const { colors } = useTheme();
  const layers = useMemo(() => drawing(count), [count]);
  const ink = colors.accentText;
  const line = colors.textMuted;
  const faces = [colors.accentRamp[1], colors.accent, colors.accent, ink];
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={count ? `연습 ${count}회` : '씨앗'}
      style={{ width: '100%', maxWidth: 530, aspectRatio: 360 / 186, alignSelf: 'center' }}>
      <Svg width="100%" height="100%" viewBox="0 0 360 186">
        <G fill="none" strokeLinecap="round">
          <Circle cx={181} cy={93} r={80} fill={colors.accent} opacity={0.052} />
          <Path d="M86 103A98 98 0 0 1 160 7M241 22Q269 43 278 79" stroke={colors.accent} opacity={0.2} />
          <Circle cx={248} cy={37} r={14} fill={colors.accentRamp[0]} opacity={0.76} />
          <Path d="M112 68l2.3 6.7 6.7 2.3-6.7 2.3L112 86l-2.3-6.7L103 77l6.7-2.3Z"
            fill={colors.accentRamp[1]} opacity={0.78} />
          <Path stroke={line} opacity={0.26} strokeWidth={1.2}
            d="M37 110Q49 106 68 109T99 109M60 116Q68 115 74 116M231 50Q245 46 265 49T300 48M272 56L284 55" />
          <Ellipse cx={179} cy={166} rx={86} ry={7} fill={colors.accent} opacity={0.07} />
          <Path stroke={ink} opacity={0.32} strokeWidth={1.2}
            d="M66 166L95 166M108 166Q150 164 167 165T251 165L278 165M288 165L299 165M134 173L166 174M214 173L222 173" />
          <Path d="M132 164Q153 156 175 158T222 165Z" fill={colors.accentRamp[0]} />
          <Path stroke={line} strokeWidth={1.45}
            d="M126 165Q133 155 143 162M211 164Q221 151 230 165M118 165L120 165M241 165L247 165" />
          <G fill={ink} opacity={0.52}>
            <Circle cx={83} cy={80} r={1.8} /><Circle cx={229} cy={23} r={1.7} />
            <Circle cx={155} cy={10} r={2.4} /><Circle cx={274} cy={129} r={2.2} />
            <Circle cx={94} cy={150} r={1.4} /><Circle cx={111} cy={48} r={1.4} />
          </G>
          {!count ? <G>
            <Path d="M171 158C112 134 138 85 180 91C217 96 211 150 171 158Z" fill={colors.accent} />
            <Path d="M171 158C208 150 211 97 180 91Q170 117 171 158Z" fill={ink} />
            <Path d="M171 157C145 107 175 54 207 59Q222 62 214 70Q209 74 203 67"
              stroke={line} strokeWidth={3.4} />
            <Path d="M171 155Q153 117 172 87" stroke={colors.surface} strokeWidth={3} />
            <Path d="M135 63L128 52M146 56L145 47M129 75L118 72" stroke={ink} strokeWidth={2} />
          </G> : <>
            {layers.map(group => group.wood ? <Path key={group.level} d={group.wood} stroke={line}
              opacity={group.level === 0 ? 0.76 : 1} strokeWidth={[0.95, 1.6, 2.3, 4][group.level]} /> : null)}
            {layers.map(group => (
              <G key={group.level}>
                {group.faces.map((d, i) => d ? <Path key={i} d={d} fill={faces[i]} opacity={[0.85, 0.68, 1, 1][i]} /> : null)}
                {group.fold ? <Path d={group.fold} fill={colors.surface} opacity={0.24} /> : null}
                {group.vein ? <Path d={group.vein} stroke={colors.surface} opacity={group.level < 2 ? 0.56 : 0.9} strokeWidth={[0.6, 0.75, 1, 1.45][group.level]} /> : null}
              </G>
            ))}
          </>}
        </G>
      </Svg>
    </View>
  );
});
