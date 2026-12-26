import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Chip, Icon, Txt } from '@/components/ui';
import { useHabitLogsMap } from '@/data/habits';
import { useDoneOn } from '@/data/tasks';
import { dayTypes, kindOfDate, useDayKinds } from '@/features/dayType/store';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { useRoutineRun } from '@/features/routineRun/run';
import { usePreference } from '@/features/settings/accountPreferences';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useDailyFocus } from '@/features/tasks/mitStore';
import { taskLinks } from '@/features/tasks/taskLinks';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { useMinute } from '@/lib/clock';
import type { Habit, Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { useFocusStatus } from './runtime';
import { focusSuggestions } from './suggestions';

export function FocusStarter({ tasks, habits, onLink, onStart }: {
  tasks: Task[]; habits: Habit[];
  /** Puts it on the timer above without starting anything. */
  onLink: (kind: 'task' | 'habit', id: string) => void;
  /** Its few minutes were started. */
  onStart: () => void;
}) {
  const { colors } = useTheme();
  const { day, start } = useFocusStatus();
  const { dayStartHour, startOfWeek } = usePersonalPrefs();
  const { mitIds, eveningIds } = useDailyFocus(day.toString());
  const links = taskLinks.useValue();
  const done = useDoneOn(day.toString());
  const manual = usePreference('dayframe-today-sort') === 'manual';
  const order = todayOrder.useValue();
  const run = useRoutineRun();
  const meta = useHabitMetaMap();
  const dayState = dayTypes.useValue();
  const kinds = useDayKinds();
  const live = useMemo(() => habits.filter(habit => !habit.archived_at), [habits]);
  const details = useHabitLogsMap(live);
  const nowMs = useMinute() * 60_000;
  const suggestions = useMemo(() => focusSuggestions({
    tasks, habits: live, meta, details, kindOf: kindOfDate(dayState), dayKinds: kinds.map(item => item.id),
    doneIds: new Set(done.map(item => item.completion.task.id)), manualOrder: manual ? order : null,
    links, mitIds, eveningIds, dayStartHour, startOfWeek, nowMs, hour: new Date(nowMs).getHours(),
  }), [tasks, live, meta, details, dayState, kinds, done, manual, order, links, mitIds, eveningIds, dayStartHour, startOfWeek, nowMs]);

  const [chosen, setChosen] = useState<string>();
  const index = Math.max(0, suggestions.findIndex(item => item.id === chosen));
  const item = suggestions[index];
  if (!item || run.active) return null;
  return (
    <View style={[styles.card, { borderColor: colors.border }]}>
      <View style={styles.head}>
        <Txt variant="smallStrong" tone="muted" accessibilityRole="header">오늘의 추천</Txt>
        {suggestions.length > 1 ? (
          <Chip label="다른 추천" icon="refresh-cw" onPress={() => setChosen(suggestions[(index + 1) % suggestions.length].id)} />
        ) : null}
      </View>
      <View style={styles.item} accessibilityLiveRegion="polite">
        <View style={styles.kind}>
          <Icon name={item.kind === 'habit' ? 'repeat' : 'check-square'} size={13} color={colors.textMuted} />
          <Txt variant="small" tone="muted">{item.label}</Txt>
        </View>
        <Txt variant="bodyStrong" numberOfLines={2}>{item.title}</Txt>
      </View>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.title}, 타이머에 연결`}
          onPress={() => onLink(item.kind, item.id)}
          style={({ pressed }) => [styles.action, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
          <Icon name="link" size={14} color={colors.textMuted} />
          <Txt variant="smallStrong">타이머에 연결</Txt>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.title}, ${item.minutes}분 집중 시작`}
          onPress={() => {
            start({ target: { kind: item.kind, id: item.id }, mode: 'timer', minutes: item.minutes });
            onStart();
          }}
          style={({ pressed }) => [styles.action, { borderColor: colors.accent, backgroundColor: pressed ? colors.accentSoft : colors.surface }]}>
          <Icon name="play" size={14} color={colors.accentText} />
          <Txt variant="smallStrong" tone="accent">{item.minutes}분만 시작</Txt>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, paddingBottom: space.md, marginBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.sm, flexWrap: 'wrap' },
  item: { gap: space.xs },
  kind: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, borderWidth: 1, borderRadius: radius.pill,
    paddingHorizontal: space.md, minHeight: 48,
  },
});
