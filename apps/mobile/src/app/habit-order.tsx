import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { SortableList, SortScrollContext, useSortScroll } from '@/components/SortableList';
import { Header, Icon, IconButton, Loading, safeBack, Screen, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { habitOrder } from '@/features/habits/habitOrder';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder } from '@/features/habits/layout';
import { haptic } from '@/lib/haptics';
import type { Habit } from '@/lib/shared';
import { space, useTheme } from '@/theme';

/** The owner's own order of habits: hold a row and move it. Every screen that lists habits follows this order. */
export default function HabitOrder() {
  const { colors } = useTheme();
  const { data, isLoading } = useHabits();
  const meta = useHabitMetaMap();
  // As the 습관 tab lists them (by time group, a habit set to start after another right after it): the order set here
  // decides the rest, within each group and among habits after the same one.
  const habits = useMemo(
    () => habitDisplayOrder((data ?? []).filter((habit) => !habit.archived_at), (id) => meta[id], (data ?? []).map((habit) => habit.id)),
    [data, meta],
  );
  // A held habit locks the ScrollView while it moves (Android would otherwise scroll instead) and scrolls it near the edges.
  const { ref: scrollRef, context: sortScroll, scrollEnabled, onScroll, onLayout, onContentSizeChange } = useSortScroll();

  const reorder = (ordered: Habit[]) => {
    haptic.light();
    // Archived habits keep the places they had, after the ones on screen.
    const shown = new Set(ordered.map((habit) => habit.id));
    habitOrder.set([...ordered.map((habit) => habit.id), ...(data ?? []).filter((h) => !shown.has(h.id)).map((h) => h.id)]);
  };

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
            contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xxl }}>
            {habits.length ? (
              <SortableList
                items={habits} keyOf={(habit) => habit.id} onReorder={reorder}
                renderItem={(habit, index) => (
                  <View
                    accessible accessibilityLabel={`${habit.name}, ${index + 1}번째`}
                    style={[styles.row, { borderBottomColor: colors.border, borderBottomWidth: index === habits.length - 1 ? 0 : StyleSheet.hairlineWidth }]}>
                    <HabitAvatar name={habit.name} emoji={meta[habit.id]?.emoji} size={32} />
                    <Txt variant="body" numberOfLines={1} style={{ flex: 1 }}>{habit.name}</Txt>
                    <Icon name="menu" size={18} color={colors.textFaint} />
                  </View>
                )} />
            ) : <Txt variant="body" tone="muted" style={{ paddingVertical: space.xl }}>습관 없음</Txt>}
          </ScrollView>
        </SortScrollContext.Provider>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xs },
});
