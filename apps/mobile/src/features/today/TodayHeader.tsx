import { StyleSheet, View } from 'react-native';

import { IconButton, Txt } from '@/components/ui';
import { type Temporal, weekdayName } from '@/lib/dates';
import { space, useTheme } from '@/theme';

/**
 * The top of 오늘 (타임페이지): the weekday as a gold eyebrow over the date in the light display face, one `more-horizontal` button on
 * the right, and under it a hairline whose accent part is the share of today already done (no number: rule 17).
 */
export function TodayHeader({ date, progress, onMore, moreActive }: {
  date: Temporal.PlainDate;
  /** done / total for today; null hides the line (nothing today). */
  progress: number | null;
  onMore: () => void;
  /** Tints the button while the menu holds a non-default state (selection mode). */
  moreActive?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Txt variant="eyebrow" tone="accent">{weekdayName(date)}요일</Txt>
          <Txt variant="display" accessibilityRole="header" numberOfLines={1} style={styles.date}>
            {date.month}월 {date.day}일
          </Txt>
        </View>
        <IconButton
          name="more-horizontal" label="더 보기" onPress={onMore}
          color={moreActive ? colors.accentText : colors.textMuted} />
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
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.sm },
  date: { marginTop: space.xs },
  line: { height: 1, marginHorizontal: space.lg, marginTop: space.md },
  lineFill: { height: 1 },
});
