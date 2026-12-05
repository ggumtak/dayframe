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
  otherDayKind,
  weekdayKind,
} from './model';
import { dayTypes, setDayKind, useDayKind } from './store';

/** Applies `next` to `isoDate` and shows an undoable toast naming the date and chosen category. */
export function applyDayKindWithUndo(isoDate: string, next: DayKind, dayLabel = '오늘'): void {
  const state = dayTypes.get();
  const before = state.kinds[isoDate] ?? null;
  const usual = weekdayKind(isoWeekday(isoDate), state.week, state.custom);
  setDayKind(isoDate, next === usual ? null : next);
  const label = dayKindLabel(next, state.custom);
  showToast(`${dayLabel}${josa(dayLabel, '을/를')} ${label}${josa(label, '으로/로')} 했어요.`, {
    actionLabel: '실행 취소',
    onAction: () => setDayKind(isoDate, before),
  });
}

/**
 * Day-kind chip beside the date in 할 일 and 습관 headers: with built-in 출근/쉬는 날 only, a tap flips the day;
 * when custom categories exist (e.g. 짱 · 주간 · 비번), a tap opens the quick category picker. Long press always opens
 * the month calendar.
 */
export function DayKindChip({ kind, dayLabel, compact = false, onToggle, onLongPress }: {
  kind: DayKind;
  /** Built-in kinds show icon only when compact; custom kinds keep a short label so shifts stay readable. */
  compact?: boolean;
  /** The date it is for, as said aloud: 오늘, 내일, 12월 5일. */
  dayLabel: string;
  onToggle: () => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const { custom } = dayTypes.useValue();
  const option = dayKindOption(kind, custom);
  const hasCustom = custom.length > 0;
  const showText = !compact || !option.builtin;
  return (
    <Pressable
      accessibilityRole={hasCustom ? 'button' : 'switch'}
      accessibilityState={hasCustom ? undefined : { checked: kind === 'work' }}
      accessibilityLabel={`${dayLabel}${josa(dayLabel, '은/는')} ${option.label}`}
      hitSlop={8} onPress={onToggle} onLongPress={onLongPress} delayLongPress={350}
      style={({ pressed }) => [styles.chip, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={option.icon} size={12} color={colors.textMuted} />
      {showText ? (
        <Txt variant="caption" tone="muted" numberOfLines={1} style={[styles.label, compact && styles.compactLabel]}>
          {option.shortLabel}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** Quick picker sheet opened when tapping DayKindChip while custom categories exist. */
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
  const options = allDayKinds(state.custom);
  return (
    <Sheet visible={visible} onClose={onClose} title={`${dayLabel} 하루 유형`}>
      <ScrollView style={{ maxHeight: Math.min(360, Math.round(windowHeight * 0.5)) }}>
        {options.map((opt) => {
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
        })}
      </ScrollView>
      {onOpenCalendar || onOpenManage ? <Divider /> : null}
      {onOpenCalendar ? (
        <Row
          icon="calendar"
          label="날짜별 달력"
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
    </Sheet>
  );
}

/**
 * The kind of `isoDate` and a tap handler: toggles directly when only 출근/쉬는 날 exist, or opens the category
 * picker sheet when custom categories exist.
 */
export function useDayKindToggle(isoDate: string, dayLabel = '오늘'): [DayKind, () => void, boolean, () => void] {
  const kind = useDayKind(isoDate);
  const { custom } = dayTypes.useValue();
  const [pickerOpen, setPickerOpen] = useState(false);
  const toggle = () => {
    haptic.tap();
    if (custom.length > 0) {
      setPickerOpen(true);
      return;
    }
    const next = otherDayKind(kind);
    applyDayKindWithUndo(isoDate, next, dayLabel);
  };
  return [kind, toggle, pickerOpen, () => setPickerOpen(false)];
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 22, borderRadius: 11 },
  label: { fontWeight: '700' },
  compactLabel: { maxWidth: 44 },
});
