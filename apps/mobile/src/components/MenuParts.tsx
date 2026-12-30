import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { Icon, type IconName, Txt } from './ui';

/** Two or three equal things on one line of a sheet, or all of them under each other where large text needs the width. */
export function useMenuStack() {
  const { width, fontScale } = useWindowDimensions();
  return width / fontScale < 300;
}

export function MenuTiles({ children }: { children: ReactNode }) {
  return <View style={[styles.tiles, useMenuStack() && styles.stack]}>{children}</View>;
}

/** One of the few things a menu is opened for, with its picture above its name. */
export function MenuTile({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  const stack = useMenuStack();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.box, styles.tile, stack ? styles.tileRow : styles.equal,
        { backgroundColor: colors.surfaceMuted }, pressed && styles.pressed]}>
      <Icon name={icon} size={24} color={colors.textMuted} />
      <Txt variant="smallStrong" style={!stack && styles.center}>{label}</Txt>
    </Pressable>
  );
}

/** A place to go to from a menu: two of them on a line, quieter than what the menu is opened for. */
export function MenuLink({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  const stack = useMenuStack();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.link, !stack && styles.equal, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={20} color={colors.textMuted} />
      <Txt style={styles.linkLabel}>{label}</Txt>
    </Pressable>
  );
}

/** A setting with what it stands at. Its choices unfold under the line of boxes while `open`. */
export function ValueBox({ label, value, open, onPress }: { label: string; value: string; open: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const stack = useMenuStack();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${value}`} aria-expanded={open}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.box, styles.value, !stack && styles.equal,
        { backgroundColor: colors.surfaceMuted, borderColor: open ? colors.accent : 'transparent' }, pressed && styles.pressed]}>
      <View style={styles.valueWords}>
        <Txt variant="small" tone="muted">{label}</Txt>
        <Txt variant="smallStrong" tabular>{value}</Txt>
      </View>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', gap: space.sm },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  equal: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.65 },
  box: { borderRadius: radius.card, borderWidth: 1, borderColor: 'transparent' },
  tile: { alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 88, paddingHorizontal: space.xs, paddingVertical: space.sm },
  tileRow: { flexDirection: 'row', justifyContent: 'flex-start', gap: space.lg, minHeight: 64, paddingHorizontal: space.lg },
  center: { textAlign: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, borderRadius: radius.md },
  linkLabel: { flexShrink: 1 },
  value: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 64, paddingHorizontal: space.md, paddingVertical: space.sm },
  valueWords: { flex: 1, minWidth: 0, gap: 4 },
});
