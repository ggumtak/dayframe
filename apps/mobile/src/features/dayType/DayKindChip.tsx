import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';

import { Divider, Icon, Row, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { showToast } from '@/lib/toast';
import { useTheme } from '@/theme';

import {
  allDayKinds,
  type DayKind,
  dayKindLabel,
  dayKindOption,
  isoWeekday,
  weekdayKind,
} from './model';
import { dayTypes, setDayKind, useDayKind } from './store';

/** Applies `next` to `isoDate` and shows an undoable toast naming the date and chosen category. */
export function applyDayKindWithUndo(isoDate: string, next: DayKind, dayLabel = '오늘'): void {
  const state = dayTypes.get();
  const before = state.kinds[isoDate] ?? null;
  const usual = weekdayKind(isoWeekday(isoDate), state.week, state.custom, state.hiddenBuiltins);
  setDayKind(isoDate, next === usual ? null : next);
  const label = dayKindLabel(next, state.custom, state.hiddenBuiltins);
  showToast(`${dayLabel}${josa(dayLabel, '을/를')} ${label}${josa(label, '으로/로')} 정했어요.`, {
    actionLabel: '실행 취소',
    onAction: () => setDayKind(isoDate, before),
  });
}

/**
 * Day-kind button beside the date in 할 일 and 습관 headers: tapping opens the category picker (where the owner
 * switches the day or opens 날짜별 하루 유형 / 하루 유형 관리); long press jumps directly to the month calendar.
 */
export function DayKindChip({ kind, dayLabel, compact = false, iconOnly = false, onToggle, onLongPress }: {
  kind: DayKind;
  /** Built-in kinds show icon only when compact; custom kinds keep a short label so shifts stay readable. */
  compact?: boolean;
  /** At the smallest app-bar widths, the accessibility label still announces custom kinds. */
  iconOnly?: boolean;
  /** The date it is for, as said aloud: 오늘, 내일, 12월 5일. */
  dayLabel: string;
  onToggle: () => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const { custom, hiddenBuiltins } = dayTypes.useValue();
  const activeKinds = allDayKinds(custom, hiddenBuiltins);
  if (activeKinds.length === 0 || !kind) return null;
  const option = dayKindOption(kind, custom, hiddenBuiltins);
  const showText = !iconOnly && (!compact || !option.builtin);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${dayLabel}${josa(dayLabel, '은/는')} ${option.label}`}
      hitSlop={10} onPress={onToggle} onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.chip, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={option.icon} size={12} color={colors.textMuted} />
      {showText ? (
        <Txt variant="small" tone="muted" numberOfLines={1} style={[styles.label, compact && styles.compactLabel]}>
          {option.shortLabel}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** Quick picker sheet opened when tapping the day-kind button in 할 일 or 습관 headers. */
export function DayKindPickerSheet({
  visible,
  isoDate,
  dayLabel,
  onClose,
  onOpenCalendar,
  onOpenManage,
}: {
  visible: boolean;
  isoDate: string;
  dayLabel: string;
  onClose: () => void;
  onOpenCalendar?: () => void;
  onOpenManage?: () => void;
}) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const state = dayTypes.useValue();
  const current = useDayKind(isoDate);
  const options = visible ? allDayKinds(state.custom, state.hiddenBuiltins) : [];
  return (
    <Sheet visible={visible} onClose={onClose} title={`${dayLabel} 하루 유형`}>
      {visible ? (
        <>
          <ScrollView style={{ maxHeight: Math.min(360, Math.round(windowHeight * 0.5)) }}>
            {options.length ? options.map((opt) => {
              const selected = opt.id === current;
              return (
                <Row
                  key={opt.id}
                  icon={opt.icon}
                  label={opt.label}
                  trailing={selected ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    haptic.tap();
                    onClose();
                    if (!selected) applyDayKindWithUndo(isoDate, opt.id, dayLabel);
                  }}
                />
              );
            }) : (
              <Txt variant="small" tone="muted" style={{ paddingVertical: 12 }}>
                등록된 하루 유형이 없어요. 아래에서 유형을 추가해 보세요.
              </Txt>
            )}
          </ScrollView>
          {onOpenCalendar || onOpenManage ? <Divider /> : null}
          {onOpenCalendar ? (
            <Row
              icon="calendar"
              label="날짜별 하루 유형"
              onPress={() => {
                onClose();
                onOpenCalendar();
              }}
            />
          ) : null}
          {onOpenManage ? (
            <Row
              icon="tag"
              label="하루 유형 관리"
              onPress={() => {
                onClose();
                onOpenManage();
              }}
            />
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

/**
 * The kind of `isoDate` and a tap handler that opens the category picker sheet (so switching categories,
 * opening the month calendar, and adding/deleting custom categories are always one tap away).
 */
export function useDayKindToggle(isoDate: string, _dayLabel = '오늘'): [DayKind, () => void, boolean, () => void] {
  const kind = useDayKind(isoDate);
  const [pickerOpen, setPickerOpen] = useState(false);
  const toggle = () => {
    haptic.tap();
    setPickerOpen(true);
  };
  return [kind, toggle, pickerOpen, () => setPickerOpen(false)];
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, minHeight: 28, borderRadius: 14 },
  label: { fontWeight: '600' },
  compactLabel: { maxWidth: 52 },
});
