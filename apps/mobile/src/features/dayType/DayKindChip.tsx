import { Pressable, StyleSheet } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { showToast } from '@/lib/toast';
import { useTheme } from '@/theme';

import { DAY_KIND_LABEL, type DayKind, isoWeekday, otherDayKind, weekdayKind } from './model';
import { dayTypes, setDayKind, useDayKind } from './store';

/**
 * 출근 / 쉬는 날 of the day 할 일 shows, as a small chip beside its date: a tap sets that date to the other kind, a long
 * press opens the calendar of days. Only the habits of that kind of day are shown.
 */
export function DayKindChip({ kind, dayLabel, compact = false, onToggle, onLongPress }: {
  kind: DayKind;
  /** Only the icon, where the app bar is short of room. */
  compact?: boolean;
  /** The date it is for, as said aloud: 오늘, 내일, 12월 5일. */
  dayLabel: string;
  onToggle: () => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch" accessibilityState={{ checked: kind === 'work' }}
      accessibilityLabel={`${dayLabel}${josa(dayLabel, '은/는')} ${DAY_KIND_LABEL[kind]}`}
      hitSlop={8} onPress={onToggle} onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.chip, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={kind === 'work' ? 'briefcase' : 'coffee'} size={12} color={colors.textMuted} />
      {compact ? null : <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>{kind === 'work' ? '출근' : '쉬는 날'}</Txt>}
    </Pressable>
  );
}

/**
 * The kind of `isoDate` and a toggle that sets that date (today, past or ahead) to the other kind, saying which date
 * it changed, with 실행 취소. `dayLabel` names the date in the toast (오늘, 내일, 12월 5일).
 */
export function useDayKindToggle(isoDate: string, dayLabel = '오늘'): [DayKind, () => void] {
  const kind = useDayKind(isoDate);
  const toggle = () => {
    haptic.tap();
    const next = otherDayKind(kind);
    const before = dayTypes.get().kinds[isoDate] ?? null;
    const usual = weekdayKind(isoWeekday(isoDate), dayTypes.get().week);
    setDayKind(isoDate, next === usual ? null : next);
    showToast(`${dayLabel}${josa(dayLabel, '을/를')} ${DAY_KIND_LABEL[next]}로 했어요.`, {
      actionLabel: '실행 취소',
      onAction: () => setDayKind(isoDate, before),
    });
  };
  return [kind, toggle];
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 22, borderRadius: 11 },
});
