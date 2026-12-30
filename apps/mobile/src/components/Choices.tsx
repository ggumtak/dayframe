import { Children, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { AiIcon } from './AiIcon';
import { Icon, type IconName, Txt } from './ui';

/** A setting shown with its value: a small name, what it is now, and a mark that says it opens. */
export function ValueTile({ label, value, names, quiet, muted, open, line, onPress, onClear, a11yLabel, clearLabel }: {
  label: string;
  value?: string;
  /** The value only names what is inside: smaller, so that it is read as that. */
  names?: boolean;
  /** Nobody chose this value: it is what happens when nothing is said. */
  muted?: boolean;
  open: boolean;
  /** Name and value beside each other, for text too large to stand two in a row. */
  line?: boolean;
  /** No fill, on one line: a lesser setting inside an open one. */
  quiet?: boolean;
  onPress: () => void;
  onClear?: () => void;
  a11yLabel?: string;
  clearLabel?: string;
}) {
  const { colors } = useTheme();
  const ink = open ? 'accent' : muted ? 'muted' : 'default';
  // A list of names is too long to stand beside its label in large text.
  const beside = line && !names;
  return (
    <View style={[styles.tile, quiet ? styles.quiet : { backgroundColor: open ? colors.accentSoft : colors.surfaceMuted, borderColor: open ? colors.accent : 'transparent' }]}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={a11yLabel ?? (value ? `${label}, ${value}` : label)}
        accessibilityState={{ expanded: open }} aria-expanded={open}
        onPress={onPress}
        style={({ pressed }) => [styles.tileMain, quiet && styles.quietMain, onClear && styles.beforeClear, pressed && { opacity: 0.6 }]}>
        <View style={[styles.words, (beside || quiet) && styles.wordsLine]}>
          {value ? <Txt variant="small" tone="muted">{label}</Txt> : null}
          <Txt variant={value && (quiet || names) ? 'smallStrong' : 'bodyStrong'} tone={ink} numberOfLines={line || !value ? 2 : 1} style={beside ? styles.valueEnd : quiet && styles.valueNext}>{value ?? label}</Txt>
        </View>
        {onClear ? null : <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={open ? colors.accentText : colors.textMuted} />}
      </Pressable>
      {onClear ? (
        <Pressable accessibilityRole="button" accessibilityLabel={clearLabel} onPress={() => { haptic.tap(); onClear(); }}
          style={({ pressed }) => [styles.clear, pressed && { opacity: 0.5 }]}>
          <Icon name="x" size={16} color={open ? colors.accentText : colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export interface Choice {
  key: string;
  label: string;
  icon?: IconName | 'ai';
  /** A list's own colour, on the icon only. */
  color?: string;
  count?: number;
  danger?: boolean;
  selected?: boolean;
  a11yLabel?: string;
  onPress: () => void;
  onLongPress?: () => void;
}

/** Equal cells in full rows: whatever the number of choices, no gap at the end and no button of another size. */
export function ChoiceGrid({ choices, columns, look = 'word' }: {
  choices: Choice[];
  columns: number;
  /** `word`: the word alone. `tool`: its icon above it. `entry`: icon, name and count from the left, for names of any length. */
  look?: 'word' | 'tool' | 'entry';
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const large = width / Math.max(1, fontScale) < 280;
  const across = large ? (look === 'word' ? 2 : 1) : columns;
  const rows: Choice[][] = [];
  for (let at = 0; at < choices.length; at += across) rows.push(choices.slice(at, at + across));
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <View key={row[0].key} style={styles.row}>
          {row.map((choice) => {
            const ink = choice.selected ? colors.accentText : choice.danger ? colors.danger : colors.text;
            const aside = look === 'entry' || (look === 'tool' && large);
            return (
              <Pressable
                key={choice.key} accessibilityRole="button" accessibilityLabel={choice.a11yLabel ?? (choice.count ? `${choice.label} ${choice.count}` : choice.label)}
                accessibilityState={{ selected: !!choice.selected }} aria-selected={!!choice.selected}
                onPress={() => { haptic.tap(); choice.onPress(); }} onLongPress={choice.onLongPress}
                style={({ pressed }) => [
                  styles.cell, look === 'tool' && !large && styles.tool, aside && styles.entry,
                  { backgroundColor: choice.selected ? colors.accentSoft : colors.surfaceMuted, borderColor: choice.selected ? colors.accent : 'transparent' },
                  pressed && { opacity: 0.6 },
                ]}>
                {choice.icon === 'ai' ? <AiIcon size={20} color={colors.textMuted} /> : choice.icon ? (
                  <Icon name={choice.icon} size={look === 'tool' ? 20 : 16}
                    color={choice.color ?? (choice.selected ? colors.accentText : choice.danger ? colors.danger : colors.textMuted)} />
                ) : null}
                <Txt variant="smallStrong" numberOfLines={2} style={[{ color: ink }, aside ? styles.entryName : styles.word]}>{choice.label}</Txt>
                {choice.count ? <Txt variant="small" tone="muted" tabular>{choice.count}</Txt> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/** Two halves of one line; one above the other where the text is too large for that. */
export function Pair({ stacked, children }: { stacked?: boolean; children: ReactNode }) {
  if (!stacked) return <View style={styles.row}>{children}</View>;
  // A row for each: in a column, a tile that grows from nothing has no height of its own on a phone.
  return <View style={styles.grid}>{Children.toArray(children).map((child, index) => <View key={index} style={styles.row}>{child}</View>)}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  grid: { gap: space.sm },
  tile: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, flexDirection: 'row', borderRadius: radius.lg, borderWidth: 1 },
  tileMain: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: 6 },
  beforeClear: { paddingRight: 0 },
  clear: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1, minWidth: 0 },
  wordsLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  valueEnd: { flex: 1, textAlign: 'right' },
  valueNext: { flex: 1 },
  quiet: { borderColor: 'transparent' },
  quietMain: { minHeight: 44, paddingHorizontal: space.sm, paddingVertical: 0 },
  cell: {
    flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 6,
    borderRadius: radius.md, borderWidth: 1,
  },
  tool: { minHeight: 64, gap: 6 },
  entry: { flexDirection: 'row', justifyContent: 'flex-start', gap: space.sm, minHeight: 48, paddingHorizontal: space.md },
  word: { textAlign: 'center' },
  entryName: { flex: 1 },
});
