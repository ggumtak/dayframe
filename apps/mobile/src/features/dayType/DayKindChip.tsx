import { Pressable, StyleSheet } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { useTheme } from '@/theme';

import type { DayKind } from './model';
import { setDayKind, useDayKind } from './store';

/** 출근 / 쉬는 날 for one day as a small chip; a tap switches it. Only the habits of that kind of day are shown. */
export function DayKindChip({ kind, onToggle }: { kind: DayKind; onToggle: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch" accessibilityState={{ checked: kind === 'work' }}
      accessibilityLabel={kind === 'work' ? '오늘은 출근하는 날' : '오늘은 쉬는 날'}
      hitSlop={8} onPress={onToggle}
      style={({ pressed }) => [styles.chip, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={kind === 'work' ? 'briefcase' : 'coffee'} size={12} color={colors.textMuted} />
      <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>{kind === 'work' ? '출근' : '쉬는 날'}</Txt>
    </Pressable>
  );
}

/** The day's kind and a toggle that says what it switched to. */
export function useDayKindToggle(isoDate: string): [DayKind, () => void] {
  const kind = useDayKind(isoDate);
  const toggle = () => {
    haptic.tap();
    const next = kind === 'work' ? 'rest' : 'work';
    setDayKind(isoDate, next);
    showToast(next === 'work' ? '오늘은 출근하는 날로 바꿨어요.' : '오늘은 쉬는 날로 바꿨어요.');
  };
  return [kind, toggle];
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 22, borderRadius: 11 },
});
