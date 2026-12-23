import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Button, Icon, IconButton, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { fontFamily, radius, space, useTheme } from '@/theme';

import type { DayTypeEdit, DayTypeProblem } from '../../../../../packages/shared/dayTypeEdits';
import { dayTypeCopy as copy } from './copy';
import { CUSTOM_DAY_KIND_ICONS, type DayKindIcon, MAX_DAY_KIND_LABEL_CHARS } from './model';
import { applyDayTypeEdit, dayTypes } from './store';

export function DayKindIconPicker({ value, onChange }: { value: DayKindIcon | undefined; onChange: (icon: DayKindIcon) => void }) {
  const { colors } = useTheme();
  return (
    <View style={styles.icons}>
      {CUSTOM_DAY_KIND_ICONS.map((candidate) => {
        const selected = candidate === value;
        return (
          <Pressable
            key={candidate}
            accessibilityRole="button"
            accessibilityLabel={`아이콘 ${candidate}`}
            accessibilityState={{ selected }}
            onPress={() => {
              haptic.tap();
              onChange(candidate);
            }}
            style={[styles.icon, {
              backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted,
              borderColor: selected ? colors.accent : colors.surfaceMuted,
            }]}>
            <Icon name={candidate} size={15} color={selected ? colors.accentText : colors.textMuted} />
          </Pressable>
        );
      })}
    </View>
  );
}

const problemText = (problem: DayTypeProblem) =>
  (problem === 'name' || problem === 'duplicate' ? copy.problems[problem] : copy.problems.other);

/** Name, icon and place of one of the owner's own types. The ID stays, so habits, dates and weekdays keep their link. */
export function DayKindEditor({ id }: { id: string }) {
  const { colors } = useTheme();
  const { custom } = dayTypes.useValue();
  const index = custom.findIndex((item) => item.id === id);
  const item = custom[index];
  // Null while untouched, so a rename arriving from another device shows instead of being written back.
  const [name, setName] = useState<string | null>(null);
  const [icon, setIcon] = useState<DayKindIcon | null>(null);
  const [problem, setProblem] = useState<DayTypeProblem | null>(null);
  if (!item) return null;
  const label = name ?? item.label;
  const chosen = icon ?? item.icon ?? 'tag';
  const changed = label.replace(/\s+/g, ' ').trim() !== item.label || (icon !== null && icon !== item.icon);

  const run = (edit: DayTypeEdit) => {
    const result = applyDayTypeEdit(edit);
    const failed = result && 'problem' in result ? result.problem : null;
    setProblem(failed);
    if (failed) haptic.light();
    return !failed;
  };
  const save = () => {
    if (!changed || !run({ action: 'update', id, ...(name !== null && { name }), ...(icon !== null && { icon }) })) return;
    haptic.success();
    setName(null);
    setIcon(null);
  };
  const move = (by: -1 | 1) => {
    const ids = custom.map((other) => other.id);
    [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
    if (run({ action: 'reorder', orderedIds: ids })) haptic.tap();
  };

  return (
    <View style={styles.editor}>
      <Txt variant="eyebrow" tone="muted">{copy.name}</Txt>
      <View style={styles.row}>
        <TextInput
          value={label}
          onChangeText={(text) => {
            setName(text);
            setProblem(null);
          }}
          maxLength={MAX_DAY_KIND_LABEL_CHARS}
          accessibilityLabel={copy.name}
          returnKeyType="done"
          onSubmitEditing={save}
          style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
        <Button label={copy.save} kind="secondary" disabled={!changed} onPress={save} style={styles.save} />
      </View>
      {problem ? <Txt variant="small" tone="danger" accessibilityLiveRegion="polite">{problemText(problem)}</Txt> : null}
      <Txt variant="eyebrow" tone="muted">{copy.icon}</Txt>
      <DayKindIconPicker value={chosen} onChange={setIcon} />
      {custom.length > 1 ? (
        <View style={styles.row}>
          <Txt variant="small" tone="muted" style={styles.grow}>{`${copy.order} ${index + 1}/${custom.length}`}</Txt>
          {index > 0 ? <IconButton name="arrow-up" size={18} label={copy.up} onPress={() => move(-1)} /> : null}
          {index < custom.length - 1
            ? <IconButton name="arrow-down" size={18} label={copy.down} onPress={() => move(1)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  editor: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flex: 1 },
  input: {
    flex: 1, fontFamily, fontSize: 15, minHeight: 42, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  save: { minHeight: 42, paddingHorizontal: space.md },
  icons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  icon: { width: 34, height: 34, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
