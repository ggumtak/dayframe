import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn } from 'react-native-reanimated';

import type { StartOfWeek } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { type PlainDate, weekdayLabels } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { leadingBlanks, summarizeYear, yearSummaryText } from '@/lib/yearView';
import { type Colors, fontFamily, radius, space, useMotion, useTheme } from '@/theme';

import { IconButton, Txt } from './ui';

const SWIPE_DISTANCE = 44;
const SWIPE_FLICK_VELOCITY = 450;

/** Colours for the three busy levels and today's ring, built once per theme and shared by all twelve months. */
interface Palette {
  fills: string[];
  /** Per-level styles, so the 365 day cells share objects instead of allocating their own. */
  inkStyles: TextStyle[];
  pastEmptyInkStyle: TextStyle;
  fillStyles: ViewStyle[];
  ringStyle: ViewStyle;
  weekday: string;
  title: string;
  titleCurrent: string;
  titlePast: string;
}

function palette(colors: Colors): Palette {
  // The accent ramp, deepening with workload; the deepest step carries onAccent text in both themes.
  const fills = ['transparent', ...colors.accentRamp];
  const inks = [colors.textMuted, colors.text, colors.text, colors.onAccent];
  return {
    fills,
    inkStyles: inks.map((color) => ({ color })),
    // Past empty days step down to textFaint (>= 4.5:1 in both modes) instead of low-opacity fading.
    pastEmptyInkStyle: { color: colors.textFaint },
    fillStyles: fills.map((backgroundColor) => ({ backgroundColor })),
    ringStyle: { borderWidth: 1, borderColor: colors.text },
    // Weekends are not coloured: red means overdue, and accent means something to tap.
    weekday: colors.textFaint,
    title: colors.text,
    titleCurrent: colors.accentText,
    titlePast: colors.textFaint,
  };
}

/**
 * A year at a glance: twelve small months respecting `startOfWeek`, whose days are tinted by how many open tasks fall on them.
 * `counts` holds tasks per "YYYY-MM-DD" (repeats included); tapping a month hands it to `onPickMonth`.
 */
export function YearCalendar({
  year,
  today,
  counts,
  columns = 3,
  summaryText,
  showLegend = true,
  onYearChange,
  onChangeYear,
  onPrevYear,
  onNextYear,
  onPickMonth,
}: {
  year: number;
  /** Months per row: 3 on a phone, more where the column is wider. */
  columns?: number;
  today: PlainDate;
  counts: Map<string, number>;
  /** Optional summary line (defaults to `yearSummaryText(months)`; pass `null` to hide). */
  summaryText?: string | null;
  /** Shows the compact 4-step activity ramp legend (defaults to `true`). */
  showLegend?: boolean;
  onYearChange?: (year: number) => void;
  /** Alias for `onYearChange`. */
  onChangeYear?: (year: number) => void;
  onPrevYear?: () => void;
  onNextYear?: () => void;
  onPickMonth: (year: number, month: number) => void;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const { startOfWeek } = usePersonalPrefs();
  const names = useMemo(() => weekdayLabels(startOfWeek), [startOfWeek]);
  const months = useMemo(() => summarizeYear(counts, year), [counts, year]);
  const colours = useMemo(() => palette(colors), [colors]);
  const resolvedSummary = useMemo(
    () => (summaryText === undefined ? yearSummaryText(months) : summaryText),
    [months, summaryText],
  );
  // Three columns take 32 % each (leaving crisp 2 % gaps) so day numbers stay legible on 360 dp phones.
  const monthWidth = useMemo(
    () => ({ width: columns === 3 ? '32%' : `${(100 - (columns - 1) * 2.5) / columns}%` } as const),
    [columns],
  );

  const changeYear = onYearChange ?? onChangeYear;
  const goPrev = useCallback(() => {
    if (onPrevYear) onPrevYear();
    else changeYear?.(year - 1);
  }, [changeYear, onPrevYear, year]);
  const goNext = useCallback(() => {
    if (onNextYear) onNextYear();
    else changeYear?.(year + 1);
  }, [changeYear, onNextYear, year]);
  const canNavigate = Boolean(changeYear || onPrevYear || onNextYear);

  const navRef = useRef({ goPrev, goNext, canPrev: Boolean(onPrevYear || changeYear), canNext: Boolean(onNextYear || changeYear) });
  useEffect(() => {
    navRef.current = { goPrev, goNext, canPrev: Boolean(onPrevYear || changeYear), canNext: Boolean(onNextYear || changeYear) };
  });

  // Gesture builder registers touch callbacks; navRef is read only during touch release.
  /* eslint-disable react-hooks/refs */
  const swipeYear = useMemo(() => Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-18, 18])
    .runOnJS(true)
    .onEnd((event, success) => {
      if (!success) return;
      const next = event.translationX < -SWIPE_DISTANCE || (event.translationX < 0 && event.velocityX < -SWIPE_FLICK_VELOCITY);
      const prev = event.translationX > SWIPE_DISTANCE || (event.translationX > 0 && event.velocityX > SWIPE_FLICK_VELOCITY);
      if (next && navRef.current.canNext) {
        haptic.tap();
        navRef.current.goNext();
      } else if (prev && navRef.current.canPrev) {
        haptic.tap();
        navRef.current.goPrev();
      }
    }), []);
  /* eslint-enable react-hooks/refs */

  const entering = reduced ? undefined : FadeIn.duration(140);
  const gridContent = (
    <Animated.View key={year} entering={entering} style={styles.grid}>
      {months.map((entry) => (
        <MonthBlock
          key={entry.month} year={year} month={entry.month} levels={entry.levels} total={entry.total}
          todayDay={today.year === year && today.month === entry.month ? today.day : 0}
          current={today.year === year && today.month === entry.month}
          past={year < today.year || (year === today.year && entry.month < today.month)}
          startOfWeek={startOfWeek} names={names}
          colours={colours} width={monthWidth} onPick={onPickMonth} />
      ))}
    </Animated.View>
  );

  return (
    <View>
      <View style={styles.nav}>
        <View style={styles.navSideLeft}>
          <IconButton name="chevron-left" label="이전 해" onPress={goPrev} />
        </View>
        <Txt variant="bodyStrong" tabular accessibilityRole="header">{year}년</Txt>
        <View style={styles.navSideRight}>
          {year === today.year || !changeYear ? null : (
            <Pressable
              accessibilityRole="button" accessibilityLabel="올해로 이동" hitSlop={8}
              onPress={() => {
                haptic.tap();
                changeYear(today.year);
              }}
              style={({ pressed }) => [styles.todayButton, pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="smallStrong" tone="accent">올해</Txt>
            </Pressable>
          )}
          <IconButton name="chevron-right" label="다음 해" onPress={goNext} />
        </View>
      </View>

      {resolvedSummary || showLegend ? (
        <View style={styles.metaBar}>
          {resolvedSummary ? (
            <Txt variant="meta" tone="muted" numberOfLines={1} style={styles.summaryText}>
              {resolvedSummary}
            </Txt>
          ) : <View style={{ flex: 1 }} />}
          {showLegend ? (
            <View
              accessible
              accessibilityLabel="일정 밀도 범례, 적음에서 많음까지 4단계"
              style={styles.legend}>
              <Txt variant="caption" tone="faint">적음</Txt>
              <View style={[styles.swatch, { backgroundColor: colors.surfaceMuted }]} />
              {colors.accentRamp.map((tone, index) => (
                <View key={index} style={[styles.swatch, { backgroundColor: tone }]} />
              ))}
              <Txt variant="caption" tone="faint">많음</Txt>
            </View>
          ) : null}
        </View>
      ) : null}

      {canNavigate ? (
        <GestureDetector gesture={swipeYear}>
          <View collapsable={false}>{gridContent}</View>
        </GestureDetector>
      ) : gridContent}
    </View>
  );
}

/** One mini month. Props are plain values (levels as a digit string), so memo skips months whose days did not change. */
const MonthBlock = memo(function MonthBlock({ year, month, levels, total, todayDay, current, past, startOfWeek, names, colours, width, onPick }: {
  year: number; month: number; levels: string; total: number; todayDay: number; current: boolean; past: boolean;
  startOfWeek: StartOfWeek; names: readonly string[];
  colours: Palette; width: ViewStyle; onPick: (year: number, month: number) => void;
}) {
  const press = useCallback(() => {
    haptic.tap();
    onPick(year, month);
  }, [onPick, year, month]);

  const blanks = leadingBlanks(year, month, startOfWeek);
  const cells = [];
  for (let blank = 0; blank < blanks; blank++) cells.push(<View key={'b' + blank} style={styles.cell} />);
  for (let day = 1; day <= levels.length; day++) {
    const level = Number(levels[day - 1]) as 0 | 1 | 2 | 3;
    const isToday = day === todayDay;
    const inkStyle = level === 0 && past ? colours.pastEmptyInkStyle : colours.inkStyles[level];
    const text = (
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.1}
        style={[styles.dayText, inkStyle, isToday && styles.todayText]}>
        {day}
      </Text>
    );
    cells.push(level === 0 && !isToday ? (
      <View key={day} style={[styles.cell, styles.center]}>{text}</View>
    ) : (
      <View key={day} style={[styles.cell, styles.pad]}>
        <View style={[styles.fill, colours.fillStyles[level], isToday && colours.ringStyle]}>
          {text}
        </View>
      </View>
    ));
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${year}년 ${month}월, ${total ? '예정된 할 일 ' + total + '개' : '할 일 없음'}, 눌러서 월간 보기`}
      onPress={press}
      style={({ pressed }) => [width, pressed && styles.monthPressed]}>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.25}
        style={[
          styles.monthTitle,
          { color: current ? colours.titleCurrent : past ? colours.titlePast : colours.title },
        ]}>
        {month}월
      </Text>
      <View style={styles.row}>
        {names.map((name) => (
          <Text key={name} numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.weekday, { color: colours.weekday }]}>
            {name}
          </Text>
        ))}
      </View>
      <View style={styles.row}>{cells}</View>
    </Pressable>
  );
});

const CELL = '14.2857%';

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  navSideLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' },
  navSideRight: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  todayButton: { minHeight: 36, paddingHorizontal: 8, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  metaBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap',
    gap: space.sm, marginBottom: space.md, paddingHorizontal: 2,
  },
  summaryText: { flexShrink: 1 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg, justifyContent: 'space-between' },
  monthPressed: { opacity: 0.72 },
  monthTitle: { fontFamily, fontSize: 13, lineHeight: 18, fontWeight: '700', fontVariant: ['tabular-nums'], marginBottom: 3, paddingLeft: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: CELL, aspectRatio: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  pad: { padding: 0.5 },
  fill: { flex: 1, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  weekday: { width: CELL, fontFamily, fontSize: 8.5, lineHeight: 13, fontWeight: '500', textAlign: 'center', includeFontPadding: false },
  dayText: {
    fontFamily, fontSize: 9, lineHeight: 11, letterSpacing: -0.3, textAlign: 'center',
    fontVariant: ['tabular-nums'], includeFontPadding: false,
  },
  todayText: { fontWeight: '800' },
});
