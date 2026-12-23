import { type ReactNode, useEffect } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AiIconButton } from '@/components/AiIcon';
import { Header, IconButton, Txt } from '@/components/ui';
import { DayKindChip } from '@/features/dayType/DayKindChip';
import type { DayKind } from '@/features/dayType/model';
import { type Temporal, weekdayName } from '@/lib/dates';
import { useTheme } from '@/theme';

/** Date navigation, day type and screen actions share the app bar. */
export function TodayHeader({
  date, isToday, dayLabel, onMore, onAi, onSearch, onSettings, onSettingsHidden, moreActive, dayKind, onToggleDayKind, onDayKindLongPress,
  onPickDate, onToday, routineLauncher,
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
  onSearch: () => void;
  routineLauncher?: ReactNode;
  onSettings: () => void;
  /** Told whether the 설정 gear is hidden for width, so the ⋯ menu can offer 설정 instead. */
  onSettingsHidden?: (hidden: boolean) => void;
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
  const effectiveWidth = (width - (routineLauncher ? 44 : 0)) / Math.max(1, fontScale);
  const narrow = effectiveWidth < 395;
  const shortDate = !isToday || effectiveWidth < 445;
  const tight = !isToday && effectiveWidth < 350;
  // Another day carries the 오늘 chip as well. Where the magnifier does not fit, the ⋯ menu still has 검색.
  const showSearch = effectiveWidth >= (isToday ? 332 : narrow ? 378 : 420);
  const numericDate = routineLauncher && effectiveWidth < 310;
  useEffect(() => { onSettingsHidden?.(narrow); }, [narrow, onSettingsHidden]);
  const subtitle = shortDate ? `${date.month}/${date.day}${numericDate ? '' : ` ${weekday}`}` : `${date.month}월 ${date.day}일 ${weekday}`;
  return (
    <Header
      menu title="할 일" subtitle={subtitle}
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
          {!tight ? <DayKindChip kind={dayKind} dayLabel={dayLabel} compact={effectiveWidth < (isToday ? 358 : 445)} iconOnly={!!numericDate} onToggle={onToggleDayKind} onLongPress={onDayKindLongPress} /> : null}
        </View>
      )}
      right={(
        <View style={styles.actions}>
          <AiIconButton onPress={onAi} />
          {showSearch ? <IconButton name="search" label="검색" onPress={onSearch} color={colors.textMuted} /> : null}
          {routineLauncher}
          <IconButton
            name="more-horizontal" label="더 보기" onPress={onMore}
            color={moreActive ? colors.accentText : colors.textMuted} />
          {!narrow ? <IconButton name="settings" label="설정" onPress={onSettings} color={colors.textMuted} /> : null}
        </View>
      )} />
  );
}

/** Generous vertical touch target (22 + 22 = 44dp) with narrow horizontal slop so it never overlaps DayKindChip. */
const TODAY_CHIP_HIT = { top: 11, bottom: 11, left: 4, right: 4 };

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center' },
  accessory: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  todayChip: { height: 22, paddingHorizontal: 8, borderRadius: 11, borderWidth: 1, justifyContent: 'center' },
  todayText: { fontWeight: '700' },
});
