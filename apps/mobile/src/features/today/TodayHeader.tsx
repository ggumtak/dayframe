import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AiIconButton } from '@/components/AiIcon';
import { Header, IconButton, Txt } from '@/components/ui';
import { DayKindChip } from '@/features/dayType/DayKindChip';
import type { DayKind } from '@/features/dayType/model';
import { type Temporal, weekdayName } from '@/lib/dates';
import { CARD_INSET, useTheme } from '@/theme';

/**
 * 할 일's one-line app bar: ☰ · 할 일 · the day shown as a small sub-label (a tap opens the date picker) · 오늘 when another
 * day is shown · 출근 / 쉬는 날 of that day, then AI 비서 · 더 보기 · 설정 (settings always last). Under it a 2 dp line shows
 * the share of that day's work already done.
 */
export function TodayHeader({
  date, isToday, dayLabel, progress, onMore, onAi, onSettings, moreActive, dayKind, onToggleDayKind, onDayKindLongPress,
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
  /** done / total for that day; null hides the line (nothing on it). */
  progress: number | null;
  onMore: () => void;
  onAi: () => void;
  onSettings: () => void;
  onPickDate: () => void;
  onToday: () => void;
  /** Tints the button while the menu holds a non-default state (selection, non-default sort/group/view). */
  moreActive?: boolean;
}) {
  const { colors } = useTheme();
  const weekday = weekdayName(date);
  const spoken = `${date.month}월 ${date.day}일 ${weekday}요일`;
  // Narrow phones (< 395dp) use the short M/D date and icon-only day chip so the bar never truncates.
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / Math.max(1, fontScale) < 395;
  const shortDate = !isToday || narrow;
  const tight = !isToday && width / Math.max(1, fontScale) < 350;
  return (
    <View>
      <Header
        menu title="할 일" subtitle={`${shortDate ? `${date.month}/${date.day} ${weekday}` : `${date.month}월 ${date.day}일 ${weekday}`} ▾`}
        titleLabel={`할 일, ${isToday ? '오늘, ' : ''}${spoken}`}
        onSubtitlePress={onPickDate} subtitleLabel={`${spoken}, 날짜 고르기`}
        accessory={(
          <View style={styles.accessory}>
            {isToday ? null : (
              <Pressable
                accessibilityRole="button" accessibilityLabel="오늘로 돌아가기" hitSlop={TODAY_CHIP_HIT} onPress={onToday}
                style={({ pressed }) => [styles.todayChip, { borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="accent" style={styles.todayText}>오늘</Txt>
              </Pressable>
            )}
            {!tight ? <DayKindChip kind={dayKind} dayLabel={dayLabel} compact={narrow} onToggle={onToggleDayKind} onLongPress={onDayKindLongPress} /> : null}
          </View>
        )}
        right={(
          <View style={styles.actions}>
            <AiIconButton onPress={onAi} />
            <IconButton
              name="more-horizontal" label="더 보기" onPress={onMore}
              color={moreActive ? colors.accentText : colors.textMuted} />
            {!narrow ? <IconButton name="settings" label="설정" onPress={onSettings} color={colors.textMuted} /> : null}
          </View>
        )} />
      <View
        accessibilityRole="progressbar" accessibilityLabel={`${dayLabel} 진행`}
        accessibilityValue={{ min: 0, max: 100, now: Math.round((progress ?? 0) * 100) }}
        style={[styles.line, { backgroundColor: progress === null ? 'transparent' : colors.border }]}>
        {progress === null ? null : <View style={[styles.lineFill, { width: `${progress * 100}%`, backgroundColor: colors.accent }]} />}
      </View>
    </View>
  );
}

/** Generous vertical touch target (22 + 22 = 44dp) with narrow horizontal slop so it never overlaps DayKindChip. */
const TODAY_CHIP_HIT = { top: 11, bottom: 11, left: 4, right: 4 };

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center' },
  accessory: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  todayChip: { height: 22, paddingHorizontal: 8, borderRadius: 11, borderWidth: 1, justifyContent: 'center' },
  todayText: { fontWeight: '700' },
  // Always 2 dp tall, so the list below does not jump when the first task of the day appears or the last is done.
  line: { height: 2, borderRadius: 1, marginHorizontal: CARD_INSET + 4, marginBottom: 4, overflow: 'hidden' },
  lineFill: { height: 2 },
});
