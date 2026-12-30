import { Children, type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, IconButton, type IconName, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

const PAD = 6;
const BORDER = 1;

/**
 * Equal tiles on one line. `ruler` is a word every tile has to hold: where large text or a narrow screen leaves no room
 * for it, all of them go to the next of `columns` together, so no tile is cut or left over at an odd width.
 * `pad` is what stands between that word and the edge of its tile.
 */
export function Tiles({ ruler, columns, gap = space.sm, pad = PAD + BORDER, children }: {
  ruler: string; columns: readonly number[]; gap?: number; pad?: number; children: ReactNode;
}) {
  const [room, setRoom] = useState(0);
  const [word, setWord] = useState(0);
  const items = Children.toArray(children);
  const widthOf = (count: number) => Math.floor((room - gap * (count - 1)) / count);
  const fitting = columns.filter((count) => count <= items.length);
  const count = fitting.find((n) => !room || widthOf(n) >= word + 2 * pad) ?? 1;
  return (
    <View style={[styles.tiles, { gap }]} onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
      <View
        aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.ruler}
        onLayout={(event) => setWord(Math.ceil(event.nativeEvent.layout.width))}>
        <Txt variant="smallStrong" numberOfLines={1}>{ruler}</Txt>
      </View>
      {items.map((item, index) => (
        <View key={index} style={{ flexGrow: 1, flexShrink: 1, flexBasis: room ? widthOf(count) : 0 }}>{item}</View>
      ))}
    </View>
  );
}

/** A choice (`selected` while it is on), or with `value` a setting and what it stands at. */
export function Tile({ icon, label, value, sub, selected, accessibilityLabel, onPress }: {
  icon?: IconName; label: string; value?: string; sub?: string; selected?: boolean; accessibilityLabel?: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  const ink = selected ? colors.accentText : colors.text;
  const name = icon ? <Icon name={icon} size={value ? 14 : 18} color={selected ? colors.accentText : colors.textMuted} /> : null;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? [label, value ?? sub].filter(Boolean).join(', ')}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.tile, !icon && !value && !sub && styles.short,
        {
          backgroundColor: selected ? colors.accentSoft : pressed ? colors.border : colors.surfaceMuted,
          borderColor: selected ? colors.accent : 'transparent',
        },
      ]}>
      {value ? (
        <>
          <View style={styles.name}>
            {name}
            <Txt variant="small" tone="muted">{label}</Txt>
          </View>
          <Txt variant="smallStrong" numberOfLines={2} style={styles.center}>{value}</Txt>
        </>
      ) : (
        <>
          {name}
          <Txt variant="smallStrong" style={[styles.center, { color: ink }]}>{label}</Txt>
          {sub ? <Txt variant="small" tone={selected ? 'accent' : 'muted'}>{sub}</Txt> : null}
        </>
      )}
    </Pressable>
  );
}

/** The title line of a page inside a sheet: the way back to the first page, or one more choice at the right. */
export function PageHead({ title, onBack, backLabel, action }: {
  title: string; onBack?: () => void; backLabel?: string; action?: { icon: IconName; label: string; onPress: () => void };
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.head}>
      {onBack ? <IconButton name="chevron-left" label={backLabel ?? '뒤로'} onPress={onBack} style={styles.back} /> : null}
      <Txt variant="heading" accessibilityRole="header" style={styles.title}>{title}</Txt>
      {action ? (
        <Pressable
          accessibilityRole="button" accessibilityLabel={action.label}
          onPress={() => {
            haptic.tap();
            action.onPress();
          }}
          style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.surfaceMuted }]}>
          <Icon name={action.icon} size={16} color={colors.accentText} />
          <Txt variant="smallStrong" tone="accent">{action.label}</Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap' },
  ruler: { position: 'absolute', opacity: 0 },
  tile: {
    flexGrow: 1, minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: PAD, paddingVertical: space.sm,
    borderRadius: radius.md, borderWidth: BORDER,
  },
  short: { minHeight: 48 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  center: { textAlign: 'center' },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', minHeight: 44, marginBottom: space.sm },
  back: { width: 44, height: 44, marginLeft: -space.md },
  title: { flexShrink: 1, marginRight: 'auto' },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.sm, marginRight: -space.sm, borderRadius: radius.sm,
  },
});
