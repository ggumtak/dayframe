import { type ReactNode, useRef } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewInstance, type StyleProp, StyleSheet, type TextStyle, TextInput, useWindowDimensions, View } from 'react-native';

import { SortableList, SortScrollContext, useSortScroll } from '@/components/SortableList';
import { Button, Card, Icon, IconButton, type IconName, Txt } from '@/components/ui';
import { CARD_GAP, CARD_INSET, radius, space, type, useTheme } from '@/theme';

export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  fill: { flex: 1, minWidth: 0 },
  stack: { gap: 8 },
  pad: { padding: CARD_INSET, gap: CARD_GAP, paddingBottom: 36 },
  action: { minWidth: 48, minHeight: 48, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  input: { ...type.heading, minHeight: 50, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.md },
  hint: { textAlign: 'center', paddingVertical: 7 },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 6 },
});

export function Action({ icon, label, run, danger }: { icon: IconName; label: string; run: () => void; danger?: boolean }) {
  const { colors } = useTheme();
  return <IconButton name={icon} label={label} color={danger ? colors.danger : colors.textMuted} style={styles.action} onPress={run} />;
}

export function Link({ text, label, run, danger }: { text: string; label?: string; run: () => void; danger?: boolean }) {
  return <Pressable style={styles.action} accessibilityRole="button" accessibilityLabel={label ?? text} onPress={run}>
    <Txt variant="bodyStrong" tone={danger ? 'danger' : 'accent'}>{text}</Txt>
  </Pressable>;
}

/** Counts on a line, like 6종목 · 21세트. Korean may break between any two letters, so each part stands alone and stays whole. */
export function Parts({ parts, variant = 'small', tone = 'muted', style }: {
  parts: string[]; variant?: 'small' | 'smallStrong'; tone?: 'muted' | 'accent'; style?: StyleProp<TextStyle>;
}) {
  return <View style={sheet.parts}>
    {parts.map((part, i) => <Txt key={i} variant={variant} tone={tone} tabular style={style}>{part + (i < parts.length - 1 ? ' ·' : '')}</Txt>)}
  </View>;
}

/** A named action in a row of equals. It outlines itself, so it reads as a button and not as loose words. */
export function Tile({ icon, text, label, run, selected, scale }: {
  icon?: IconName; text: string; label?: string; run: () => void; selected?: boolean; scale?: number;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const by = scale ?? fontScale;
  return <Pressable accessibilityRole="button" accessibilityLabel={label ?? text}
    accessibilityState={selected === undefined ? undefined : { expanded: selected }} onPress={run}
    style={({ pressed }) => [styles.row, sheet.tile, { gap: 6, borderColor: selected ? colors.accent : colors.border,
      backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
    {icon && <Icon name={icon} size={16} color={selected ? colors.accentText : colors.textMuted} />}
    <Txt variant="smallStrong" tone={selected ? 'accent' : 'default'}
      style={{ fontSize: Math.min(13, 20 / by), lineHeight: Math.min(18, 27 / by) }}>{text}</Txt>
  </Pressable>;
}

const sheet = StyleSheet.create({
  parts: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, columnGap: 4 },
  tile: { flexGrow: 1, minHeight: 48, paddingHorizontal: space.sm, paddingVertical: 6, justifyContent: 'center',
    borderRadius: radius.md, borderWidth: 1 },
});

export function Input({ label, value, change, auto }: {
  label: string; value: string; change: (v: string) => void; auto?: boolean;
}) {
  const { colors } = useTheme();
  return <TextInput accessibilityLabel={label} autoFocus={auto} value={value} selectTextOnFocus={auto}
    onChangeText={change} placeholder={label} placeholderTextColor={colors.textFaint}
    style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceMuted }]} />;
}

export function Note({ name, value, change, focus }: {
  name: string; value: string; change: (v: string) => void; focus: () => void;
}) {
  const { colors } = useTheme();
  return <View style={{ flexDirection: 'row', paddingHorizontal: 6, gap: 8, minHeight: 48 }}>
    {!!value && <Txt variant="body" tone="muted" style={{ paddingTop: 10 }}>루틴 메모</Txt>}
    <TextInput accessibilityLabel={name + ' 루틴 메모'} multiline value={value} onFocus={focus} onChangeText={change}
      placeholder="루틴 메모" placeholderTextColor={colors.textFaint} numberOfLines={Platform.OS === 'web' ? (value ? 4 : 1) : undefined}
      style={[styles.fill, type.body, { paddingVertical: 10, paddingHorizontal: 0, textAlignVertical: 'top', maxHeight: 150, color: colors.text }]} />
  </View>;
}

export function SortPanel<T>({ title, items, keyOf, describe, change, close }: {
  title: string; items: T[]; keyOf: (item: T) => string; describe: (item: T, index: number) => string;
  change: (next: T[]) => void; close: () => void;
}) {
  const { context, ref, onLayout, onScroll, onScrollBeginDrag, scrollEnabled, onContentSizeChange } = useSortScroll();
  const { colors } = useTheme();
  return <SortScrollContext.Provider value={context}>
    <View style={[styles.line, { paddingHorizontal: CARD_INSET }]}>
      <Txt variant="heading" style={styles.fill}>{title}</Txt>
      <Link text="완료" label="순서 바꾸기 완료" run={close} />
    </View>
    <ScrollView {...{ ref, onLayout, onScroll, onScrollBeginDrag, scrollEnabled, onContentSizeChange }} scrollEventThrottle={16}
      contentContainerStyle={styles.pad}>
      <Card style={{ paddingHorizontal: 8 }}>
        <SortableList items={items} keyOf={keyOf} onReorder={change} renderItem={(item, i) => {
          const label = describe(item, i);
          function move(delta: number) {
            const next = [...items];
            next.splice(i, 1);
            next.splice(i + delta, 0, item);
            change(next);
          }
          return <View style={[styles.line, { backgroundColor: colors.surface, paddingVertical: 6 }]}>
            <Icon name="menu" size={18} color={colors.textFaint} />
            <Txt variant="bodyStrong" style={styles.fill}>{label}</Txt>
            {i > 0 ? <Action icon="arrow-up" label={label + ' 위로'} run={() => move(-1)} /> : <View style={styles.action} />}
            {i + 1 < items.length ? <Action icon="arrow-down" label={label + ' 아래로'} run={() => move(1)} /> : <View style={styles.action} />}
          </View>;
        }} />
      </Card>
    </ScrollView>
  </SortScrollContext.Provider>;
}

export function revealInput(scroll: ScrollViewInstance | null) {
  if (Platform.OS === 'web') return;
  const input = TextInput.State.currentlyFocusedInput();
  if (input) scroll?.scrollResponderScrollNativeHandleToKeyboard(input, 48, true);
}

export function Panel({ title, close, children }: { title: ReactNode; close: () => void; children: ReactNode }) {
  const scroll = useRef<ScrollViewInstance>(null);
  const revealField = () => revealInput(scroll.current);
  return <ScrollView ref={scroll} onLayout={revealField} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.pad}>
    <Card style={styles.stack}>
      <View style={styles.line}>
        {typeof title === 'string' ? <Txt variant="heading" style={styles.fill}>{title}</Txt> : title}
        <Action label="닫기" icon="x" run={close} />
      </View>
      {children}
    </Card>
  </ScrollView>;
}

export function Option({ label, run, icon }: { label: string; run: () => void; icon?: IconName }) {
  return <Button label={label} kind="secondary" icon={icon} onPress={run} />;
}
