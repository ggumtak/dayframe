import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card, Chip, Divider, Icon, Txt } from '@/components/ui';
import { requireHabitDay, useHabitActions } from '@/data/habits';
import { type PlainDate, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Habit } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { dayMet } from './goal';
import { showHabitUndoToast } from './undo';
import type { WeekBar } from './weekSummary';

/** A week as seven bars, one per day, with the week's %. A bar opens that day's habits to record or clear them. */
export function WeekBars({ bars, pct, today }: { bars: WeekBar<Habit>[]; pct: number | null; today: PlainDate }) {
  const { colors } = useTheme();
  const { setLog, undoLog } = useHabitActions();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = useMemo(() => bars.find((bar) => bar.key === selectedKey && !bar.future) ?? null, [bars, selectedKey]);
  return (
    <Card style={styles.card}>
      {pct === null ? null : (
        <View style={styles.head}>
          <Txt variant="body" style={{ flex: 1 }}>이번 주 달성률</Txt>
          <Txt variant="bodyStrong" tabular>{pct}%</Txt>
        </View>
      )}
      <View style={styles.bars}>
        {bars.map((bar) => {
          const isToday = bar.date.equals(today);
          const isSelected = selected?.key === bar.key;
          const full = bar.eligible > 0 && bar.met === bar.eligible;
          const height = bar.future ? 4 : bar.met > 0 ? Math.max(10, Math.round(bar.ratio * 38)) : 4;
          return (
            <Pressable
              key={bar.key}
              disabled={bar.future}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected, disabled: bar.future }}
              accessibilityLabel={`${bar.date.month}월 ${bar.date.day}일 (${weekdayName(bar.date)}) ${bar.met}/${bar.eligible}개 달성`}
              hitSlop={4}
              onPress={() => {
                haptic.tap();
                setSelectedKey((current) => (current === bar.key ? null : bar.key));
              }}
              style={({ pressed }) => [
                styles.column,
                isSelected && { backgroundColor: colors.accentSoft, borderRadius: radius.sm },
                pressed && !bar.future && { opacity: 0.7 },
              ]}>
              <Txt variant="small" tabular numberOfLines={1} adjustsFontSizeToFit
                tone={isSelected || isToday ? 'accent' : 'muted'}>{bar.future || !bar.eligible ? '–' : `${bar.met}/${bar.eligible}`}</Txt>
              <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      height,
                      backgroundColor: bar.future
                        ? colors.surfaceMuted
                        : full ? colors.accent : bar.met > 0 ? colors.accentRamp[1] : colors.surfaceMuted,
                    },
                  ]} />
              </View>
              <Txt variant={isToday || isSelected ? 'smallStrong' : 'small'} tone={isSelected || isToday ? 'accent' : 'muted'} numberOfLines={1}>
                {isToday ? '오늘' : weekdayName(bar.date)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      {selected ? (
        <View style={{ gap: space.sm, paddingTop: space.xs }}>
          <Divider />
          <View style={styles.dayHead}>
            <Txt variant="smallStrong" tabular style={{ flex: 1 }}>
              {selected.date.month}월 {selected.date.day}일 {weekdayName(selected.date)}요일
            </Txt>
            <Pressable accessibilityRole="button" accessibilityLabel="선택한 요일 닫기" hitSlop={16} onPress={() => setSelectedKey(null)}>
              <Icon name="x" size={16} color={colors.textMuted} />
            </Pressable>
          </View>
          {selected.eligibleHabits.length ? (
            <View style={styles.chips}>
              {selected.eligibleHabits.map(({ habit, met: shownMet }) => (
                <Chip
                  key={habit.id}
                  icon={shownMet ? 'check' : undefined}
                  label={habit.name}
                  selected={shownMet}
                  onPress={() => {
                    const latest = requireHabitDay(habit, selected.key);
                    if (!latest) return;
                    const log = latest.todayLog;
                    const met = dayMet(habit, log);
                    const prevStatus = log?.status ?? null;
                    const prevCount = log?.count ?? 0;
                    const weekly = habit.cadence === 'weekly';
                    const written = {
                      habitId: habit.id,
                      date: selected.key,
                      status: met ? null : 'completed' as const,
                      count: met ? 0 : weekly ? 1 : habit.target_count,
                    };
                    setLog(written);
                    showHabitUndoToast(
                      `${selected.date.month}월 ${selected.date.day}일 ‘${habit.name}’ 기록을 ${met ? '지웠습니다.' : '남겼습니다.'}`,
                      () => {
                        undoLog(written, { habitId: habit.id, date: selected.key, status: prevStatus, count: prevCount });
                      },
                    );
                  }}
                />
              ))}
            </View>
          ) : (
            <Txt variant="small" tone="muted">기록 없음</Txt>
          )}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, padding: space.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  column: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4 },
  track: { height: 38, justifyContent: 'flex-end', width: 18, borderRadius: 6, alignItems: 'center' },
  fill: { width: 18, borderRadius: 6 },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
