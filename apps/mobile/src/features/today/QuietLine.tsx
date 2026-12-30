import { Pressable, StyleSheet } from 'react-native';

import { Icon, type IconName, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

/**
 * One line under 할 일's list that leads somewhere else (습관, 읽을 책, 피드백). Shown only while it has something to say.
 * With `icon` it acts at once instead (남은 일 내일로): the icon stands before its words and nothing points onward.
 */
export function QuietLine({ title, detail, label, hint, icon, onPress }: {
  icon?: IconName; title: string; detail?: string; label?: string; hint?: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label ?? [title, detail].filter(Boolean).join(', ')} accessibilityHint={hint}
      onPress={() => { haptic.tap(); onPress(); }}
      style={({ pressed }) => [styles.line, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      {icon ? <Icon name={icon} size={16} color={colors.textMuted} /> : null}
      <Txt variant="smallStrong" tabular>{title}</Txt>
      <Txt variant="small" tone="muted" numberOfLines={1} style={styles.detail}>{detail ?? ''}</Txt>
      {icon ? null : <Icon name="chevron-right" size={16} color={colors.textMuted} />}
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
