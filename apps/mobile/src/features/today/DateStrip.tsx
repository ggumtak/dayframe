import { memo, type ReactNode, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { Txt } from '@/components/ui';
import { calendarDotLabel, calendarDots, type DayDotMeta } from '@/lib/calendarDots';
import { type PlainDate, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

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

/** A solid date is selected. Today's outline stays visible when browsing another day. */
export function DateStrip({ days, selected, today, dots, onSelect, compact = false, flat = false }: {
  days: readonly PlainDate[];
  selected: string | null;
  today: string;
  dots: ReadonlyMap<string, DayDotMeta>;
  onSelect: (date: PlainDate) => void;
  compact?: boolean;
  flat?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.strip, compact && styles.compactStrip, flat ? styles.flatStrip : { backgroundColor: colors.surface, borderColor: colors.border }]} accessibilityRole="tablist">
      {days.map((day) => {
        const key = day.toString();
        const meta = dots.get(key);
        return (
          <DateCell key={key} day={day} active={key === selected} current={key === today} past={key < today} compact={compact}
            real={meta?.real} preview={meta?.preview} overdue={meta?.overdue} onSelect={onSelect} />
        );
      })}
    </View>
  );
}

// A check or quick add usually changes one date. Pass primitive counts so the other six cells can skip rendering.
const DateCell = memo(function DateCell({ day, active, current, past, real, preview, overdue, onSelect, compact }: DayDotMeta & {
  day: PlainDate;
  active: boolean;
  current: boolean;
  past: boolean;
  compact: boolean;
  onSelect: (date: PlainDate) => void;
}) {
  const { colors } = useTheme();
  const meta = { real, preview, overdue };
  return (
    <Pressable accessibilityRole="tab" aria-selected={active}
      accessibilityLabel={`${day.month}월 ${day.day}일 ${weekdayName(day)}요일${current ? ', 오늘' : ''}${calendarDotLabel(meta)}`}
      onPress={() => {
        haptic.tap();
        onSelect(day);
      }}
      style={({ pressed }) => [styles.cell, compact && styles.compactCell, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="metaStrong" tone={active || current ? 'accent' : 'faint'}>{weekdayName(day)}</Txt>
      <View style={[styles.day, compact && styles.compactDay, active && { backgroundColor: colors.accent },
        current && !active && { borderWidth: 1.5, borderColor: colors.accent }]}>
        <Txt variant="bodyStrong" tabular maxFontSizeMultiplier={1.3}
          tone={active ? 'onAccent' : current ? 'accent' : past ? 'faint' : 'default'}>{day.day}</Txt>
      </View>
      <View style={styles.marks}>
        {calendarDots(meta).map((kind, index) => (
          <View key={index} style={kind === 'preview' ? [styles.hollow, { borderColor: colors.textMuted }]
            : [styles.dot, { backgroundColor: kind === 'overdue' ? colors.danger : colors.textMuted }]} />
        ))}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row', marginHorizontal: CARD_INSET, borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth, padding: space.xs,
  },
  // Inside a card that already has its edge.
  flatStrip: { marginHorizontal: 0, borderWidth: 0, padding: 0, paddingBottom: space.xs },
  compactStrip: { marginHorizontal: space.sm, padding: 2 },
  compactCell: { minHeight: 48, paddingVertical: 1, gap: 1 },
  compactDay: { width: 28, height: 28 },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, gap: 2, paddingVertical: 2 },
  day: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  marks: { flexDirection: 'row', gap: space.xs, height: 5, alignItems: 'center' },
  dot: { width: 4, height: 4, borderRadius: 2 },
  hollow: { width: 5, height: 5, borderRadius: 3, borderWidth: 1.2 },
});
