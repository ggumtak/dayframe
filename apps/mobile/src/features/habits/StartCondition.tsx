import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Chip, Icon, Row, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { normalizeWeekdays } from '@/features/dayType/model';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { canFollow, WAKE } from './chain';
import { habitLook, sharedNameIds, startDateLabel } from './display';
import { HabitAvatar } from './HabitAvatar';
import { HABIT_TIME_GROUPS, type HabitMeta, type HabitTimeOfDay, useHabitMetaMap } from './habitMeta';
import { habitDisplayOrder, habitTimeGroup } from './layout';
import { weekdayOrder, weekdayShortName } from './schedule';

export function StartCondition({ id, time, after, onChange }: {
  id?: string; time: HabitTimeOfDay; after?: string;
  onChange: (time: HabitTimeOfDay, after?: string) => void;
}) {
  const { colors } = useTheme();
  const { data: habits } = useHabits();
  const links = useHabitMetaMap();
  const [picking, setPicking] = useState(false);
  const all = habits ?? [];
  const known = new Set(all.map((habit) => habit.id));
  // The habits it may start after, as the 습관 tab lists them, never itself or one that would close a loop.
  const options = habitDisplayOrder(all.filter(h => !h.archived_at), (habitId) => links[habitId])
    .filter(h => h.id !== id && (!id || canFollow(id, h.id, links)));
  const parent = all.find(h => h.id === after && !h.archived_at);
  // Two habits with one name are two rows here too: the date each began tells them apart.
  const twins = sharedNameIds(options);
  const year = Temporal.Now.plainDateISO().year;
  const groupOf = (habitId: string) => habitTimeGroup(habitId, (key) => links[key], known);
  const groupLabel = (habitId: string) => HABIT_TIME_GROUPS.find(group => group.key === groupOf(habitId))?.label ?? '';
  return <View style={{ gap: space.sm }}>
    <Txt variant="eyebrow" tone="muted" accessibilityRole="header">시작 조건</Txt>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {HABIT_TIME_GROUPS.map(group => <Chip key={group.key} icon={group.icon} label={group.label}
        selected={!after && time === group.key} onPress={() => onChange(group.key)} />)}
      <Chip icon="sunrise" label="기상 후" selected={after === WAKE} onPress={() => onChange('morning', WAKE)} />
      <Chip icon="link" label={after && after !== WAKE ? (parent ? `${habitLook(parent.name, links[parent.id]).emoji ?? ''} ${parent.name} 완료 후`.trim() : '연결할 루틴 다시 선택') : '다른 루틴 완료 후'}
        selected={!!after && after !== WAKE} onPress={() => setPicking(true)} />
    </View>
    <Sheet visible={picking} title="어떤 루틴이 끝나면 시작할까?" onClose={() => setPicking(false)}>
      <ScrollView style={{ maxHeight: 360 }}>
        {options.map(h => <Row key={h.id} label={h.name}
          leading={<HabitAvatar name={h.name} emoji={habitLook(h.name, links[h.id]).emoji} size={28} />}
          detail={[groupLabel(h.id), twins.has(h.id) ? startDateLabel(h.start_date, year) : ''].filter(Boolean).join(' · ')}
          trailing={h.id === after ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
          onPress={() => {
            // Kept in the group of the habit it follows, so it stays there even if that habit is deleted later.
            onChange(groupOf(h.id), h.id);
            setPicking(false);
          }} />)}
        {options.length ? null : <Txt tone="muted">먼저 연결할 다른 습관을 만들어 주세요.</Txt>}
      </ScrollView>
      <Button label="닫기" kind="ghost" onPress={() => setPicking(false)} />
    </Sheet>
  </View>;
}

const DAY_CHOICES: { value: HabitMeta['days']; label: string }[] = [
  // '모든 날' (not 매일): with 요일 지정 below, a habit for 월·화 may still be for both kinds of day.
  { value: undefined, label: '모든 날' }, { value: 'work', label: '출근하는 날' }, { value: 'rest', label: '쉬는 날' },
];

/** Which days the habit shows up on. 오늘 has the switch that says what today is. */
export function HabitDaysPicker({ value, onChange }: { value: HabitMeta['days']; onChange: (days: HabitMeta['days']) => void }) {
  return <View style={{ gap: space.sm }}>
    <Txt variant="eyebrow" tone="muted" accessibilityRole="header">나오는 날</Txt>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {DAY_CHOICES.map(choice => <Chip key={choice.label} label={choice.label} selected={value === choice.value}
        onPress={() => onChange(choice.value)} />)}
    </View>
  </View>;
}

/**
 * 요일 지정: seven day toggles in the owner's week order; none chosen (모든 요일) means every day. Works for daily and
 * weekly habits alike: on other days the habit is off 오늘 and its alert stays quiet.
 */
export function HabitWeekdaysPicker({ value, onChange }: { value: HabitMeta['weekdays']; onChange: (weekdays: HabitMeta['weekdays']) => void }) {
  const { colors } = useTheme();
  const { startOfWeek } = usePersonalPrefs();
  const chosen = normalizeWeekdays(value);
  const toggle = (day: number) => {
    haptic.tap();
    const current = chosen ?? [];
    onChange(normalizeWeekdays(current.includes(day) ? current.filter((item) => item !== day) : [...current, day]));
  };
  return <View style={{ gap: space.sm }}>
    <View style={styles.weekdayHead}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ flex: 1 }}>요일</Txt>
      <Chip label="모든 요일" selected={!chosen} onPress={() => onChange(undefined)} />
    </View>
    <View style={styles.weekdays}>
      {weekdayOrder(startOfWeek).map((day) => {
        const on = !!chosen?.includes(day);
        return (
          <Pressable
            key={day} accessibilityRole="checkbox" accessibilityLabel={weekdayShortName(day) + '요일'} accessibilityState={{ checked: on }}
            hitSlop={4} onPress={() => toggle(day)}
            style={({ pressed }) => [styles.weekday, {
              borderColor: on ? colors.accent : colors.border,
              backgroundColor: on ? colors.accentSoft : pressed ? colors.surfaceMuted : colors.surface,
            }]}>
            <Txt variant="smallStrong" style={{ color: on ? colors.accentText : colors.textMuted }}>{weekdayShortName(day)}</Txt>
          </Pressable>
        );
      })}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  weekdayHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  weekdays: { flexDirection: 'row', gap: 6 },
  weekday: { flex: 1, height: 36, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
