import { Pressable, StyleSheet } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

/** One line under 할 일's list that leads somewhere else (습관, 읽을 책, 피드백). Shown only while it has something to say. */
export function QuietLine({ title, detail, label, hint, onPress }: {
  title: string; detail?: string; label?: string; hint?: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label ?? [title, detail].filter(Boolean).join(', ')} accessibilityHint={hint}
      onPress={() => { haptic.tap(); onPress(); }}
      style={({ pressed }) => [styles.line, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="smallStrong" tabular>{title}</Txt>
      <Txt variant="small" tone="muted" numberOfLines={1} style={styles.detail}>{detail ?? ''}</Txt>
      <Icon name="chevron-right" size={16} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.lg, paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  detail: { flex: 1 },
});
