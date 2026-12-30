import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, type IconName, Segmented, Sheet, Txt } from '@/components/ui';
import { TODAY_GROUP_LABELS, TODAY_SORT_LABELS, TODAY_VIEW_LABELS } from '@/features/settings/labels';
import type { TodayGrouping, TodayTimeSlot } from '@/features/tasks/todayList';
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

const SLOTS: readonly TodayTimeSlot[] = ['all', 'morning', 'afternoon', 'evening'];
export const SLOT_LABELS: Record<TodayTimeSlot, string> = { all: '전체', morning: '오전', afternoon: '오후', evening: '저녁' };

const SORTS = ['schedule', 'smart', 'priority', 'manual'] as const;
const GROUPS = ['none', 'project', 'time', 'priority'] as const;

export const isTodayView = (value: string): value is TodayView => value === 'list' || value === 'timeline' || value === 'matrix';
export const isTodaySort = (value: string): value is TodaySort => value in sortLabels;
export const isTodayGrouping = (value: string): value is TodayGrouping => value in groupLabels;

/** What each view looks like, small: three rows, a timetable, four squares. */
function ViewPicture({ view, color }: { view: TodayView; color: string }) {
  const solid = { backgroundColor: color }, open = { borderColor: color, borderWidth: 1.5 };
  if (view === 'list') return (
    <View style={styles.picture}>
      {[25, 18, 22].map(width => (
        <View key={width} style={styles.pictureRow}>
          <View style={[styles.pictureBox, open]} /><View style={[styles.pictureLine, solid, { width }]} />
        </View>
      ))}
    </View>
  );
  if (view === 'timeline') return (
    <View style={[styles.picture, styles.pictureDay]}>
      <View style={[styles.pictureAxis, solid]} />
      <View style={styles.pictureBlocks}>
        <View style={[styles.pictureBlock, solid, { height: 8 }]} /><View style={[styles.pictureBlock, open, { height: 14 }]} />
      </View>
    </View>
  );
  return (
    <View style={[styles.picture, styles.pictureGrid]}>
      {[0, 1, 2, 3].map(cell => <View key={cell} style={[styles.pictureCell, cell ? open : solid]} />)}
    </View>
  );
}

type Choice = 'slot' | 'sort' | 'group';

/**
 * ⋯ of 할 일 answers one question: how does this list look (DESIGN.md → ⋯). The views, then 시간대 · 정렬 · 그룹 with
 * what each is set to (one unfolds at a time), then 여러 개 선택 and 공유. What concerns the day itself is behind 하루 한눈에,
 * 검색 and 설정 are in the drawer, and what is true only for a while is a line on the tab for that while.
 */
export function TodayMenu({
  visible, onClose, view, views, onView, slot, slotCounts, onSlot, grouping, onGrouping, sort, onSort, onResetManualOrder,
  onRoutine, onSelect, selecting, onShare, dayLabel = '오늘',
}: {
  /** The day 할 일 shows, as a word (오늘, 내일, 12월 5일), for 공유. */
  dayLabel?: string;
  visible: boolean;
  onClose: () => void;
  view: TodayView;
  /** Every view of this screen, the one shown included. */
  views: readonly TodayView[];
  onView: (view: TodayView) => void;
  /** 시간대: which part of the day the list shows. Only the list view has it. */
  slot: TodayTimeSlot;
  slotCounts: Record<TodayTimeSlot, number>;
  onSlot: (slot: TodayTimeSlot) => void;
  grouping: TodayGrouping;
  onGrouping: (grouping: TodayGrouping) => void;
  sort: TodaySort;
  onSort: (sort: TodaySort) => void;
  /** Resets a saved 직접 정렬 order back to automatic schedule sorting. */
  onResetManualOrder?: () => void;
  /** 루틴 시작, only where its own place on the tab (beside 차례로 시작) is not shown. */
  onRoutine?: () => void;
  /** 여러 개 선택 / 선택 취소: given in list or matrix view when there is something to select (or while selecting). */
  onSelect?: () => void;
  selecting: boolean;
  onShare: () => void;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stack = width / fontScale < 300;
  const [open, setOpen] = useState<Choice | null>(null);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setOpen(null);
  }
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const choices: { id: Choice; label: string; value: string; changed: boolean }[] = [
    { id: 'slot', label: '시간대', value: SLOT_LABELS[slot], changed: slot !== 'all' },
    { id: 'sort', label: '정렬', value: sortLabels[sort], changed: sort !== 'schedule' },
    { id: 'group', label: '그룹', value: groupLabels[grouping], changed: grouping !== 'none' },
  ];
  const actions: { icon: IconName; label: string; onPress: () => void }[] = [
    ...(onRoutine ? [{ icon: 'play' as const, label: '루틴 시작', onPress: onRoutine }] : []),
    ...(onSelect ? [{ icon: 'check-square' as const, label: selecting ? '선택 취소' : '여러 개 선택', onPress: onSelect }] : []),
    { icon: 'share-2', label: `${dayLabel} 공유`, onPress: onShare },
  ];

  return (
    <Sheet visible={visible} onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={[styles.tiles, stack && styles.stack]} accessibilityRole="radiogroup" accessibilityLabel="보기">
          {views.map((next) => {
            const on = next === view;
            return (
              <Pressable key={next} accessibilityRole="radio" accessibilityLabel={VIEW_LABELS[next].label} aria-checked={on}
                onPress={run(() => { if (!on) onView(next); })}
                style={({ pressed }) => [styles.view, stack ? styles.viewRow : styles.tile, {
                  backgroundColor: on ? colors.accentSoft : colors.surfaceMuted, borderColor: on ? colors.accent : 'transparent',
                }, pressed && styles.pressed]}>
                <ViewPicture view={next} color={on ? colors.accentText : colors.textMuted} />
                <Txt variant="smallStrong" tone={on ? 'accent' : undefined}>{VIEW_LABELS[next].label}</Txt>
              </Pressable>
            );
          })}
        </View>
        {view === 'list' ? (
          <>
            <View style={[styles.tiles, stack && styles.stack]}>
              {choices.map(({ id, label, value, changed }) => (
                <Pressable key={id} accessibilityRole="button" accessibilityLabel={`${label}, ${value}`} aria-expanded={open === id}
                  onPress={() => {
                    haptic.tap();
                    setOpen(open === id ? null : id);
                  }}
                  style={({ pressed }) => [styles.value, !stack && styles.tile, {
                    backgroundColor: colors.surfaceMuted, borderColor: open === id ? colors.accent : 'transparent',
                  }, pressed && styles.pressed]}>
                  <View style={styles.valueLabel}>
                    <Txt variant="small" tone="muted">{label}</Txt>
                    <Icon name={open === id ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
                  </View>
                  <Txt variant="smallStrong" tone={changed ? 'accent' : undefined}>{value}</Txt>
                </Pressable>
              ))}
            </View>
            {open === 'slot' ? (
              <Segmented tall wrap={stack} value={slot} onChange={(next) => run(() => onSlot(next))()}
                options={SLOTS.map(value => ({ value, label: slotCounts[value] ? SLOT_LABELS[value] + ' ' + slotCounts[value] : SLOT_LABELS[value] }))} />
            ) : open === 'sort' ? (
              <>
                <Segmented tall wrap={stack} value={sort} onChange={onSort} options={SORTS.map(value => ({ value, label: sortLabels[value] }))} />
                {sort === 'manual' && onResetManualOrder ? (
                  <Action icon="rotate-ccw" label="기본 순서로 되돌리기" onPress={run(onResetManualOrder)} />
                ) : null}
              </>
            ) : open === 'group' ? (
              <Segmented tall wrap={stack} value={grouping} onChange={onGrouping} options={GROUPS.map(value => ({ value, label: groupLabels[value] }))} />
            ) : null}
          </>
        ) : null}
        <View style={[styles.actions, stack && styles.stack]}>
          {actions.map(action => <Action key={action.label} {...action} onPress={run(action.onPress)} grow={!stack} equal={actions.length < 3} />)}
        </View>
      </ScrollView>
    </Sheet>
  );
}

function Action({ icon, label, onPress, grow, equal }: {
  icon: IconName; label: string; onPress: () => void; grow?: boolean;
  /** Two of them share the line in halves. Three take the room their words need. */
  equal?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.action, grow ? equal ? styles.tile : styles.actionGrow : styles.actionLine, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={18} color={colors.textMuted} />
      <Txt variant="smallStrong" style={styles.shrink}>{label}</Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { flexShrink: 1 },
  body: { gap: space.sm },
  tiles: { flexDirection: 'row', gap: space.sm },
  stack: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  tile: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  pressed: { opacity: 0.65 },
  view: { alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 88, borderRadius: radius.card, borderWidth: 1 },
  viewRow: { flexDirection: 'row', justifyContent: 'flex-start', gap: space.lg, minHeight: 64, paddingHorizontal: space.lg },
  value: { justifyContent: 'center', gap: 4, minHeight: 64, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.card, borderWidth: 1 },
  valueLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
  action: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.sm, borderRadius: radius.md },
  actionGrow: { flexGrow: 1 },
  actionLine: { justifyContent: 'flex-start', paddingHorizontal: space.lg },
  picture: { width: 40, height: 28, justifyContent: 'space-between' },
  pictureRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  pictureBox: { width: 7, height: 7, borderRadius: 2 },
  pictureLine: { height: 3, borderRadius: 2 },
  pictureDay: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  pictureAxis: { width: 1.5, borderRadius: 1 },
  pictureBlocks: { flex: 1, justifyContent: 'space-between' },
  pictureBlock: { borderRadius: 3 },
  pictureGrid: { flexDirection: 'row', flexWrap: 'wrap', width: 30, marginHorizontal: 5, gap: 3 },
  pictureCell: { width: 13, height: 12, borderRadius: 3 },
});
