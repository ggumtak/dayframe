import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip, Header, Icon, IconButton, safeBack, Screen, Txt } from '@/components/ui';
import { useHabitActions, useHabits } from '@/data/habits';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { type HabitTimeOfDay, setHabitMeta } from '@/features/habits/habitMeta';
import { galleryCategories, type Routine, routineGroups, routineKey, routineLabel } from '@/features/habits/routines';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { deviceTimeZone } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

const routineName = (routine: Routine) => routine.name;

/** Maps each preset name to its owning category title so 추천 items inherit their natural time of day. */
const groupByRoutineKey: ReadonlyMap<string, string> = new Map(
  routineGroups.flatMap((group) => group.items.map((item) => [routineKey(item.name), group.title] as const)),
);

const AFTERNOON_HINTS = ['오후', '점심', '1시간마다', '20분마다', '바른 자세', '계단'];
const EVENING_HINTS = ['야식', '7시간 이상 자기', '자정 전', '오늘 하루 돌아보기', '저녁', '잠들기'];
const MORNING_HINTS = ['기상', '아침', '출근 전'];

function inferTimeOfDay(routine: Routine): HabitTimeOfDay {
  const groupTitle = groupByRoutineKey.get(routineKey(routine.name));
  if (groupTitle === '아침') return 'morning';
  if (groupTitle === '저녁·마무리') return 'evening';
  if (MORNING_HINTS.some((hint) => routine.name.includes(hint))) return 'morning';
  if (AFTERNOON_HINTS.some((hint) => routine.name.includes(hint))) return 'afternoon';
  if (EVENING_HINTS.some((hint) => routine.name.includes(hint))) return 'evening';
  return 'anytime';
}

const PresetCard = memo(function PresetCard({
  routine, added, focused, onOpen, onQuickAdd,
}: {
  routine: Routine;
  added: boolean;
  focused: boolean;
  onOpen: (routine: Routine) => void;
  onQuickAdd: (routine: Routine) => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected: added }}
      accessibilityLabel={`${routine.name}, ${routineLabel(routine)}${added ? ', 이미 추가한 습관, 자세히 보기' : ', 눌러서 맞춤 추가하기'}`}
      onPress={() => onOpen(routine)}
      style={({ pressed }) => [styles.card, {
        backgroundColor: focused ? colors.accentSoft : colors.surface,
        borderColor: focused ? colors.accent : added ? colors.accentSoft : colors.border,
        opacity: pressed ? 0.78 : 1,
      }]}>
      <HabitAvatar name={routine.name} emoji={routine.emoji} size={36} />
      <Txt variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>{routine.name}</Txt>
      <Txt variant="caption" tone="faint" tabular>{routineLabel(routine)}</Txt>
      {added ? (
        <View style={styles.addedMark} accessible accessibilityLabel="추가됨">
          <Icon name="check" size={15} color={colors.accentText} />
          <Icon name="chevron-right" size={15} color={colors.textFaint} />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${routine.name} 바로 추가`}
          hitSlop={6}
          onPress={() => onQuickAdd(routine)}
          style={({ pressed }) => [
            styles.quickAddBtn,
            {
              backgroundColor: pressed ? colors.border : colors.surfaceMuted,
              borderColor: colors.border,
            },
          ]}>
          <Icon name="plus" size={16} color={colors.accentText} />
        </Pressable>
      )}
    </Pressable>
  );
});

/** 습관 갤러리: ready-made habits by category. Tap `+` to add immediately, or tap a card to customize or inspect it. */
export default function Routines() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useScreenFocused();
  useScreenContext('routines', isFocused);
  const { data: habits } = useHabits();
  const actions = useHabitActions();
  const [category, setCategory] = useState(galleryCategories[0].title);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const added = useRef(new Set<string>());
  // Once the list has the new habit, `ownedByKey` speaks for it (and a habit deleted since can be added again).
  useEffect(() => { added.current.clear(); }, [habits]);
  const ownedByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const habit of habits ?? []) {
      if (habit.archived_at) continue;
      const key = routineKey(habit.name);
      if (!map.has(key)) map.set(key, habit.id);
    }
    return map;
  }, [habits]);
  const shown = useMemo(() => galleryCategories.find((item) => item.title === category) ?? galleryCategories[0], [category]);

  const open = useCallback((routine: Routine) => {
    const existingId = ownedByKey.get(routineKey(routine.name));
    if (existingId) {
      haptic.tap();
      router.push({ pathname: '/habit/[id]', params: { id: existingId } });
      return;
    }
    const timeOfDay = inferTimeOfDay(routine);
    router.push({
      pathname: '/habit/new',
      params: {
        name: routine.name,
        emoji: routine.emoji,
        color: routine.color,
        quote: routine.quote,
        cadence: routine.cadence ?? 'daily',
        target: String(routine.target ?? 1),
        timeOfDay,
      },
    });
  }, [ownedByKey]);

  const quickAdd = useCallback((routine: Routine) => {
    // `ownedByKey` only catches up once the new habit is in the list, so a quick second tap is caught here.
    const key = routineKey(routine.name);
    if (ownedByKey.has(key) || added.current.has(key)) {
      const existingId = ownedByKey.get(key);
      if (existingId) router.push({ pathname: '/habit/[id]', params: { id: existingId } });
      else showToast('이미 추가된 습관입니다.');
      return;
    }
    added.current.add(key);
    const timeOfDay = inferTimeOfDay(routine);
    const id = actions.create({
      name: routine.name,
      cadence: routine.cadence ?? 'daily',
      target_count: routine.target ?? 1,
      timezone: deviceTimeZone(),
    });
    setHabitMeta(id, {
      emoji: routine.emoji,
      color: routine.color,
      quote: routine.quote,
      timeOfDay: timeOfDay !== 'anytime' ? timeOfDay : undefined,
    });
    haptic.success();
    showToast(`‘${routine.name}’ 습관을 추가했습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        haptic.light();
        added.current.delete(key);
        actions.remove(id);
      },
    });
  }, [ownedByKey, actions]);

  const cursor = useListCursor(shown.items, routineName, {
    enabled: isFocused,
    scrollRef,
    estimatedRowHeight: 62,
  });

  const switchCategory = (delta: -1 | 1) => {
    const idx = galleryCategories.findIndex((item) => item.title === category);
    const current = idx >= 0 ? idx : 0;
    const next = (current + delta + galleryCategories.length) % galleryCategories.length;
    haptic.tap();
    setCategory(galleryCategories[next].title);
    cursor.clear();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, '[') || matchesCombo(event, 'arrowleft')) {
        switchCategory(-1);
        return true;
      }
      if (matchesCombo(event, ']') || matchesCombo(event, 'arrowright')) {
        switchCategory(1);
        return true;
      }
      if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) {
        cursor.move(1);
        return true;
      }
      if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) {
        cursor.move(-1);
        return true;
      }
      if (matchesCombo(event, 'enter') || matchesCombo(event, 'space')) {
        if (cursor.focusedItem) {
          if (!event.repeat) open(cursor.focusedItem);
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'n')) {
        if (!event.repeat) router.push('/habit/new');
        return true;
      }
      if (matchesCombo(event, 'escape') || matchesCombo(event, 'backspace')) {
        if (!event.repeat) safeBack();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused },
  );

  return (
    <Screen>
      <Header
        title="습관 갤러리"
        left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />}
        right={<IconButton name="plus" label="직접 만들기" onPress={() => router.push('/habit/new')} color={colors.textMuted} />} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} style={{ flexGrow: 0, flexShrink: 0 }}>
        {galleryCategories.map((item) => (
          <Chip key={item.title} icon={item.icon} label={item.title} selected={category === item.title} onPress={() => setCategory(item.title)} />
        ))}
      </ScrollView>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space.lg, paddingTop: space.sm, paddingBottom: insets.bottom + space.xl, gap: space.sm }}>
        {shown.items.map((routine) => (
          <PresetCard
            key={routine.name}
            routine={routine}
            added={ownedByKey.has(routineKey(routine.name))}
            focused={cursor.focusedId === routine.name}
            onOpen={open}
            onQuickAdd={quickAdd}
          />
        ))}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { gap: 6, paddingHorizontal: space.lg, paddingBottom: space.sm, alignItems: 'center' },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm + 2, paddingVertical: space.sm + 2, paddingHorizontal: space.md,
    borderRadius: radius.lg, borderWidth: 1,
  },
  addedMark: { flexDirection: 'row', minWidth: 34, height: 34, gap: 2, alignItems: 'center', justifyContent: 'center' },
  quickAddBtn: {
    width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
});
