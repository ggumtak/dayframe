import { router } from 'expo-router';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip, Divider, Header, Icon, IconButton, safeBack, Screen, SectionCard, Txt } from '@/components/ui';
import { useChoiceRail } from '@/components/useChoiceRail';
import { useHabitActions, useHabits } from '@/data/habits';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { type HabitTimeOfDay, setHabitMeta } from '@/features/habits/habitMeta';
import { galleryCategories, type Routine, routineGroups, routineKey, routineLabel } from '@/features/habits/routines';
import { KEY_PRIORITY, matchesCombo, useAddShortcut, useKeyHandler, useListCursor, useScreenContext, useScreenFocused } from '@/features/keyboard';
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

const AVATAR = 36;
const PresetRow = memo(function PresetRow({
  routine, added, onOpen, onQuickAdd,
}: {
  routine: Routine;
  added: boolean;
  onOpen: (routine: Routine) => void;
  onQuickAdd: (routine: Routine) => void;
}) {
  const { colors } = useTheme();
  return (
    <>
      <Pressable
        accessibilityRole="button" accessibilityState={{ selected: added }}
        accessibilityLabel={`${routine.name}, ${routineLabel(routine)}${added ? ', 이미 추가한 습관, 자세히 보기' : ', 눌러서 설정하고 추가하기'}`}
        onPress={() => onOpen(routine)}
        style={({ pressed }) => [styles.main, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <HabitAvatar name={routine.name} emoji={routine.emoji} size={AVATAR} />
        <View style={styles.words}>
          <Txt variant="bodyStrong">{routine.name}</Txt>
          <Txt variant="small" tone="muted" tabular>{routineLabel(routine)}</Txt>
        </View>
        {added ? (
          <View style={styles.action}>
            <Icon name="check" size={15} color={colors.accentText} />
            <Icon name="chevron-right" size={15} color={colors.textFaint} />
          </View>
        ) : null}
      </Pressable>
      {added ? null : (
        <Pressable accessibilityRole="button" accessibilityLabel={`${routine.name} 바로 추가`}
          onPress={() => onQuickAdd(routine)} style={styles.action}>
          {({ pressed }) => (
            <View style={[styles.circle, { backgroundColor: pressed ? colors.border : colors.surfaceMuted, borderColor: colors.border }]}>
              <Icon name="plus" size={16} color={colors.accentText} />
            </View>
          )}
        </Pressable>
      )}
    </>
  );
});

export default function Routines() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useScreenFocused();
  useScreenContext('routines', isFocused);
  const { data: habits } = useHabits();
  const actions = useHabitActions();
  const [category, setCategory] = useState(0);
  const { scrollProps, onItemLayout } = useChoiceRail(category);
  const { items } = galleryCategories[category];
  const scrollRef = useRef<ScrollViewInstance>(null);
  const focusedRow = useRef<ViewInstance>(null);
  const viewport = useRef({ y: 0, height: 0 });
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
      else showToast('이미 추가한 습관이에요.', { why: 'blocked' });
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
    showToast(`‘${routine.name}’ 습관을 추가했어요.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        haptic.light();
        added.current.delete(key);
        actions.remove(id);
      },
    });
  }, [ownedByKey, actions]);

  const cursor = useListCursor(items, routineName, { enabled: isFocused });
  const reveal = useCallback(() => {
    const list = scrollRef.current;
    const content = list?.getInnerViewRef();
    const row = focusedRow.current;
    if (!list || !content || !row) return;
    row.measureLayout(content, (_x, top, _width, height) => {
      const { y, height: visible } = viewport.current;
      if (row !== focusedRow.current || !visible || (top >= y && top + height <= y + visible)) return;
      list.scrollTo({ y: Math.max(0, top - Math.max(0, visible - height) / 2), animated: false });
    });
  }, []);
  useLayoutEffect(() => { if (cursor.focusedId) reveal(); }, [cursor.focusedId, reveal]);

  const chooseCategory = (index: number) => {
    if (index === category) return;
    setCategory(index);
    cursor.clear();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const switchCategory = (delta: -1 | 1) => {
    haptic.tap();
    chooseCategory((category + delta + galleryCategories.length) % galleryCategories.length);
  };

  const create = () => router.push('/habit/new');
  useAddShortcut(create);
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
        title="추천 습관"
        left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />}
        right={<IconButton name="plus" label="직접 만들기" onPress={create} color={colors.textMuted} />} />
      <ScrollView {...scrollProps} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} style={{ flexGrow: 0, flexShrink: 0 }}>
        {galleryCategories.map((item, index) => (
          <View key={item.title} onLayout={event => onItemLayout(index, event)} style={styles.filter}>
            <Chip icon={item.icon} label={item.title} selected={category === index} onPress={() => chooseCategory(index)} />
          </View>
        ))}
      </ScrollView>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        onLayout={event => { viewport.current.height = event.nativeEvent.layout.height; reveal(); }}
        onContentSizeChange={reveal}
        onScroll={event => { viewport.current.y = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16}
        contentContainerStyle={{ paddingTop: space.sm, paddingBottom: insets.bottom + space.xl }}>
        {items.length ? (
          <SectionCard>
            {items.map((routine, index) => {
              const focused = cursor.focusedId === routine.name;
              return (
                <Fragment key={routine.name}>
                  {index ? <Divider inset={space.lg + AVATAR + space.md} /> : null}
                  <View ref={focused ? focusedRow : undefined} style={[styles.row, focused && { backgroundColor: colors.accentSoft }]}>
                    <PresetRow routine={routine} added={ownedByKey.has(routineKey(routine.name))} onOpen={open} onQuickAdd={quickAdd} />
                    {focused ? <View pointerEvents="none" style={[styles.focusBar, { backgroundColor: colors.accent }]} /> : null}
                  </View>
                </Fragment>
              );
            })}
          </SectionCard>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { gap: 6, paddingHorizontal: space.lg, alignItems: 'center' },
  filter: { minHeight: 46, justifyContent: 'center' },
  row: { flexDirection: 'row', paddingRight: space.sm },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg },
  words: { flex: 1, marginLeft: space.md, marginRight: space.sm, paddingVertical: 10, gap: 2 },
  action: { width: 48, minHeight: 48, flexDirection: 'row', gap: 2, alignItems: 'center', justifyContent: 'center' },
  circle: { width: 34, height: 34, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  focusBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
});
