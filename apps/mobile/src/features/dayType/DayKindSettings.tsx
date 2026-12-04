import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Chip, Icon, IconButton, Sheet, Txt } from '@/components/ui';
import { weekdayOrder, weekdayShortName } from '@/features/habits/schedule';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday, type PlainDate, Temporal, weekdayLabels } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { leadingBlanks } from '@/lib/yearView';
import { radius, space, useTheme } from '@/theme';

import { dayKindOn, isoWeekday, otherDayKind, weekdayKind } from './model';
import { dayTypes, setDayKind, setWeekdayKind } from './store';

/**
 * 출근하는 요일: the owner's usual week as seven chips, a chip per weekday in the order the week starts with. A selected
 * chip is a work day, the others are days off. Dates set by hand keep what was set.
 */
export function WorkWeekPicker() {
  const { startOfWeek } = usePersonalPrefs();
  const { week } = dayTypes.useValue();
  return (
    <View style={styles.week}>
      {weekdayOrder(startOfWeek).map((weekday) => {
        const work = weekdayKind(weekday, week) === 'work';
        return (
          <Chip
            key={weekday} label={weekdayShortName(weekday)} selected={work}
            accessibilityLabel={`${weekdayShortName(weekday)}요일 ${work ? '출근하는 날' : '쉬는 날'}`}
            onPress={() => {
              haptic.tap();
              setWeekdayKind(weekday, work ? 'rest' : 'work');
            }} />
        );
      })}
    </View>
  );
}

/**
 * 날짜별 출근 · 쉬는 날: a month grid where a tap flips one date between 출근하는 날 and 쉬는 날, past or ahead. A date set by
 * hand wears its mark on `accentSoft`; a date that follows the usual week shows its mark faintly. Flipping a date back
 * to its weekday's kind clears it.
 */
export function DayKindCalendarSheet({ visible, onClose, initial }: { visible: boolean; onClose: () => void; initial?: PlainDate }) {
  const { colors } = useTheme();
  const { startOfWeek, dayStartHour } = usePersonalPrefs();
  const state = dayTypes.useValue();
  const today = logicalToday(deviceTimeZone(), dayStartHour);
  const todayMonth = today.toPlainYearMonth();
  const [month, setMonth] = useState(() => (initial ?? today).toPlainYearMonth());
  const prevVisibleRef = useRef(visible);
  useEffect(() => {
    if (visible && !prevVisibleRef.current) {
      setMonth((initial ?? today).toPlainYearMonth());
    }
    prevVisibleRef.current = visible;
  }, [visible, initial, today]);

  const isCurrentMonth = month.equals(todayMonth);
  const customCount = Object.keys(state.kinds).length;
  const first = month.toPlainDate({ day: 1 });
  const blanks = leadingBlanks(month.year, month.month, startOfWeek);
  const cells: (PlainDate | null)[] = [
    ...Array.from({ length: blanks }, () => null),
    ...Array.from({ length: month.daysInMonth }, (_, index) => first.add({ days: index })),
  ];
  while (cells.length % 7) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7));

  return (
    <Sheet visible={visible} onClose={onClose} title="날짜별 출근 · 쉬는 날">
      <View style={styles.monthHead}>
        <IconButton name="chevron-left" label="이전 달" onPress={() => setMonth(month.subtract({ months: 1 }))} color={colors.textMuted} />
        <View style={styles.monthCenter}>
          <Txt variant="bodyStrong" accessibilityRole="header">{`${month.year}년 ${month.month}월`}</Txt>
          {!isCurrentMonth ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="이번 달로 이동"
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                setMonth(todayMonth);
              }}
              style={({ pressed }) => [styles.todayBtn, { backgroundColor: colors.accentSoft, opacity: pressed ? 0.65 : 1 }]}>
              <Txt variant="caption" tone="accent" style={{ fontWeight: '700' }}>오늘</Txt>
            </Pressable>
          ) : null}
        </View>
        <IconButton name="chevron-right" label="다음 달" onPress={() => setMonth(month.add({ months: 1 }))} color={colors.textMuted} />
      </View>
      <View style={styles.gridRow}>
        {weekdayLabels(startOfWeek).map((name) => (
          <Txt key={name} variant="caption" tone="faint" style={styles.weekdayName}>{name}</Txt>
        ))}
      </View>
      {rows.map((row, index) => (
        <View key={index} style={styles.gridRow}>
          {row.map((date, column) => {
            if (!date) return <View key={column} style={styles.cell} />;
            const iso = date.toString();
            const kind = dayKindOn(iso, state.kinds, state.week);
            const set = iso in state.kinds;
            const isToday = Temporal.PlainDate.compare(date, today) === 0;
            return (
              <Pressable
                key={column} accessibilityRole="button"
                accessibilityLabel={`${date.month}월 ${date.day}일 ${kind === 'work' ? '출근하는 날' : '쉬는 날'}${set ? '' : ', 요일 기본값'}`}
                onPress={() => {
                  haptic.tap();
                  const next = otherDayKind(kind);
                  setDayKind(iso, next === weekdayKind(isoWeekday(iso), state.week) ? null : next);
                }}
                style={({ pressed }) => [
                  styles.cell,
                  { backgroundColor: set ? colors.accentSoft : 'transparent', opacity: pressed ? 0.6 : 1 },
                  isToday && { borderColor: colors.accent, borderWidth: 1 },
                ]}>
                <Txt variant="small" tone={set ? 'accent' : 'default'} tabular>{date.day}</Txt>
                <Icon
                  name={kind === 'work' ? 'briefcase' : 'coffee'} size={11}
                  color={set ? colors.accentText : colors.textFaint} />
              </Pressable>
            );
          })}
        </View>
      ))}
      <View style={styles.legend}>
        <View style={styles.legendItem}>
          <Icon name="briefcase" size={12} color={colors.textFaint} />
          <Txt variant="caption" tone="faint">출근</Txt>
        </View>
        <View style={styles.legendItem}>
          <Icon name="coffee" size={12} color={colors.textFaint} />
          <Txt variant="caption" tone="faint">쉬는 날</Txt>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { backgroundColor: colors.accentSoft }]} />
          <Txt variant="caption" tone="faint">직접 지정</Txt>
        </View>
      </View>
      {customCount > 0 ? (
        <View style={styles.resetWrap}>
          <Button
            label={`직접 지정 초기화 (${customCount}일)`}
            kind="ghost"
            icon="rotate-ccw"
            onPress={() => {
              const previousKinds = { ...state.kinds };
              dayTypes.set((previous) => ({ ...previous, kinds: {} }));
              showToast('날짜별 직접 지정을 초기화했습니다.', {
                actionLabel: '실행 취소',
                onAction: () => dayTypes.set((previous) => ({ ...previous, kinds: previousKinds })),
              });
            }}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  monthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthCenter: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  todayBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  gridRow: { flexDirection: 'row' },
  weekdayName: { flex: 1, textAlign: 'center', paddingVertical: 4 },
  cell: {
    flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', gap: 1, margin: 2, borderRadius: radius.sm,
  },
  legend: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md, marginTop: space.md,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendSwatch: { width: 10, height: 10, borderRadius: 3 },
  resetWrap: { marginTop: space.sm },
});
