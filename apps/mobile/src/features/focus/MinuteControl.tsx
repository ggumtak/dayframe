import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { IconButton, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, type, useTheme } from '@/theme';

import { clampInt } from './model';

/** Stepper + direct number input for choosing minutes freely inside `min..max`. */
export function MinuteControl({
  label, value, min, max, step, unit = '분', onChange, plainLabel,
}: {
  label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (next: number) => void;
  /** The label in regular weight, as settings rows are (the focus sheet's are bold). */
  plainLabel?: boolean;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  const commit = (raw: string) => {
    const parsed = Number(raw.replace(/[^0-9]/g, ''));
    const next = raw.trim() ? clampInt(parsed, min, max, value) : value;
    onChange(next);
    setDraft(String(next));
  };

  const bump = (delta: number) => {
    haptic.tap();
    const next = clampInt(value + delta, min, max, value);
    onChange(next);
    setDraft(String(next));
  };

  return (
    <View style={styles.controlRow}>
      <Txt variant={plainLabel ? 'body' : 'bodyStrong'} style={{ flex: 1 }} numberOfLines={2}>{label}</Txt>
      <View style={styles.stepper}>
        <IconButton
          name="minus" label={`${label} ${step}${unit} 줄이기`} size={18}
          onPress={() => bump(-step)} style={{ backgroundColor: colors.surfaceMuted, width: 36, height: 36 }} />
        <View style={[styles.numBox, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <TextInput
            value={focused ? draft : String(value)}
            onFocus={() => {
              setFocused(true);
              setDraft(String(value));
            }}
            onChangeText={(next) => {
              const digits = next.replace(/[^0-9]/g, '');
              setDraft(digits);
              if (digits) {
                const parsed = Number(digits);
                if (parsed >= min && parsed <= max) onChange(parsed);
              }
            }}
            onBlur={() => {
              setFocused(false);
              commit(draft);
            }}
            keyboardType="number-pad" returnKeyType="done" maxLength={3} accessibilityLabel={label}
            style={[type.bodyStrong, { color: colors.text, textAlign: 'center', width: 40, padding: 0 }]} />
          <Txt variant="small" tone="muted">{unit}</Txt>
        </View>
        <IconButton
          name="plus" label={`${label} ${step}${unit} 늘리기`} size={18}
          onPress={() => bump(step)} style={{ backgroundColor: colors.surfaceMuted, width: 36, height: 36 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  numBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2,
    borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.sm, height: 38, minWidth: 72,
  },
});
