import { type ComponentRef, memo, useCallback, useMemo, useRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { Txt } from '@/components/ui';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { type PlainDate, weekdayLabels, weekStart } from '@/lib/dates';
import type { Habit, HabitLog } from '@/lib/shared';
import { space, type, useTheme } from '@/theme';

const WEEKS = 17;
const CELL = 15;
const GAP = 3;
const MONTH_ROW_HEIGHT = 16;
const TRAILING_PAD = 20;
const AXIS_LABELS = new Set(['월', '수', '금']);

export const heatmapWidth = WEEKS * (CELL + GAP) - GAP + TRAILING_PAD;
const INITIAL_CONTENT_OFFSET = { x: heatmapWidth, y: 0 } as const;

type CellKind = 'outside' | 'met' | 'partial' | 'frozen' | 'skipped' | 'missed';

const HeatmapCell = memo(function HeatmapCell({ kind, isToday = false, size = CELL }: { kind: CellKind; isToday?: boolean; size?: number }) {
  const { colors } = useTheme();
  const radius = size >= 14 ? 4 : 3;
  const todayRing = isToday ? { borderWidth: 1.5, borderStyle: 'solid' as const, borderColor: colors.text } : null;

  if (kind === 'outside') {
    return (
      <View
        style={[
          {
            width: size, height: size, borderRadius: radius,
            backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.surfaceMuted, opacity: 0.5,
          },
          todayRing,
        ]}
      />
    );
  }
  if (kind === 'met') {
    return <View style={[{ width: size, height: size, borderRadius: radius, backgroundColor: colors.accent }, todayRing]} />;
  }
  if (kind === 'partial') {
    return <View style={[{ width: size, height: size, borderRadius: radius, backgroundColor: colors.accentRamp[1] }, todayRing]} />;
  }
  if (kind === 'frozen') {
    return (
      <View
        style={[
          styles.frozenCell,
          {
            width: size, height: size, borderRadius: radius,
            backgroundColor: colors.accentSoft, borderColor: colors.accentRamp[1],
          },
          todayRing,
        ]}>
        <View style={[styles.frozenSlash, { width: Math.round(size * 1.5), backgroundColor: colors.accentRamp[1] }]} />
      </View>
    );
  }
  if (kind === 'skipped') {
    return (
      <View
        style={[
          {
            width: size, height: size, borderRadius: radius,
            backgroundColor: 'transparent', borderWidth: 1, borderStyle: 'dashed', borderColor: colors.control,
          },
          todayRing,
        ]}
      />
    );
  }
  return <View style={[{ width: size, height: size, borderRadius: radius, backgroundColor: colors.surfaceMuted }, todayRing]} />;
});

/** Seventeen weeks of check-ins, one column per week, most recent on the right, with weekday axis and density legend. */
export const Heatmap = memo(function Heatmap({ habit, logs, today }: { habit: Habit; logs: HabitLog[]; today: PlainDate }) {
  const { colors } = useTheme();
  const { startOfWeek } = usePersonalPrefs();
  const { fontScale } = useWindowDimensions();
  const monthRow = { height: Math.max(MONTH_ROW_HEIGHT, Math.ceil(type.caption.lineHeight * fontScale)) };
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrolledRef = useRef(false);

  const { weekdays, months, columns } = useMemo(() => {
    const byDate = new Map(logs.map((log) => [log.log_date, log]));
    const start = weekStart(today, startOfWeek).subtract({ weeks: WEEKS - 1 });
    const perDay = habit.cadence === 'daily' ? habit.target_count : 1;
    const todayIso = today.toString();
    const startDate = habit.start_date;
    const monthLabels: { column: number; label: string }[] = [];
    const weekdayList = weekdayLabels(startOfWeek);

    const grid = Array.from({ length: WEEKS }, (_, week) => Array.from({ length: 7 }, (_, weekday) => {
      const date = start.add({ days: week * 7 + weekday });
      if (weekday === 0 && date.day <= 7) monthLabels.push({ column: week, label: date.month + '월' });
      const key = date.toString();
      const log = byDate.get(key);
      const outside = key > todayIso || key < startDate;
      const kind: CellKind = outside
        ? 'outside'
        : !log
          ? 'missed'
          : log.status === 'frozen'
            ? 'frozen'
            : log.status === 'skipped'
              ? 'skipped'
              : log.count === 0
                ? 'missed'
                : log.count >= perDay
                  ? 'met'
                  : 'partial';
      return { key, kind, isToday: key === todayIso };
    }));
    return { weekdays: weekdayList, months: monthLabels, columns: grid };
  }, [habit.cadence, habit.start_date, habit.target_count, logs, startOfWeek, today]);

  const handleContentSizeChange = useCallback(() => {
    if (scrolledRef.current) return;
    scrolledRef.current = true;
    scrollRef.current?.scrollToEnd({ animated: false });
  }, []);

  return (
    <View style={styles.root} accessibilityLabel={`최근 ${WEEKS}주 기록`} accessibilityRole="image">
      <View style={styles.body}>
        <View style={styles.axisCol} accessible={false} importantForAccessibility="no-hide-descendants">
          <View style={monthRow} />
          <View style={styles.axisRows}>
            {weekdays.map((label) => (
              <View key={label} style={styles.axisCell}>
                {AXIS_LABELS.has(label) ? (
                  <Txt variant="caption" tone="faint" style={styles.axisLabel}>{label}</Txt>
                ) : null}
              </View>
            ))}
          </View>
        </View>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentOffset={INITIAL_CONTENT_OFFSET}
          onContentSizeChange={handleContentSizeChange}
          contentContainerStyle={styles.scrollContent}
          style={styles.scroll}>
          <View>
            <View style={monthRow}>
              {months.map((month) => (
                <Txt
                  key={month.column}
                  variant="caption"
                  tone="faint"
                  style={{ position: 'absolute', left: month.column * (CELL + GAP) }}>
                  {month.label}
                </Txt>
              ))}
            </View>
            <View style={styles.grid}>
              {columns.map((column, index) => (
                <View key={index} style={styles.col}>
                  {column.map((cell) => (
                    <HeatmapCell key={cell.key} kind={cell.kind} isToday={cell.isToday} />
                  ))}
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>

      <View style={styles.legendRow}>
        <View
          accessible
          accessibilityLabel="기록량 안내, 적음에서 많음까지 4단계"
          style={styles.legend}>
          <Txt variant="caption" tone="faint">적음</Txt>
          <View style={[styles.swatch, { backgroundColor: colors.surfaceMuted }]} />
          {colors.accentRamp.map((tone, index) => (
            <View key={index} style={[styles.swatch, { backgroundColor: tone }]} />
          ))}
          <Txt variant="caption" tone="faint">많음</Txt>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { gap: space.sm },
  body: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  axisCol: { width: 14 },
  axisRows: { gap: GAP },
  axisCell: { height: CELL, justifyContent: 'center', alignItems: 'flex-end' },
  axisLabel: { fontSize: 10, lineHeight: CELL },
  scroll: { flex: 1 },
  scrollContent: { paddingRight: TRAILING_PAD },
  grid: { flexDirection: 'row', gap: GAP },
  col: { gap: GAP },
  frozenCell: {
    borderWidth: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  frozenSlash: {
    height: 1.5, transform: [{ rotate: '-45deg' }],
  },
  legendRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
});
