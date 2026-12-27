import { useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SortableHandle, SortableList, SortScrollContext, useSortableRow, useSortScroll } from '@/components/SortableList';
import { Button, Chip, Divider, Header, Icon, IconButton, Loading, Row, safeBack, Screen, SectionCard, Sheet, Txt, useRowBackground } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { type BuiltinDayKind, type CustomDayKind, dayKindLabel, habitApplies, type HabitDays, habitDaysLabel, habitDaysList, isDayKind } from '@/features/dayType/model';
import { dayTypes, useDayKinds } from '@/features/dayType/store';
import { canFollow, WAKE } from '@/features/habits/chain';
import { habitLook } from '@/features/habits/display';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { buildSortableHabitRows, type HabitDragRow, isDraggableHabitRow, resolveHabitDrop } from '@/features/habits/habitDrag';
import { habitPriority } from '@/features/habits/priority';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { HABIT_TIME_GROUPS, type HabitTimeOfDay, setHabitMeta, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitOrder } from '@/features/habits/habitOrder';
import { habitTimeGroup, type PlacedHabit, placeHabits } from '@/features/habits/layout';
import type { HabitKindFilter } from '@/features/habits/schedule';
import { syncHabitsInTodayOrder } from '@/features/tasks/todayOrder';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { haptic } from '@/lib/haptics';
import type { Habit } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

const parseKindFilter = (
  value: string | undefined,
  custom: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): HabitKindFilter =>
  value === 'all' ? 'all' : value && isDayKind(value, custom, hiddenBuiltins) ? value : 'all';

const TO_GROUP_LABEL: Record<HabitTimeOfDay, string> = {
  morning: '아침으로',
  afternoon: '오후로',
  evening: '저녁으로',
  anytime: '‘언제든’으로',
};

function GroupHeaderRow({
  group,
  count,
  isFirst,
  isLast,
}: {
  group: HabitTimeOfDay;
  count: number;
  isFirst: boolean;
  isLast: boolean;
}) {
  const { colors } = useTheme();
  const rowBg = useRowBackground();
  const info = HABIT_TIME_GROUPS.find((item) => item.key === group)!;

  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={count > 0 ? `${info.label}, ${count}개` : `${info.label}, 없음`}
      style={[
        styles.groupHeader,
        {
          backgroundColor: rowBg,
          borderTopColor: colors.border,
          borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
          paddingTop: isFirst ? space.xs : space.md,
          paddingBottom: count === 0 || isLast ? space.sm : space.xs,
        },
      ]}>
      <Icon name={info.icon} size={13} color={colors.textFaint} />
      <Txt variant="eyebrow" tone="faint">{info.label}</Txt>
      <Txt variant="meta" tone="faint" tabular>{count > 0 ? count : '없음'}</Txt>
    </View>
  );
}

function OrderRow({
  entry,
  groupLabel,
  parentName,
  isWake,
  days,
  emoji,
  index,
  isLast,
  onMovePress,
}: {
  entry: PlacedHabit<Habit>;
  groupLabel: string;
  parentName?: string;
  isWake: boolean;
  days?: HabitDays;
  emoji?: string;
  index: number;
  isLast: boolean;
  onMovePress: () => void;
}) {
  const { colors } = useTheme();
  const rowBg = useRowBackground();
  const { width, fontScale } = useWindowDimensions();
  // With large text the time badge would leave the name two letters: it goes under the name.
  const stacked = width / Math.max(1, fontScale) < 280;
  const { pressBlocked } = useSortableRow();
  const { custom: customDayKinds, hiddenBuiltins } = dayTypes.useValue();
  const { habit, parent } = entry;
  const priority = habitPriority(useHabitMetaMap()[habit.id]);
  const chainMeta = isWake ? '기상 후' : parentName ? `↳ ${parentName} 완료 후` : '';
  const dayMeta = habitDaysList(days).length > 0 ? habitDaysLabel(days, customDayKinds, hiddenBuiltins) : '';
  const subMeta = [chainMeta, dayMeta].filter(Boolean).join(' · ');

  const badge = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${habit.name} 시간대 및 연결 바꾸기`}
      hitSlop={6}
      onPress={() => {
        if (pressBlocked()) return;
        haptic.tap();
        onMovePress();
      }}
      style={({ pressed }) => [
        styles.groupBadge,
        {
          borderColor: colors.border,
          backgroundColor: pressed ? colors.border : colors.surfaceMuted,
        },
      ]}>
      <Txt variant="metaStrong" tone="muted">{groupLabel}</Txt>
      <Icon name="chevron-down" size={12} color={colors.textFaint} />
    </Pressable>
  );

  return (
    <View
      accessible
      accessibilityLabel={taskA11yLabel(`${habit.name}, ${groupLabel}, ${index + 1}번째`, priority)}
      style={[
        styles.row,
        {
          backgroundColor: rowBg,
          paddingLeft: parent ? space.lg + space.md : space.lg,
          borderBottomColor: colors.border,
          borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
        },
      ]}>
      <HabitAvatar name={habit.name} emoji={emoji} size={32} />
      <View style={styles.rowBody}>
        <Txt variant="bodyStrong" numberOfLines={stacked ? 2 : 1}><PriorityMark priority={priority} />{habit.name}</Txt>
        {subMeta ? <Txt variant="meta" tone="muted" numberOfLines={1}>{subMeta}</Txt> : null}
        {stacked ? <View style={{ alignItems: 'flex-start' }}>{badge}</View> : null}
      </View>
      {stacked ? null : badge}
      <SortableHandle>
        <View style={styles.handle} accessible accessibilityLabel={`${habit.name} 끌어서 순서 바꾸기`}>
          <Icon name="menu" size={18} color={colors.textFaint} />
        </View>
      </SortableHandle>
    </View>
  );
}

/**
 * The owner's own order of habits, filterable by day kind (전체 · 출근하는 날 · 쉬는 날) and unified across time groups
 * (아침 · 오후 · 저녁 · 언제든) so habits can be dragged straight across groups via the ≡ grip or hold, or edited via
 * each row's time badge. Changes sync immediately to both `habitOrder` and `todayOrder` while preserving hidden habits.
 */
export default function HabitOrder() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const dayTypeState = dayTypes.useValue();
  const dayKinds = useDayKinds();
  const [rawKindFilter, setKindFilter] = useState<HabitKindFilter>(
    () => parseKindFilter(kind, dayTypes.get().custom, dayTypes.get().hiddenBuiltins),
  );
  const kindFilter: HabitKindFilter = rawKindFilter === 'all'
    || isDayKind(rawKindFilter, dayTypeState.custom, dayTypeState.hiddenBuiltins)
    ? rawKindFilter
    : 'all';
  const { data, isLoading } = useHabits();
  const meta = useHabitMetaMap();
  const [movingHabit, setMovingHabit] = useState<Habit | null>(null);

  const all = useMemo(() => data ?? [], [data]);
  const live = useMemo(() => all.filter((habit) => !habit.archived_at), [all]);
  const knownIds = useMemo(() => new Set(all.map((habit) => habit.id)), [all]);
  const nameById = useMemo(() => new Map(all.map((habit) => [habit.id, habit.name])), [all]);

  const placed = useMemo(
    () => placeHabits(live, (id) => meta[id], knownIds),
    [live, meta, knownIds],
  );
  const shown = useCallback(
    (habit: Habit) => kindFilter === 'all' || habitApplies(meta[habit.id]?.days, kindFilter),
    [kindFilter, meta],
  );
  const { rows } = useMemo(
    () => buildSortableHabitRows(placed, shown, { showAllGroups: true }),
    [placed, shown],
  );
  const visibleHabitIds = useMemo(
    () => rows.filter(isDraggableHabitRow).map((row) => row.entry.habit.id),
    [rows],
  );
  const { groupCounts, indexInGroup } = useMemo(() => {
    const counts: Record<HabitTimeOfDay, number> = { morning: 0, afternoon: 0, evening: 0, anytime: 0 };
    const pos = new Map<string, number>();
    for (const row of rows) {
      if (row.kind !== 'habit') continue;
      const group = row.entry.group;
      pos.set(row.key, counts[group]);
      counts[group] += 1;
    }
    return { groupCounts: counts, indexInGroup: pos };
  }, [rows]);

  // A held habit locks the ScrollView while it moves (Android would otherwise scroll instead) and scrolls it near the edges.
  const { ref: scrollRef, context: sortScroll, scrollEnabled, onScroll, onScrollBeginDrag, onLayout, onContentSizeChange } = useSortScroll();

  const saveFullOrder = (orderedIds: string[]) => {
    const included = new Set(orderedIds);
    const trailing = all.filter((habit) => !included.has(habit.id)).map((habit) => habit.id);
    habitOrder.set([...orderedIds, ...trailing]);
    todayOrder.set((order) => {
      const next = syncHabitsInTodayOrder(order, orderedIds);
      return sameList(order, next) ? order : next;
    });
  };

  const handleReorder = (nextRows: HabitDragRow<Habit>[], moved: HabitDragRow<Habit>) => {
    const prevHabitOrder = habitOrder.get();
    const prevTodayOrder = todayOrder.get();
    const allLiveIds = placed.map((entry) => entry.habit.id);
    const plan = resolveHabitDrop(nextRows, moved, meta, visibleHabitIds, prevHabitOrder, allLiveIds);
    if (!plan) return;

    haptic.light();
    if (plan.nextMetaPatch) {
      setHabitMeta(plan.habitId, plan.nextMetaPatch);
    }
    saveFullOrder(plan.nextOrder);

    if (plan.groupChanged || plan.brokeChain) {
      const habitName = nameById.get(plan.habitId) ?? '';
      const toGroup = TO_GROUP_LABEL[plan.targetGroup];
      const undo = () => {
        haptic.light();
        setHabitMeta(plan.habitId, {
          timeOfDay: plan.previousTimeOfDay,
          after: plan.previousAfter,
        });
        habitOrder.set(prevHabitOrder);
        todayOrder.set(prevTodayOrder);
      };

      let message: string;
      if (plan.groupChanged && plan.brokeChain) {
        if (plan.previousAfter === WAKE) {
          message = `‘${habitName}’ 기상 후 연결을 해제하고 ${toGroup} 옮겼어요.`;
        } else {
          const parentName = plan.previousAfter ? nameById.get(plan.previousAfter) : undefined;
          message = parentName
            ? `‘${habitName}’의 ‘${parentName}’ 연결을 해제하고 ${toGroup} 옮겼어요.`
            : `‘${habitName}’ ${toGroup} 옮겼어요.`;
        }
      } else if (plan.groupChanged) {
        message = `‘${habitName}’ ${toGroup} 옮겼어요.`;
      } else {
        const parentName = plan.previousAfter ? (nameById.get(plan.previousAfter) ?? '이전 루틴') : '이전 루틴';
        message = `‘${parentName}’ 연결을 해제하고 순서를 바꿨어요.`;
      }
      showToast(message, { actionLabel: '실행 취소', onAction: undo });
    }
  };

  const groupInfoOf = (key: HabitTimeOfDay) => HABIT_TIME_GROUPS.find((item) => item.key === key)!;
  const movingMeta = movingHabit ? meta[movingHabit.id] : undefined;
  const movingGroup: HabitTimeOfDay = movingHabit
    ? habitTimeGroup(movingHabit.id, (id) => meta[id], knownIds)
    : 'anytime';

  const chainCandidates = useMemo(() => {
    if (!movingHabit) return [];
    const eligible = placed
      .map((entry) => entry.habit)
      .filter((candidate) => candidate.id !== movingHabit.id && canFollow(movingHabit.id, candidate.id, meta));
    return HABIT_TIME_GROUPS
      .map((group) => ({
        ...group,
        items: eligible.filter((candidate) => habitTimeGroup(candidate.id, (id) => meta[id], knownIds) === group.key),
      }))
      .filter((group) => group.items.length > 0);
  }, [movingHabit, placed, meta, knownIds]);

  const emptyMessage = live.length === 0 || kindFilter === 'all'
    ? '습관이 없어요.'
    : `${dayKindLabel(kindFilter, dayTypeState.custom)} 습관이 없어요.`;

  return (
    <Screen>
      <Header title="습관 순서" left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      {isLoading ? <Loading /> : (
        <SortScrollContext.Provider value={sortScroll}>
          <ScrollView
            ref={scrollRef}
            scrollEventThrottle={16}
            scrollEnabled={scrollEnabled}
            onScroll={onScroll}
            onScrollBeginDrag={onScrollBeginDrag}
            onLayout={onLayout}
            onContentSizeChange={onContentSizeChange}
            contentContainerStyle={{
              padding: CARD_INSET,
              paddingTop: space.xs,
              paddingBottom: insets.bottom + space.xxl,
              gap: space.md,
            }}>
            <View style={styles.kindFilter} accessibilityRole="tablist">
              <Chip
                label="전체"
                selected={kindFilter === 'all'}
                accessibilityLabel="모든 습관 보기"
                onPress={() => setKindFilter('all')}
              />
              {dayKinds.map((opt) => (
                <Chip
                  key={opt.id}
                  label={opt.label}
                  selected={kindFilter === opt.id}
                  accessibilityLabel={`${opt.label} 습관 보기`}
                  onPress={() => setKindFilter(opt.id)}
                />
              ))}
            </View>
            {visibleHabitIds.length > 0 ? (
              <SectionCard flush>
                <SortableList
                  items={rows}
                  keyOf={(row) => row.key}
                  canDragItem={isDraggableHabitRow}
                  onReorder={handleReorder}
                  renderItem={(row, index) => {
                    if (row.kind === 'header') {
                      return (
                        <GroupHeaderRow
                          group={row.group}
                          count={groupCounts[row.group]}
                          isFirst={index === 0}
                          isLast={index === rows.length - 1}
                        />
                      );
                    }
                    const { entry } = row;
                    const info = groupInfoOf(entry.group);
                    const infoMeta = meta[entry.habit.id];
                    const isWake = infoMeta?.after === WAKE;
                    const parentId = entry.parent ?? (!isWake ? infoMeta?.after : undefined);
                    const nextRow = rows[index + 1];
                    const isLastInGroup = !nextRow || nextRow.kind === 'header';
                    return (
                      <OrderRow
                        entry={entry}
                        groupLabel={info.label}
                        parentName={parentId ? nameById.get(parentId) : undefined}
                        isWake={isWake}
                        days={infoMeta?.days}
                        emoji={habitLook(entry.habit.name, infoMeta).emoji}
                        index={indexInGroup.get(row.key) ?? 0}
                        isLast={isLastInGroup}
                        onMovePress={() => setMovingHabit(entry.habit)}
                      />
                    );
                  }}
                />
              </SectionCard>
            ) : (
              <Txt variant="body" tone="muted" style={{ paddingVertical: space.xl, paddingHorizontal: space.md }}>{emptyMessage}</Txt>
            )}
          </ScrollView>
        </SortScrollContext.Provider>
      )}

      <Sheet visible={!!movingHabit} onClose={() => setMovingHabit(null)} title={movingHabit?.name}>
        {movingHabit ? (
          <View style={{ gap: space.md }}>
            <View style={{ gap: space.sm }}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">시간대 옮기기</Txt>
              <View style={styles.chipRow}>
                {HABIT_TIME_GROUPS.map((group) => (
                  <Chip
                    key={group.key}
                    icon={group.icon}
                    label={group.label}
                    selected={!movingMeta?.after && movingGroup === group.key}
                    onPress={() => {
                      haptic.tap();
                      setHabitMeta(movingHabit.id, { timeOfDay: group.key, after: undefined });
                      setMovingHabit(null);
                    }}
                  />
                ))}
              </View>
            </View>
            <Divider />
            <View style={{ gap: space.xs }}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">이어서 시작</Txt>
              <ScrollView style={{ maxHeight: 280 }}>
                <Row
                  icon="slash"
                  label="연결 없음"
                  detail="시간대만 사용"
                  trailing={!movingMeta?.after ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    haptic.tap();
                    setHabitMeta(movingHabit.id, { timeOfDay: movingGroup, after: undefined });
                    setMovingHabit(null);
                  }}
                />
                <Row
                  icon="zap"
                  label="기상 후"
                  detail="아침"
                  trailing={movingMeta?.after === WAKE ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    haptic.tap();
                    setHabitMeta(movingHabit.id, {
                      timeOfDay: 'morning',
                      after: movingMeta?.after === WAKE ? undefined : WAKE,
                    });
                    setMovingHabit(null);
                  }}
                />
                {chainCandidates.map((group) => (
                  <View key={group.key}>
                    <Txt variant="eyebrow" tone="faint" style={styles.sheetGroupHead}>{group.label}</Txt>
                    {group.items.map((candidate) => {
                      const selected = movingMeta?.after === candidate.id;
                      const candidateGroup = habitTimeGroup(candidate.id, (id) => meta[id], knownIds);
                      return (
                        <Row
                          key={candidate.id}
                          label={candidate.name}
                          leading={<HabitAvatar name={candidate.name} emoji={habitLook(candidate.name, meta[candidate.id]).emoji} size={28} />}
                          trailing={selected ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                          onPress={() => {
                            haptic.tap();
                            setHabitMeta(movingHabit.id, {
                              timeOfDay: candidateGroup,
                              after: selected ? undefined : candidate.id,
                            });
                            setMovingHabit(null);
                          }}
                        />
                      );
                    })}
                  </View>
                ))}
              </ScrollView>
            </View>
            <Button label="닫기" kind="ghost" onPress={() => setMovingHabit(null)} />
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  kindFilter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.lg,
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingRight: space.xs,
    paddingVertical: space.xs,
  },
  rowBody: { flex: 1, gap: 2, minWidth: 0 },
  groupBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  handle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  sheetGroupHead: { paddingTop: space.sm, paddingBottom: 2 },
});
