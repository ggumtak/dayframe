import { Pressable, View } from 'react-native';

import { Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import type { TaskKind } from './taskKind';
import { kindCopy as copy } from './taskKindCopy';

export function TaskKindToggle({ value, onChange }: { value?: TaskKind; onChange: (kind: TaskKind) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ marginVertical: space.xs, gap: space.xs }}>
      {!value && <Txt variant="caption" tone="muted">{copy.mixed}</Txt>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Txt variant="small" tone="muted" numberOfLines={2} style={{ flexShrink: 1 }}>{copy.heading}</Txt>
        <View accessibilityRole="radiogroup" accessibilityLabel={copy.heading}
          style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.md }}>
          {(['focus', 'check'] as const).map(kind => (
            <Pressable key={kind} accessibilityRole="radio" accessibilityLabel={copy[kind]}
              accessibilityState={{ checked: value === kind }} aria-checked={value === kind} onPress={() => onChange(kind)}
              style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md,
                backgroundColor: value === kind ? colors.accentSoft : undefined }}>
              <Txt variant="smallStrong" tone={value === kind ? 'accent' : 'muted'}>{copy[kind]}</Txt>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}
