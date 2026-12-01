import { Pressable, StyleSheet, View } from 'react-native';

import { AiIconButton } from '@/components/AiIcon';
import { Icon, IconButton, Txt } from '@/components/ui';
import type { DayKind } from '@/features/dayType/model';
import { type Temporal, weekdayName } from '@/lib/dates';
import { space, useTheme } from '@/theme';

/** The date, Today actions (AI 비서 · 더 보기 · 설정, settings always last) and the share of today's work already done. */
export function TodayHeader({ date, progress, onMore, onAi, onSettings, moreActive, dayKind, onToggleDayKind }: {
  date: Temporal.PlainDate;
  /** Whether today is a work day or a day off; a tap on its chip switches it. */
  dayKind: DayKind;
  onToggleDayKind: () => void;
  /** done / total for today; null hides the line (nothing today). */
  progress: number | null;
  onMore: () => void;
  onAi: () => void;
  onSettings: () => void;
  /** Tints the button while the menu holds a non-default state (selection mode). */
  moreActive?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <View style={styles.dayLine}>
            <Txt variant="eyebrow" tone="accent">{weekdayName(date)}요일</Txt>
            <Pressable
              accessibilityRole="switch" accessibilityState={{ checked: dayKind === 'work' }}
              accessibilityLabel={dayKind === 'work' ? '오늘은 출근하는 날' : '오늘은 쉬는 날'}
              hitSlop={8} onPress={onToggleDayKind}
              style={({ pressed }) => [styles.dayKind, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
              <Icon name={dayKind === 'work' ? 'briefcase' : 'coffee'} size={12} color={colors.textMuted} />
              <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>{dayKind === 'work' ? '출근' : '쉬는 날'}</Txt>
            </Pressable>
          </View>
          <Txt variant="display" accessibilityRole="header" numberOfLines={1} style={styles.date}>
            {date.month}월 {date.day}일
          </Txt>
        </View>
        <AiIconButton onPress={onAi} />
        <IconButton
          name="more-horizontal" label="더 보기" onPress={onMore}
          color={moreActive ? colors.accentText : colors.textMuted} />
        <IconButton name="settings" label="설정" onPress={onSettings} color={colors.textMuted} />
      </View>
      {progress === null ? null : (
        <View
          accessibilityRole="progressbar" accessibilityLabel="오늘 진행"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
          style={[styles.line, { backgroundColor: colors.border }]}>
          <View style={[styles.lineFill, { width: `${progress * 100}%`, backgroundColor: colors.accent }]} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  dayLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dayKind: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 22, borderRadius: 11 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.xs },
  date: { marginTop: space.xs },
  line: { height: 1, marginHorizontal: space.lg, marginTop: space.md },
  lineFill: { height: 1 },
});
