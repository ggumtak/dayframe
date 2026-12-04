import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SortableHandle, SortableList, SortScrollContext, useSortScroll } from '@/components/SortableList';
import { Button, Chip, Divider, Header, Icon, IconButton, Loading, Row, safeBack, Screen, SectionCard, Sheet, Txt, useRowBackground } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { canFollow, WAKE } from '@/features/habits/chain';
import { descendantIds } from '@/features/habits/deletePlan';
import { habitLook } from '@/features/habits/display';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { HABIT_TIME_GROUPS, type HabitTimeOfDay, setHabitMeta, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitOrder } from '@/features/habits/habitOrder';
import { habitGroups, habitTimeGroup, type PlacedHabit, placeHabits } from '@/features/habits/layout';
import { syncHabitsInTodayOrder } from '@/features/tasks/todayOrder';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { haptic } from '@/lib/haptics';
import type { Habit } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

function OrderRow({
  entry,
  groupLabel,
  parentName,
  isWake,
  emoji,
  index,
  isLast,
  onMovePress,
}: {
  entry: PlacedHabit<Habit>;
  groupLabel: string;
  parentName?: string;
  isWake: boolean;
  emoji?: string;
  index: number;
  isLast: boolean;
  onMovePress: () => void;
}) {
  const { colors } = useTheme();
  const rowBg = useRowBackground();
  const { habit, parent } = entry;
  const chainMeta = isWake ? '기상 후' : parentName ? `↳ ${parentName} 완료 후` : '';

  return (
    <View
      accessible
      accessibilityLabel={`${habit.name}, ${groupLabel}, ${index + 1}번째`}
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
        <Txt variant="bodyStrong" numberOfLines={1}>{habit.name}</Txt>
        {chainMeta ? <Txt variant="meta" tone="muted" numberOfLines={1}>{chainMeta}</Txt> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${habit.name} 시간대 및 연결 바꾸기`}
        hitSlop={6}
        onPress={() => {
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
      <SortableHandle>
        <View style={styles.handle} accessible accessibilityLabel={`${habit.name} 순서 이동 핸들`}>
          <Icon name="menu" size={18} color={colors.textFaint} />
        </View>
      </SortableHandle>
    </View>
  );
}

/**
 * The owner's own order of habits, grouped by time of day (아침 · 오후 · 저녁 · 언제든).
 * Drag within a group via the ≡ grip (or hold), or tap any row's time badge to move it to another group or chain it.
 * Changes sync immediately to both `habitOrder` and `todayOrder`.
 */
export default function HabitOrder() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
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
  const { groups } = useMemo(() => habitGroups(placed, () => true), [placed]);

  // A held habit locks the ScrollView while it moves (Android would otherwise scroll instead) and scrolls it near the edges.
  const { ref: scrollRef, context: sortScroll, scrollEnabled, onScroll, onLayout, onContentSizeChange } = useSortScroll();

  const saveFullOrder = (fullOrderedIds: string[]) => {
    const shown = new Set(fullOrderedIds);
    const trailing = all.filter((habit) => !shown.has(habit.id)).map((habit) => habit.id);
    habitOrder.set([...fullOrderedIds, ...trailing]);
    todayOrder.set((order) => {
      const next = syncHabitsInTodayOrder(order, fullOrderedIds);
      return sameList(order, next) ? order : next;
    });
  };

  const handleGroupReorder = (groupKey: HabitTimeOfDay, nextEntries: PlacedHabit<Habit>[], moved: PlacedHabit<Habit>) => {
    haptic.light();
    if (moved.parent) {
      const parentIndex = nextEntries.findIndex((entry) => entry.habit.id === moved.parent);
      const movedIndex = nextEntries.findIndex((entry) => entry.habit.id === moved.habit.id);
      const parentDesc = new Set(descendantIds(moved.parent, meta));
      const stillUnderParent = parentIndex !== -1
        && movedIndex > parentIndex
        && nextEntries.slice(parentIndex + 1, movedIndex).every((entry) => parentDesc.has(entry.habit.id));
      if (!stillUnderParent) {
        const parentName = nameById.get(moved.parent) ?? '이전 루틴';
        setHabitMeta(moved.habit.id, { timeOfDay: groupKey, after: undefined });
        showToast(`‘${parentName}’ 연결을 해제하고 순서를 바꿨습니다.`);
      }
    }
    const fullOrderedIds = groups.flatMap((group) =>
      (group.key === groupKey ? nextEntries : group.entries).map((entry) => entry.habit.id),
    );
    saveFullOrder(fullOrderedIds);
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
            onLayout={onLayout}
            onContentSizeChange={onContentSizeChange}
            contentContainerStyle={{
              padding: CARD_INSET,
              paddingTop: space.xs,
              paddingBottom: insets.bottom + space.xxl,
              gap: space.md,
            }}>
            {groups.length ? groups.map((group) => {
              const info = groupInfoOf(group.key);
              return (
                <SectionCard key={group.key} flush title={info.label} titleTone="faint" count={group.entries.length}>
                  <SortableList
                    items={group.entries}
                    keyOf={(entry) => entry.habit.id}
                    onReorder={(next, moved) => handleGroupReorder(group.key, next, moved)}
                    renderItem={(entry, index) => {
                      const infoMeta = meta[entry.habit.id];
                      const isWake = infoMeta?.after === WAKE;
                      const parentId = entry.parent ?? (!isWake ? infoMeta?.after : undefined);
                      return (
                        <OrderRow
                          entry={entry}
                          groupLabel={info.label}
                          parentName={parentId ? nameById.get(parentId) : undefined}
                          isWake={isWake}
                          emoji={habitLook(entry.habit.name, infoMeta).emoji}
                          index={index}
                          isLast={index === group.entries.length - 1}
                          onMovePress={() => setMovingHabit(entry.habit)}
                        />
                      );
                    }}
                  />
                </SectionCard>
              );
            }) : (
              <Txt variant="body" tone="muted" style={{ paddingVertical: space.xl, paddingHorizontal: space.md }}>습관 없음</Txt>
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
