import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn } from 'react-native-reanimated';

import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { type PlainDate, Temporal, weekdayLabels } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { leadingBlanks } from '@/lib/yearView';
import { radius, space, type, useMotion, useTheme } from '@/theme';

import { Icon, type IconName, Txt } from './ui';

export type DayMark = 'done' | 'partial' | 'skipped' | 'frozen' | 'missed';

export interface DayDotMeta {
  /** Real scheduled open tasks on this date (renders solid dots). */
  real?: number;
  /** Repeat-preview-only occurrences on this date (renders hollow dots). */
  preview?: number;
  /** Overdue open tasks on this date (renders danger red dot). */
  overdue?: boolean;
}

type DotKind = 'overdue' | 'real' | 'preview';

const MARK_A11Y: Record<DayMark, string> = {
  done: ', 완료',
  partial: ', 일부 완료',
  frozen: ', 쉬어감',
  skipped: ', 건너뜀',
  missed: ', 미완료',
};

const SWIPE_DISTANCE = 44;
const SWIPE_FLICK_VELOCITY = 450;
const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const FADE_IN_140 = FadeIn.duration(140);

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
export const MonthCalendar = memo(function MonthCalendar({
  initial,
  month: shownMonth,
  selected,
  today,
  marks,
  dots,
  dotCounts,
  dayDots,
  dotA11y,
  selectTodayOnJump,
  min,
  max,
  onSelect,
  onLongPress,
  onMonthChange,
}: {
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
  /** Optional item counts per YYYY-MM-DD date, shown as 1–2 density dots under the date. */
  dotCounts?: Map<string, number>;
  /**
   * Optional structured per-date dot metadata distinguishing real tasks (solid dot), repeat previews
   * (hollow dot), and overdue items (danger red dot). Takes precedence over `dotCounts`/`dots` when set.
   */
  dayDots?: Map<string, DayDotMeta>;
  /** Screen-reader suffix when a day has dots (defaults to ", 일정 N개"). */
  dotA11y?: (count: number) => string;
  /**
   * Whether tapping "오늘" also selects `today` via `onSelect` (defaults to `true` when `selected` prop is passed,
   * and `false` for mark-toggle calendars like habit logs where `selected` is omitted).
   */
  selectTodayOnJump?: boolean;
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
  const todayMonth = useMemo(() => today.toPlainYearMonth(), [today]);
  const todayIso = useMemo(() => today.toString(), [today]);
  const selectedIso = useMemo(() => selected?.toString() ?? null, [selected]);
  const minIso = useMemo(() => min?.toString() ?? null, [min]);
  const maxIso = useMemo(() => max?.toString() ?? null, [max]);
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
  const isTodaySelected = selectedIso === todayIso;
  const isTodayInRange = (!minIso || todayIso >= minIso) && (!maxIso || todayIso <= maxIso);
  const shouldSelectToday = selectTodayOnJump ?? (selected !== undefined);
  const showTodayButton = !isMonthOutOfRange(todayMonth)
    && (!month.equals(todayMonth) || (shouldSelectToday && isTodayInRange && !!selected && !isTodaySelected));

  const handleTodayPress = () => {
    haptic.tap();
    setPicking(false);
    setMonth(todayMonth);
    if (shouldSelectToday && onSelect && isTodayInRange && !isTodaySelected) {
      onSelect(today);
    }
  };

  const navRef = useRef({ month, canPrev, canNext, setMonth });
  useEffect(() => {
    navRef.current = { month, canPrev, canNext, setMonth };
  });

  const names = useMemo(() => weekdayLabels(startOfWeek), [startOfWeek]);
  const monthKey = month.toString();
  const cells = useMemo(() => {
    const first = month.toPlainDate({ day: 1 });
    const blanks = leadingBlanks(month.year, month.month, startOfWeek);
    const list: ({ date: PlainDate; key: string } | null)[] = [
      ...Array.from({ length: blanks }, () => null),
      ...Array.from({ length: month.daysInMonth }, (_, index) => {
        const date = first.add({ days: index });
        return { date, key: date.toString() };
      }),
    ];
    while (list.length % 7) list.push(null);
    return list;
  }, [month, startOfWeek]);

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

  const showDots = !!(dots || dotCounts || dayDots);
  const entering = reduced ? undefined : FADE_IN_140;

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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={shouldSelectToday && onSelect ? '오늘 선택' : '이번 달로 이동'}
              hitSlop={8}
              onPress={handleTodayPress}
              style={({ pressed }) => [styles.todayButton, pressed && { backgroundColor: colors.surfaceMuted }]}>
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
            {MONTH_NUMBERS.map((number) => {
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
            style={[styles.weekdayCell, { color: colors.textFaint }]}>
            {name}
          </Txt>
        ))}
      </View>
      <GestureDetector gesture={swipeMonth}>
        <View collapsable={false}>
          <Animated.View key={monthKey} entering={entering}>
            {Array.from({ length: cells.length / 7 }, (_, row) => (
              <View key={row} style={styles.week}>
                {cells.slice(row * 7, row * 7 + 7).map((cell, column) => {
                  if (!cell) return <View key={column} style={styles.cell} />;
                  const { date, key } = cell;
                  const mark = marks?.get(key);
                  const isSelected = selectedIso === key;
                  const isToday = todayIso === key;
                  const disabled = (!onSelect && !onLongPress) || (!!minIso && key < minIso)
                    || (!!maxIso && key > maxIso);
                  // Habit marks unified with Heatmap: done = accent ring (selected is the only filled accent cell),
                  // partial = light accent ramp, frozen = soft accent wash + ramp outline, skipped = dashed neutral
                  // outline, missed = muted fill. Today keeps a solid ink ring and bold numerals.
                  const done = mark === 'done' && !isSelected;
                  const frozen = mark === 'frozen' && !isSelected;
                  const skipped = mark === 'skipped' && !isSelected;
                  const fill = isSelected ? colors.accent
                    : mark === 'partial' ? colors.accentRamp[0]
                    : frozen ? colors.accentSoft
                    : mark === 'missed' ? colors.surfaceMuted
                    : 'transparent';
                  const foreground = isSelected ? colors.onAccent
                    : (done || frozen) ? colors.accentText
                    : skipped ? colors.textMuted
                    : mark === 'missed' ? colors.textFaint
                    : disabled && onSelect ? colors.textFaint
                    : colors.text;
                  const fontWeight = isToday || done || isSelected ? '700' : (mark === 'partial' || frozen) ? '600' : '400';

                  let dotKinds: DotKind[] = [];
                  let dotCount = 0;
                  let dotSuffix = '';
                  if (dayDots) {
                    const meta = dayDots.get(key);
                    const real = meta?.real ?? 0;
                    const preview = meta?.preview ?? 0;
                    const overdue = !!meta?.overdue;
                    dotCount = real + preview;
                    if (overdue) {
                      dotKinds = real >= 3 ? ['overdue', 'overdue'] : ['overdue'];
                    } else if (real > 0) {
                      dotKinds = real >= 3 ? ['real', 'real'] : preview > 0 ? ['real', 'preview'] : ['real'];
                    } else if (preview > 0) {
                      dotKinds = preview >= 3 ? ['preview', 'preview'] : ['preview'];
                    }
                    if (dotCount > 0) {
                      dotSuffix = dotA11y
                        ? dotA11y(dotCount)
                        : overdue
                          ? `, 기한 지난 일정 ${real || dotCount}개`
                          : real > 0 && preview > 0
                            ? `, 일정 ${real}개, 반복 예정 ${preview}개`
                            : real > 0
                              ? `, 일정 ${real}개`
                              : `, 반복 예정 ${preview}개`;
                    }
                  } else {
                    dotCount = dotCounts ? (dotCounts.get(key) ?? 0) : (dots?.has(key) ? 1 : 0);
                    dotKinds = dotCount >= 3 ? ['real', 'real'] : dotCount >= 1 ? ['real'] : [];
                    if (dotCount > 0) {
                      dotSuffix = dotA11y ? dotA11y(dotCount) : `, 일정 ${dotCount}개`;
                    }
                  }
                  const markSuffix = mark ? MARK_A11Y[mark] : '';

                  return (
                    <Pressable
                      key={column} disabled={disabled} accessibilityRole="button"
                      accessibilityLabel={`${date.month}월 ${date.day}일${markSuffix}${dotSuffix}`}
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
                              frozen && { borderWidth: 1, borderColor: colors.accentRamp[1] },
                              skipped && { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.control },
                              isToday && !isSelected && { borderWidth: 1.5, borderStyle: 'solid', borderColor: colors.text },
                            ]}>
                            <Text style={[type.small as TextStyle, styles.tabular, { color: foreground, fontWeight }]}>
                              {date.day}
                            </Text>
                          </View>
                          {showDots ? (
                            <View style={styles.dotRow}>
                              {dotKinds.length > 0 ? dotKinds.map((kind, i) => (
                                <View
                                  key={i}
                                  style={
                                    kind === 'preview'
                                      ? [styles.dotHollow, { borderColor: colors.textFaint }]
                                      : [styles.dot, { backgroundColor: kind === 'overdue' ? colors.danger : colors.textMuted }]
                                  }
                                />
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
});

/** Widest a day column grows: on a tablet the month stays a compact grid instead of spreading 36 dp dots apart. */
const CELL_MAX = 76;

const styles = StyleSheet.create({
  root: { width: '100%', maxWidth: CELL_MAX * 7, alignSelf: 'center' },
  nav: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  navSideLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' },
  navSideRight: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  navButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  navButtonDisabled: { opacity: 0.35 },
  todayButton: { minHeight: 36, paddingHorizontal: 8, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row' },
  weekdayCell: { flex: 1, textAlign: 'center', paddingVertical: 4 },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingVertical: 4 },
  day: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  tabular: { fontVariant: ['tabular-nums'] },
  dotRow: { flexDirection: 'row', gap: 2.5, marginTop: 2, height: 5, alignItems: 'center' },
  dot: { width: 4, height: 4, borderRadius: 2 },
  dotHollow: { width: 5, height: 5, borderRadius: 2.5, borderWidth: 1.2, backgroundColor: 'transparent' },
  title: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  picker: { borderWidth: 1, borderRadius: 12, padding: space.sm, marginBottom: space.sm },
  pickerYear: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  months: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' },
  monthCell: { width: '23%', height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  monthCellDisabled: { opacity: 0.4 },
});
