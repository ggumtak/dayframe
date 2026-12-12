import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, type IconName, SectionCard, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

/** Same single-line empty state and inline action as Today. A filter can be cleared without adding a hidden task. */
export function EmptyTaskCard({ title, action, children }: {
  title: string;
  action?: { label: string; accessibilityLabel?: string; icon: IconName; onPress: () => void };
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const message = <Txt variant="bodyStrong" tone="muted" style={styles.title}>{title}</Txt>;
  return (
    <SectionCard>
      {action ? (
        <Pressable accessibilityRole="button" accessibilityLabel={action.accessibilityLabel ?? action.label}
          accessibilityHint={title} onPress={() => { haptic.tap(); action.onPress(); }}
          style={({ pressed }) => [styles.empty, pressed && { opacity: 0.6 }]}>
          {message}
          <View style={styles.action}>
            <Icon name={action.icon} size={16} color={colors.accentText} />
            <Txt variant="smallStrong" tone="accent">{action.label}</Txt>
          </View>
        </Pressable>
      ) : <View style={styles.empty}>{message}</View>}
      {children}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  empty: { padding: space.xl, gap: space.md, alignItems: 'center' },
  title: { textAlign: 'center' },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
