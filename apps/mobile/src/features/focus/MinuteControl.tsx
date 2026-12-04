import { useEffect, useRef, useState } from 'react';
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
  const draftRef = useRef(String(value));
  const focusedRef = useRef(false);
  const latestRef = useRef({ min, max, value, onChange });

  useEffect(() => {
    latestRef.current = { min, max, value, onChange };
  });

  // Clamp & commit any pending out-of-range typed value if the sheet closes while focused.
  useEffect(() => () => {
    if (!focusedRef.current) return;
    focusedRef.current = false;
    const { min: lo, max: hi, value: cur, onChange: emit } = latestRef.current;
    const digits = draftRef.current.replace(/[^0-9]/g, '');
    if (!digits) return;
    const next = clampInt(Number(digits), lo, hi, cur);
    if (next !== cur) emit(next);
  }, []);

  const atMin = value <= min;
  const atMax = value >= max;

  const commit = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '');
    const next = digits ? clampInt(Number(digits), min, max, value) : value;
    draftRef.current = String(next);
    setDraft(String(next));
    if (next !== value) onChange(next);
  };

  const finishEdit = () => {
    if (!focusedRef.current) return;
    focusedRef.current = false;
    setFocused(false);
    commit(draftRef.current);
  };

  const bump = (delta: number) => {
    haptic.tap();
    const base = focusedRef.current && draftRef.current
      ? clampInt(Number(draftRef.current.replace(/[^0-9]/g, '')), min, max, value)
      : value;
    const next = clampInt(base + delta, min, max, value);
    draftRef.current = String(next);
    setDraft(String(next));
    onChange(next);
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
              focusedRef.current = true;
              draftRef.current = String(value);
              setFocused(true);
              setDraft(String(value));
            }}
            onChangeText={(next) => {
              const digits = next.replace(/[^0-9]/g, '');
              draftRef.current = digits;
              setDraft(digits);
              if (digits) {
                const parsed = Number(digits);
                if (parsed >= min && parsed <= max) onChange(parsed);
              }
            }}
            onSubmitEditing={() => commit(draftRef.current)}
            onEndEditing={finishEdit}
            onBlur={finishEdit}
            keyboardType="number-pad" returnKeyType="done" maxLength={Math.max(3, String(max).length + 1)} accessibilityLabel={label}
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
