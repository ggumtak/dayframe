import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Chip, Icon, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { ResolutionPicker, ResolutionRow } from '@/features/insights/TodayResolution';
import { TODAY_HABITS_POSITIONS, type TodayHabitsPosition } from '@/features/settings/prefs';
import { TODAY_GROUP_LABELS, TODAY_SORT_LABELS, TODAY_VIEW_LABELS } from '@/features/settings/labels';
import type { TodayGrouping, TodayTimeSlot } from '@/features/tasks/todayList';
import type { Task } from '@/lib/shared';
import { formatDurationMinutes } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

export type TodayView = 'list' | 'timeline' | 'matrix';
export const VIEW_LABELS: Record<TodayView, { label: string; icon: IconName }> = {
  list: { label: TODAY_VIEW_LABELS.list, icon: 'list' },
  timeline: { label: TODAY_VIEW_LABELS.timeline, icon: 'clock' },
  matrix: { label: TODAY_VIEW_LABELS.matrix, icon: 'grid' },
};

export type TodaySort = 'schedule' | 'smart' | 'priority' | 'manual';

const sortLabels: Record<TodaySort, string> = TODAY_SORT_LABELS;

const groupLabels: Record<TodayGrouping, string> = TODAY_GROUP_LABELS;

const habitPositionLabels: Record<TodayHabitsPosition, string> = {
  top: '한 줄 · 위',
  bottom: '한 줄 · 아래',
  list: '할 일 목록',
  hidden: '숨김',
};

const SLOTS: readonly TodayTimeSlot[] = ['all', 'morning', 'afternoon', 'evening'];
export const SLOT_LABELS: Record<TodayTimeSlot, string> = { all: '전체', morning: '오전', afternoon: '오후', evening: '저녁' };

const groupIcons: Record<TodayGrouping, IconName> = { none: 'list', project: 'hash', time: 'clock', priority: 'flag' };
const sortIcons: Record<TodaySort, IconName> = { schedule: 'calendar', smart: 'zap', priority: 'flag', manual: 'menu' };
const habitIcons: Record<TodayHabitsPosition, IconName> = { top: 'arrow-up', bottom: 'arrow-down', list: 'list', hidden: 'eye-off' };

export const isTodayView = (value: string): value is TodayView => value === 'list' || value === 'timeline' || value === 'matrix';
export const isTodaySort = (value: string): value is TodaySort => value in sortLabels;
export const isTodayGrouping = (value: string): value is TodayGrouping => value in groupLabels;

function ChipGroup<T extends string>({ title, options, value, labels, icons, onChange }: {
  title: string; options: readonly T[]; value: T; labels: Record<T, string>; icons: Record<T, IconName>; onChange: (value: T) => void;
}) {
  return (
    <View style={styles.chipGroup}>
      <Txt variant="small" tone="muted">{title}</Txt>
      <View style={styles.chips}>
        {options.map((option) => (
          <Chip
            key={option} icon={icons[option]} label={labels[option]} selected={value === option}
            onPress={() => onChange(option)} />
        ))}
      </View>
    </View>
  );
}

/**
 * Everything of 할 일 that finishing one task does not need, by name (DESIGN.md → 할 일): 하루 한눈에, the other view, 시간대,
 * 검색, 루틴 시작, 오늘 정리, 피드백, 하루의 다짐 정하기 (today's list, while none is shown), 남은 일 내일로 (while open tasks remain on
 * today), 그룹·정렬 (folded), 여러 개 선택, 공유, 설정. Each action closes the sheet first.
 */
export function TodayMenu({
  visible, onClose, view, views, onView, onOverview, slot, slotCounts, onSlot, onRoutine, feedback, onFeedback, grouping, onGrouping, sort, onSort, onResetManualOrder, habitsPosition, onHabitsPosition, hasHabits,
  onSearch, onPlan, deferChoices, onDefer, onSelect, selecting, onShare, dayLabel = '오늘', estimatedMinutes = 0,
  pasteLabel, pasteDetail, onPaste, onSettings, showsResolution = false,
}: {
  /** The day 할 일 shows, as a word (오늘, 내일, 12월 5일), for 공유 and duration summary. */
  dayLabel?: string;
  /** Sum of estimated `duration_minutes` on the shown day; shown quietly when > 0. */
  estimatedMinutes?: number;
  visible: boolean;
  onClose: () => void;
  view: TodayView;
  /** The views to offer: neither the one shown nor the one its own button already opens. */
  views: readonly TodayView[];
  onView: (view: TodayView) => void;
  onOverview?: () => void;
  /** 시간대: which part of the day the list shows. Only the list view has it. */
  slot: TodayTimeSlot;
  slotCounts: Record<TodayTimeSlot, number>;
  onSlot: (slot: TodayTimeSlot) => void;
  /** Opens the routine chooser, while there is a routine to start. */
  onRoutine?: () => void;
  /** The feedback field of the day shown, by the name its line uses. */
  feedback: string;
  onFeedback?: () => void;
  grouping: TodayGrouping;
  onGrouping: (grouping: TodayGrouping) => void;
  sort: TodaySort;
  onSort: (sort: TodaySort) => void;
  /** Resets a saved 직접 정렬 order back to automatic schedule sorting. */
  onResetManualOrder?: () => void;
  habitsPosition: TodayHabitsPosition;
  onHabitsPosition: (position: TodayHabitsPosition) => void;
  hasHabits: boolean;
  onSearch: () => void;
  onPlan: () => void;
  /** 남은 일 내일로: given on today whenever remaining open tasks exist. */
  deferChoices: { label: string; tasks: readonly Task[] }[];
  onDefer: (tasks: readonly Task[]) => void;
  /** 여러 개 선택 / 선택 취소: given in list or matrix view when there is something to select (or while selecting). */
  onSelect?: () => void;
  selecting: boolean;
  onShare: () => void;
  /** Context-aware paste row when items are on the in-app clipboard. */
  pasteLabel?: string;
  pasteDetail?: string;
  onPaste?: () => void;
  onSettings: () => void;
  /** Today's list is in front, where the 하루의 다짐 card appears. */
  showsResolution?: boolean;
}) {
  const { colors } = useTheme();
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [slotsOpen, setSlotsOpen] = useState(false);
  const [choosingScope, setChoosingScope] = useState(false);
  const [pickingResolution, setPickingResolution] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setArrangeOpen(false);
      setSlotsOpen(false);
      setChoosingScope(false);
    }
  }
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const arrangeSummary = grouping === 'none'
    ? sortLabels[sort]
    : `${sortLabels[sort]} · ${groupLabels[grouping]}`;

  return (
    <>
    <Sheet visible={visible} onClose={onClose}>
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
        {estimatedMinutes > 0 ? (
          <View style={[styles.durationBar, { backgroundColor: colors.surfaceMuted }]}>
            <Icon name="clock" size={13} color={colors.textFaint} />
            <Txt variant="small" tone="muted" tabular>
              {`${dayLabel} 예정 ${formatDurationMinutes(estimatedMinutes)}`}
            </Txt>
          </View>
        ) : null}
        {onOverview ? <Row icon="pie-chart" label="하루 한눈에" onPress={run(onOverview)} /> : null}
        {views.map((next) => (
          <Row key={next} icon={VIEW_LABELS[next].icon} label={VIEW_LABELS[next].label} onPress={run(() => onView(next))} />
        ))}
        {view === 'list' ? (
          <>
            <Row icon="sun" label="시간대" detail={slotsOpen ? undefined : SLOT_LABELS[slot]}
              trailing={<Icon name={slotsOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textFaint} />}
              onPress={() => {
                haptic.tap();
                setSlotsOpen((open) => !open);
              }} />
            {slotsOpen ? (
              <View style={[styles.arrange, styles.chips]}>
                {SLOTS.map((next) => (
                  <Chip key={next} label={slotCounts[next] ? SLOT_LABELS[next] + ' ' + slotCounts[next] : SLOT_LABELS[next]}
                    selected={slot === next} style={styles.slot} onPress={run(() => onSlot(next))} />
                ))}
              </View>
            ) : null}
          </>
        ) : null}
        <Row icon="search" label="검색" onPress={run(onSearch)} />
        {onRoutine ? <Row icon="play" label="루틴 시작" onPress={run(onRoutine)} /> : null}
        {onPaste && pasteLabel ? (
          <Row icon="clipboard" label={pasteLabel} detail={pasteDetail} onPress={run(onPaste)} />
        ) : null}
        <Row icon="compass" label="오늘 정리" onPress={run(onPlan)} />
        {onFeedback ? <Row icon="edit-3" label={feedback} onPress={run(onFeedback)} /> : null}
        {showsResolution ? <ResolutionRow onPress={run(() => setPickingResolution(true))} /> : null}
        {deferChoices.length > 1 && !choosingScope ? (
          <Row icon="moon" label="남은 일 내일로" onPress={() => setChoosingScope(true)}
            trailing={<Icon name="chevron-down" size={18} color={colors.textFaint} />} />
        ) : deferChoices.map(choice => (
          <Row key={choice.label} icon="moon" label={choice.label}
            onPress={choice.tasks.length ? run(() => onDefer(choice.tasks)) : undefined} />
        ))}
        {view === 'list' ? (
          <>
            <Row
              icon="sliders" label="그룹·정렬"
              detail={arrangeOpen ? undefined : arrangeSummary}
              trailing={<Icon name={arrangeOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textFaint} />}
              onPress={() => {
                haptic.tap();
                setArrangeOpen((open) => !open);
              }} />
            {arrangeOpen ? (
              <View style={styles.arrange}>
                <ChipGroup
                  title="그룹" options={['none', 'project', 'time', 'priority'] as const} value={grouping}
                  labels={groupLabels} icons={groupIcons} onChange={onGrouping} />
                <ChipGroup
                  title="정렬" options={['schedule', 'smart', 'priority', 'manual'] as const} value={sort}
                  labels={sortLabels} icons={sortIcons} onChange={onSort} />
                {sort === 'manual' && onResetManualOrder ? (
                  <View style={styles.chips}>
                    <Chip icon="rotate-ccw" label="기본 순서로 되돌리기" onPress={run(onResetManualOrder)} />
                  </View>
                ) : null}
                {hasHabits ? (
                  <ChipGroup
                    title="습관" options={TODAY_HABITS_POSITIONS} value={habitsPosition}
                    labels={habitPositionLabels} icons={habitIcons} onChange={onHabitsPosition} />
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}
        {onSelect ? <Row icon="check-square" label={selecting ? '선택 취소' : '여러 개 선택'} onPress={run(onSelect)} /> : null}
        <Row icon="share-2" label={`${dayLabel} 공유`} onPress={run(onShare)} />
        <Row icon="settings" label="설정" onPress={run(onSettings)} />
      </ScrollView>
    </Sheet>
    {pickingResolution ? <ResolutionPicker onExited={() => setPickingResolution(false)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  slot: { minHeight: 48, minWidth: 48 },
  scroll: { flexShrink: 1 },
  durationBar: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, marginBottom: space.xs,
  },
  arrange: { gap: space.md, paddingLeft: 32, paddingBottom: space.md },
  chipGroup: { gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
