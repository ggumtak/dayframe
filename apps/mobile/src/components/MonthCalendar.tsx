import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn } from 'react-native-reanimated';

import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { type PlainDate, Temporal, weekdayLabels } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { leadingBlanks } from '@/lib/yearView';
import { space, type, useMotion, useTheme } from '@/theme';

import { Icon, type IconName, Txt } from './ui';

export type DayMark = 'done' | 'partial' | 'skipped';

const SWIPE_DISTANCE = 44;
const SWIPE_FLICK_VELOCITY = 450;

function NavButton({ name, label, disabled, onPress }: {
  name: IconName; label: string; disabled?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} hitSlop={8} onPress={onPress}
      style={({ pressed }) => [
        styles.navButton,
        !disabled && pressed && { backgroundColor: colors.surfaceMuted },
        disabled && styles.navButtonDisabled,
      ]}>
      <Icon name={name} size={22} color={disabled ? colors.textFaint : colors.text} />
    </Pressable>
  );
}

/** A month grid respecting `startOfWeek` with horizontal swipe month navigation and optional workload density dots. */
export function MonthCalendar({ initial, month: shownMonth, selected, today, marks, dots, dotCounts, dotA11y, min, max, onSelect, onLongPress, onMonthChange }: {
  initial: PlainDate;
  /**
   * Optional: the month to show, for a screen that holds it itself (e.g. to jump to a month from elsewhere).
   * When given, `initial` is ignored and navigation only reports the next month through `onMonthChange`.
   */
  month?: Temporal.PlainYearMonth;
  selected?: PlainDate | null;
  today: PlainDate;
  marks?: Map<string, DayMark>;
  /** Days with something on them, shown as a small dot under the date. */
  dots?: Set<string>;
  /** Optional item counts per YYYY-MM-DD date, shown as 1–3 density dots under the date. */
  dotCounts?: Map<string, number>;
  /** Screen-reader suffix when a day has dots (defaults to ", 일정 N개"). */
  dotA11y?: (count: number) => string;
  min?: PlainDate;
  max?: PlainDate;
  onSelect?: (date: PlainDate) => void;
  /** A long press on a day, for screens that act on a day straight away. */
  onLongPress?: (date: PlainDate) => void;
  /** Told when the shown month changes, for screens that list the month's contents. */
  onMonthChange?: (month: Temporal.PlainYearMonth) => void;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const { startOfWeek } = usePersonalPrefs();
  const [ownMonth, setMonthState] = useState(() => initial.toPlainYearMonth());
  const month = shownMonth ?? ownMonth;
  const [picking, setPicking] = useState(false);
  const [pickYear, setPickYear] = useState(month.year);

  const minMonth = useMemo(() => (min ? min.toPlainYearMonth() : null), [min]);
  const maxMonth = useMemo(() => (max ? max.toPlainYearMonth() : null), [max]);
  const isMonthOutOfRange = useCallback((ym: Temporal.PlainYearMonth) => (
    (!!minMonth && Temporal.PlainYearMonth.compare(ym, minMonth) < 0)
    || (!!maxMonth && Temporal.PlainYearMonth.compare(ym, maxMonth) > 0)
  ), [minMonth, maxMonth]);

  const setMonth = useCallback((candidate: Temporal.PlainYearMonth) => {
    let next = candidate;
    if (minMonth && Temporal.PlainYearMonth.compare(next, minMonth) < 0) next = minMonth;
    if (maxMonth && Temporal.PlainYearMonth.compare(next, maxMonth) > 0) next = maxMonth;
    if (next.equals(month)) return;
    if (!shownMonth) setMonthState(next);
    onMonthChange?.(next);
  }, [maxMonth, minMonth, month, onMonthChange, shownMonth]);

  const canPrev = !minMonth || Temporal.PlainYearMonth.compare(month, minMonth) > 0;
  const canNext = !maxMonth || Temporal.PlainYearMonth.compare(month, maxMonth) < 0;
  const canPrevYear = !minMonth || pickYear > minMonth.year;
  const canNextYear = !maxMonth || pickYear < maxMonth.year;
  const todayMonth = today.toPlainYearMonth();
  const showTodayButton = !month.equals(todayMonth) && !isMonthOutOfRange(todayMonth);

  const navRef = useRef({ month, canPrev, canNext, setMonth });
  useEffect(() => {
    navRef.current = { month, canPrev, canNext, setMonth };
  });

  const names = weekdayLabels(startOfWeek);
  const first = month.toPlainDate({ day: 1 });
  const blanks = leadingBlanks(month.year, month.month, startOfWeek);
  const cells: (PlainDate | null)[] = [
    ...Array.from({ length: blanks }, () => null),
    ...Array.from({ length: month.daysInMonth }, (_, index) => first.add({ days: index })),
  ];
  while (cells.length % 7) cells.push(null);

  // Gesture builder registers touch callbacks; navRef is read only during touch release.
  /* eslint-disable react-hooks/refs */
  const swipeMonth = useMemo(() => Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-18, 18])
    .runOnJS(true)
    .onEnd((event, success) => {
      if (!success) return;
      const goNext = event.translationX < -SWIPE_DISTANCE || (event.translationX < 0 && event.velocityX < -SWIPE_FLICK_VELOCITY);
      const goPrev = event.translationX > SWIPE_DISTANCE || (event.translationX > 0 && event.velocityX > SWIPE_FLICK_VELOCITY);
      if (goNext && navRef.current.canNext) {
        haptic.tap();
        navRef.current.setMonth(navRef.current.month.add({ months: 1 }));
      } else if (goPrev && navRef.current.canPrev) {
        haptic.tap();
        navRef.current.setMonth(navRef.current.month.subtract({ months: 1 }));
      }
    }), []);
  /* eslint-enable react-hooks/refs */

  const showDots = !!(dots || dotCounts);
  const entering = reduced ? undefined : FadeIn.duration(140);

  return (
    <View style={styles.root}>
      <View style={styles.nav}>
        <View style={styles.navSideLeft}>
          <NavButton name="chevron-left" label="이전 달" disabled={!canPrev} onPress={() => setMonth(month.subtract({ months: 1 }))} />
        </View>
        <Pressable
          accessibilityRole="button" accessibilityLabel={`${month.year}년 ${month.month}월, 눌러서 월 선택`} hitSlop={8}
          onPress={() => {
            setPickYear(month.year);
            setPicking(!picking);
          }}
          style={styles.title}>
          <Txt variant="bodyStrong" tabular>{month.year}년 {month.month}월</Txt>
          <Icon name={picking ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
        </Pressable>
        <View style={styles.navSideRight}>
          {showTodayButton ? (
            <Pressable accessibilityRole="button" accessibilityLabel="이번 달로 이동" hitSlop={8} onPress={() => setMonth(todayMonth)}>
              <Txt variant="smallStrong" tone="accent">오늘</Txt>
            </Pressable>
          ) : null}
          <NavButton name="chevron-right" label="다음 달" disabled={!canNext} onPress={() => setMonth(month.add({ months: 1 }))} />
        </View>
      </View>
      {picking ? (
        <Animated.View entering={entering} style={[styles.picker, { borderColor: colors.border }]}>
          <View style={styles.pickerYear}>
            <NavButton name="chevron-left" label="이전 해" disabled={!canPrevYear} onPress={() => setPickYear((y) => y - 1)} />
            <Txt variant="bodyStrong" tabular>{pickYear}년</Txt>
            <NavButton name="chevron-right" label="다음 해" disabled={!canNextYear} onPress={() => setPickYear((y) => y + 1)} />
          </View>
          <View style={styles.months}>
            {Array.from({ length: 12 }, (_, index) => index + 1).map((number) => {
              const candidate = Temporal.PlainYearMonth.from({ year: pickYear, month: number });
              const active = pickYear === month.year && number === month.month;
              const monthDisabled = isMonthOutOfRange(candidate);
              return (
                <Pressable
                  key={number} disabled={monthDisabled} accessibilityRole="button"
                  accessibilityLabel={`${pickYear}년 ${number}월`}
                  accessibilityState={{ selected: active, disabled: monthDisabled }}
                  onPress={() => {
                    haptic.tap();
                    setMonth(candidate);
                    setPicking(false);
                  }}
                  style={[
                    styles.monthCell,
                    { backgroundColor: active ? colors.accent : colors.surfaceMuted },
                    monthDisabled && styles.monthCellDisabled,
                  ]}>
                  <Txt
                    variant="smallStrong" tabular
                    style={{ color: active ? colors.onAccent : monthDisabled ? colors.textFaint : colors.text }}>
                    {number}월
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      ) : null}
      <View style={styles.week}>
        {names.map((name) => (
          <Txt
            key={name} variant="caption"
            style={[styles.cell, { color: colors.textFaint }]}>
            {name}
          </Txt>
        ))}
      </View>
      <GestureDetector gesture={swipeMonth}>
        <View collapsable={false}>
          <Animated.View key={month.toString()} entering={entering}>
            {Array.from({ length: cells.length / 7 }, (_, row) => (
              <View key={row} style={styles.week}>
                {cells.slice(row * 7, row * 7 + 7).map((date, column) => {
                  if (!date) return <View key={column} style={styles.cell} />;
                  const key = date.toString();
                  const mark = marks?.get(key);
                  const isSelected = !!selected && Temporal.PlainDate.compare(selected, date) === 0;
                  const isToday = Temporal.PlainDate.compare(today, date) === 0;
                  const disabled = (!onSelect && !onLongPress) || (!!min && Temporal.PlainDate.compare(date, min) < 0)
                    || (!!max && Temporal.PlainDate.compare(date, max) > 0);
                  // Habit marks: a done day is a thin accent ring (DESIGN.md rule 3: the selected day is the only filled
                  // accent cell), a partial day a light accent tint; today is a neutral ring and bold, not a colour.
                  const done = mark === 'done' && !isSelected;
                  const fill = isSelected ? colors.accent
                    : mark === 'partial' ? colors.accentRamp[0] : mark === 'skipped' ? colors.surfaceMuted : 'transparent';
                  const foreground = isSelected ? colors.onAccent : done ? colors.accentText
                    : disabled && onSelect ? colors.textFaint : colors.text;
                  const count = dotCounts ? (dotCounts.get(key) ?? 0) : (dots?.has(key) ? 1 : 0);
                  // How busy a day is: one grey dot, two from three items. Neutral, so red still means only overdue.
                  const dotNum = count >= 3 ? 2 : count >= 1 ? 1 : 0;
                  const dotColor = colors.textMuted;
                  return (
                    <Pressable
                      key={column} disabled={disabled} accessibilityRole="button"
                      accessibilityLabel={`${date.month}월 ${date.day}일${count ? (dotA11y ? dotA11y(count) : ', 일정 ' + count + '개') : ''}`}
                      accessibilityState={{ selected: isSelected, disabled }}
                      delayLongPress={350}
                      onPress={onSelect ? () => {
                        haptic.tap();
                        onSelect(date);
                      } : undefined}
                      onLongPress={onLongPress ? () => {
                        haptic.medium();
                        onLongPress(date);
                      } : undefined}
                      style={styles.cell}>
                      {({ pressed }) => (
                        <>
                          <View
                            style={[
                              styles.day,
                              { backgroundColor: pressed && !disabled && !isSelected ? colors.surfaceMuted : fill },
                              done && { borderWidth: 1.5, borderColor: colors.accent },
                              isToday && !isSelected && { borderWidth: 1.5, borderColor: colors.text },
                            ]}>
                            <Text style={[type.small as TextStyle, styles.tabular, { color: foreground, fontWeight: isToday || done ? '700' : '400' }]}>
                              {date.day}
                            </Text>
                          </View>
                          {showDots ? (
                            <View style={styles.dotRow}>
                              {dotNum > 0 ? Array.from({ length: dotNum }, (_, i) => (
                                <View key={i} style={[styles.dot, { backgroundColor: dotColor }]} />
                              )) : <View style={[styles.dot, { backgroundColor: 'transparent' }]} />}
                            </View>
                          ) : null}
                        </>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
}

/** Widest a day column grows: on a tablet the month stays a compact grid instead of spreading 36 dp dots apart. */
const CELL_MAX = 76;

const styles = StyleSheet.create({
  root: { width: '100%', maxWidth: CELL_MAX * 7, alignSelf: 'center' },
  nav: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  navSideLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' },
  navSideRight: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  navButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  navButtonDisabled: { opacity: 0.35 },
  week: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', textAlign: 'center', paddingVertical: 3 },
  day: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  tabular: { fontVariant: ['tabular-nums'] },
  dotRow: { flexDirection: 'row', gap: 2, marginTop: 2, height: 4, alignItems: 'center' },
  dot: { width: 4, height: 4, borderRadius: 2 },
  title: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  picker: { borderWidth: 1, borderRadius: 12, padding: space.sm, marginBottom: space.sm },
  pickerYear: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  months: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' },
  monthCell: { width: '23%', height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  monthCellDisabled: { opacity: 0.4 },
});
