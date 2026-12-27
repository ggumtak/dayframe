import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AiIconButton } from '@/components/AiIcon';
import { Header, IconButton, Txt } from '@/components/ui';
import { DayKindChip } from '@/features/dayType/DayKindChip';
import type { DayKind } from '@/features/dayType/model';
import { type Temporal, weekdayName } from '@/lib/dates';
import { useTheme } from '@/theme';

/** The date (also the calendar), the day type, the assistant and ⋯. Everything else is a named row in ⋯ or in ☰. */
export function TodayHeader({
  date, isToday, dayLabel, onMore, onAi, moreActive, dayKind, onToggleDayKind, onDayKindLongPress,
  onPickDate, onToday,
}: {
  /** The day shown. */
  date: Temporal.PlainDate;
  isToday: boolean;
  /** The day as a word for the chip and toasts: 오늘, 내일, 어제, 12월 5일. */
  dayLabel: string;
  /** Whether that day is a work day or a day off; a tap on its chip switches it. */
  dayKind: DayKind;
  onToggleDayKind: () => void;
  onDayKindLongPress?: () => void;
  onMore: () => void;
  onAi: () => void;
  onPickDate: () => void;
  onToday: () => void;
  /** Tints the button while the menu holds a non-default state (selection, non-default sort/group/view). */
  moreActive?: boolean;
}) {
  const { colors } = useTheme();
  const weekday = weekdayName(date);
  const spoken = `${date.month}월 ${date.day}일 ${weekday}요일`;
  // The short date leaves room for the day type in words: an icon alone does not say 출근 or 쉬는 날.
  const { width, fontScale } = useWindowDimensions();
  const effectiveWidth = width / Math.max(1, fontScale);
  const shortDate = !isToday || effectiveWidth < 445;
  // Another day carries the 오늘 chip as well.
  const tight = !isToday && effectiveWidth < 330;
  const subtitle = shortDate ? `${date.month}/${date.day} ${weekday}` : `${date.month}월 ${date.day}일 (${weekday})`;
  return (
    <Header
      // Large text on a narrow phone: the date goes below the title, where it was cut to "1…".
      menu title="할 일" subtitle={subtitle} wrapDate={effectiveWidth < 250}
      titleLabel={`할 일, ${isToday ? '오늘, ' : ''}${spoken}`}
      onSubtitlePress={onPickDate} subtitleLabel={`${spoken}, 날짜 고르기`}
      accessory={(
        <View style={styles.accessory}>
          {isToday ? null : (
            <Pressable
              accessibilityRole="button" accessibilityLabel="오늘로 돌아가기" hitSlop={TODAY_CHIP_HIT} onPress={onToday}
              style={({ pressed }) => [styles.todayChip, { borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="accent">오늘</Txt>
            </Pressable>
          )}
          {!tight ? <DayKindChip kind={dayKind} dayLabel={dayLabel} compact={effectiveWidth < (isToday ? 340 : 405)} onToggle={onToggleDayKind} onLongPress={onDayKindLongPress} /> : null}
        </View>
      )}
      right={(
        <View style={styles.actions}>
          <AiIconButton onPress={onAi} />
          <IconButton
            name="more-horizontal" label="더 보기" onPress={onMore}
            color={moreActive ? colors.accentText : colors.textMuted} />
        </View>
      )} />
  );
}

/** 48 dp tall to the finger, with narrow horizontal slop so it never overlaps DayKindChip. */
const TODAY_CHIP_HIT = { top: 10, bottom: 10, left: 4, right: 4 };

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center' },
  accessory: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  todayChip: { minHeight: 28, paddingHorizontal: 8, borderRadius: 14, borderWidth: 1, justifyContent: 'center' },
});
