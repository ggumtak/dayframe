import { type ReactNode, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { Txt } from '@/components/ui';
import { weekDays, type WeekStartDay } from '@/features/tasks/weekNav';
import { type PlainDate, Temporal, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { CARD_INSET, radius, useTheme } from '@/theme';

/** How far (dp) a sideways swipe on the app bar or the strip must travel to move one day. */
const DAY_SWIPE = 40;
/** Horizontal velocity (dp/s) for a quick flick to move one day even before reaching `DAY_SWIPE`. */
const DAY_FLICK_VELOCITY = 450;

/**
 * Moves one day with a sideways swipe over its children (할 일's app bar and date strip): right to left is the next
 * day, left to right the day before. Only there: rows below keep their own swipes, and nothing listens at the screen
 * edge (the drawer opens from ☰ only).
 */
export function DaySwipe({ onStep, children }: { onStep: (days: 1 | -1) => void; children: ReactNode }) {
  // Taken only past 28 dp sideways: a finger holding the 출근 chip (long press: the calendar of days) or a date that
  // drifts a little stays a hold or a tap and never turns the day.
  const gesture = useMemo(() => Gesture.Pan()
    .activeOffsetX([-28, 28]).failOffsetY([-14, 14])
    .runOnJS(true)
    .onEnd((event, success) => {
      if (!success) return;
      const step: 1 | -1 | 0 =
        event.translationX <= -DAY_SWIPE || (event.translationX < 0 && event.velocityX < -DAY_FLICK_VELOCITY) ? 1
          : event.translationX >= DAY_SWIPE || (event.translationX > 0 && event.velocityX > DAY_FLICK_VELOCITY) ? -1
            : 0;
      if (!step) return;
      haptic.tap();
      onStep(step);
    }), [onStep]);
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false}>{children}</View>
    </GestureDetector>
  );
}

/**
 * The week holding the selected day, as seven cells (weekday and date). Today's date is in the accent, the selected
 * day sits on `accentSoft`, and a day with open tasks has a small dot. The strip pages by itself when the selected
 * day crosses into another week, and tapping the already-selected cell invokes `onSelectedPress`.
 */
export function DateStrip({ selected, today, startOfWeek, busy, onSelect, onSelectedPress }: {
  selected: PlainDate;
  today: PlainDate;
  startOfWeek: WeekStartDay;
  /** Dates (YYYY-MM-DD) with open tasks, from what is already loaded. */
  busy: ReadonlySet<string>;
  onSelect: (date: PlainDate) => void;
  /** Called when tapping the already-selected day cell (e.g. jump to Today, or open MonthCalendar when on Today). */
  onSelectedPress?: () => void;
}) {
  const { colors } = useTheme();
  const days = weekDays(selected, startOfWeek, 0);
  return (
    <View style={styles.strip} accessibilityRole="tablist">
      {days.map((day) => {
        const key = day.toString();
        const isSelected = Temporal.PlainDate.compare(day, selected) === 0;
        const isToday = Temporal.PlainDate.compare(day, today) === 0;
        return (
          <Pressable
            key={key} accessibilityRole="tab" accessibilityState={{ selected: isSelected }}
            accessibilityLabel={`${day.month}월 ${day.day}일 ${weekdayName(day)}요일${isToday ? ', 오늘' : ''}${busy.has(key) ? ', 할 일 있음' : ''}`}
            onPress={() => {
              if (isSelected) {
                if (!onSelectedPress) return;
                haptic.tap();
                onSelectedPress();
                return;
              }
              haptic.tap();
              onSelect(day);
            }}
            style={({ pressed }) => [
              styles.cell,
              { backgroundColor: isSelected ? colors.accentSoft : pressed ? colors.surfaceMuted : 'transparent' },
            ]}>
            <Txt variant="caption" tone={isSelected || isToday ? 'accent' : 'faint'}>{weekdayName(day)}</Txt>
            <Txt variant="bodyStrong" tabular tone={isSelected || isToday ? 'accent' : 'default'}>{day.day}</Txt>
            <View style={[styles.dot, { backgroundColor: busy.has(key) ? (isSelected ? colors.accent : colors.textFaint) : 'transparent' }]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', paddingHorizontal: CARD_INSET, paddingBottom: 4, gap: 2 },
  cell: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingTop: 4, paddingBottom: 3, borderRadius: radius.sm, gap: 1 },
  dot: { width: 4, height: 4, borderRadius: 2 },
});
