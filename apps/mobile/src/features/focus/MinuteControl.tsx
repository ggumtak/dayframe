import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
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

  const atMin = value <= min;
  const atMax = value >= max;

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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} ${step}${unit} 줄이기`}
          accessibilityState={{ disabled: atMin }}
          disabled={atMin}
          hitSlop={4}
          onPress={() => bump(-step)}
          style={({ pressed }) => [
            styles.stepBtn,
            { backgroundColor: colors.surfaceMuted, opacity: atMin ? 0.35 : pressed ? 0.7 : 1 },
          ]}>
          <Icon name="minus" size={18} color={atMin ? colors.textFaint : colors.text} />
        </Pressable>
        <View style={[styles.numBox, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <TextInput
            value={focused ? draft : String(value)}
            selectTextOnFocus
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
            onSubmitEditing={() => commit(draft)}
            onBlur={() => {
              setFocused(false);
              commit(draft);
            }}
            keyboardType="number-pad" returnKeyType="done" maxLength={3} accessibilityLabel={label}
            style={[type.bodyStrong, styles.numInput, { color: colors.text }]} />
          <Txt variant="small" tone="muted">{unit}</Txt>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} ${step}${unit} 늘리기`}
          accessibilityState={{ disabled: atMax }}
          disabled={atMax}
          hitSlop={4}
          onPress={() => bump(step)}
          style={({ pressed }) => [
            styles.stepBtn,
            { backgroundColor: colors.surfaceMuted, opacity: atMax ? 0.35 : pressed ? 0.7 : 1 },
          ]}>
          <Icon name="plus" size={18} color={atMax ? colors.textFaint : colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  numBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2,
    borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.sm, height: 38, minWidth: 72,
  },
  numInput: { textAlign: 'center', width: 40, padding: 0, fontVariant: ['tabular-nums'] },
});
