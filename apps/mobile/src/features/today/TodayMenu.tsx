import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Chip, Icon, type IconName, Row, Segmented, Sheet, Txt } from '@/components/ui';
import { TODAY_HABITS_POSITIONS, type TodayHabitsPosition } from '@/features/settings/prefs';
import type { TodayGrouping } from '@/features/tasks/todayList';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

export type TodayView = 'list' | 'timeline' | 'matrix';
export type TodaySort = 'schedule' | 'smart' | 'priority' | 'manual';

export const sortLabels: Record<TodaySort, string> = {
  schedule: '일정순',
  smart: '추천순',
  priority: '우선순위순',
  manual: '직접 정렬',
};

export const groupLabels: Record<TodayGrouping, string> = {
  none: '그룹 없음',
  project: '목록별',
  time: '시간대별',
  priority: '우선순위별',
};

const habitPositionLabels: Record<TodayHabitsPosition, string> = {
  top: '위',
  bottom: '아래',
  hidden: '숨김',
};

const groupIcons: Record<TodayGrouping, IconName> = { none: 'list', project: 'hash', time: 'clock', priority: 'flag' };
const sortIcons: Record<TodaySort, IconName> = { schedule: 'calendar', smart: 'zap', priority: 'flag', manual: 'menu' };
const habitIcons: Record<TodayHabitsPosition, IconName> = { top: 'arrow-up', bottom: 'arrow-down', hidden: 'eye-off' };

export const isTodayView = (value: string): value is TodayView => value === 'list' || value === 'timeline' || value === 'matrix';
export const isTodaySort = (value: string): value is TodaySort => value in sortLabels;
export const isTodayGrouping = (value: string): value is TodayGrouping => value in groupLabels;

function ChipGroup<T extends string>({ title, options, value, labels, icons, onChange }: {
  title: string; options: readonly T[]; value: T; labels: Record<T, string>; icons: Record<T, IconName>; onChange: (value: T) => void;
}) {
  return (
    <View style={styles.chipGroup}>
      <Txt variant="caption" tone="muted">{title}</Txt>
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
 * Every secondary action of 오늘 behind the one header button (DESIGN.md rule 18): 보기, 검색, 하루 계획, AI 비서,
 * 남은 일 내일로 (evenings), 그룹·정렬 (folded), 여러 개 선택, 오늘 공유, 설정. Each action closes the sheet first.
 */
export function TodayMenu({
  visible, onClose, view, views, onView, grouping, onGrouping, sort, onSort, habitsPosition, onHabitsPosition, hasHabits,
  onSearch, onPlan, onAi, onDefer, onSelect, selecting, onShare, onSettings,
}: {
  visible: boolean;
  onClose: () => void;
  view: TodayView;
  views: readonly TodayView[];
  onView: (view: TodayView) => void;
  grouping: TodayGrouping;
  onGrouping: (grouping: TodayGrouping) => void;
  sort: TodaySort;
  onSort: (sort: TodaySort) => void;
  habitsPosition: TodayHabitsPosition;
  onHabitsPosition: (position: TodayHabitsPosition) => void;
  hasHabits: boolean;
  onSearch: () => void;
  onPlan: () => void;
  onAi: () => void;
  /** 남은 일 내일로: only given in the evening while something is open. */
  onDefer?: () => void;
  /** 여러 개 선택 / 선택 취소: only given in the list view with something to select. */
  onSelect?: () => void;
  selecting: boolean;
  onShare: () => void;
  onSettings: () => void;
}) {
  const { colors } = useTheme();
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const viewLabels: Record<TodayView, { label: string; icon: IconName }> = {
    list: { label: '목록', icon: 'list' },
    timeline: { label: '타임라인', icon: 'clock' },
    matrix: { label: '매트릭스', icon: 'grid' },
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.view}>
          <Segmented<TodayView>
            value={view}
            onChange={(next) => {
              onView(next);
              onClose();
            }}
            options={views.map((value) => ({ value, ...viewLabels[value] }))} />
        </View>
        <Row icon="search" label="검색" onPress={run(onSearch)} />
        <Row icon="compass" label="하루 계획" onPress={run(onPlan)} />
        <Row leading={<AiIcon size={20} color={colors.textMuted} />} label="AI 비서" onPress={run(onAi)} />
        {onDefer ? <Row icon="moon" label="남은 일 내일로" onPress={run(onDefer)} /> : null}
        {view === 'list' ? (
          <>
            <Row
              icon="sliders" label="그룹·정렬"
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
        <Row icon="share-2" label="오늘 공유" onPress={run(onShare)} />
        <Row icon="settings" label="설정" onPress={run(onSettings)} />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexShrink: 1 },
  view: { marginBottom: space.sm },
  arrange: { gap: space.md, paddingLeft: 32, paddingBottom: space.md },
  chipGroup: { gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
