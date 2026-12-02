import { StyleSheet, View } from 'react-native';

import { AiIconButton } from '@/components/AiIcon';
import { Header, IconButton } from '@/components/ui';
import { DayKindChip } from '@/features/dayType/DayKindChip';
import type { DayKind } from '@/features/dayType/model';
import { type Temporal, weekdayName } from '@/lib/dates';
import { CARD_INSET, useTheme } from '@/theme';

/**
 * 오늘's one-line app bar: ☰ · 오늘 · the date as a small sub-label · 출근 / 쉬는 날, then AI 비서 · 더 보기 · 설정 (settings
 * always last). Under it a 2 dp line shows the share of today's work already done.
 */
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
  const weekday = weekdayName(date);
  return (
    <View>
      <Header
        menu title="오늘" subtitle={`${date.month}월 ${date.day}일 ${weekday}`}
        titleLabel={`오늘, ${date.month}월 ${date.day}일 ${weekday}요일`}
        accessory={<DayKindChip kind={dayKind} onToggle={onToggleDayKind} />}
        right={(
          <View style={styles.actions}>
            <AiIconButton onPress={onAi} />
            <IconButton
              name="more-horizontal" label="더 보기" onPress={onMore}
              color={moreActive ? colors.accentText : colors.textMuted} />
            <IconButton name="settings" label="설정" onPress={onSettings} color={colors.textMuted} />
          </View>
        )} />
      <View
        accessibilityRole="progressbar" accessibilityLabel="오늘 진행"
        accessibilityValue={{ min: 0, max: 100, now: Math.round((progress ?? 0) * 100) }}
        style={[styles.line, { backgroundColor: progress === null ? 'transparent' : colors.border }]}>
        {progress === null ? null : <View style={[styles.lineFill, { width: `${progress * 100}%`, backgroundColor: colors.accent }]} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center' },
  // Always 2 dp tall, so the list below does not jump when the first task of the day appears or the last is done.
  line: { height: 2, borderRadius: 1, marginHorizontal: CARD_INSET + 4, marginBottom: 4, overflow: 'hidden' },
  lineFill: { height: 2 },
});
