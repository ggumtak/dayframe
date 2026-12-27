import { useMemo } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, Row, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { bySchedule, useTaskIndex } from '@/data/tasks';
import { habitLook, sharedNameIds, startDateLabel } from '@/features/habits/display';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { HABIT_TIME_GROUPS, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder, habitTimeGroup } from '@/features/habits/layout';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, dueDate, dueMinutes, formatTime, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { space, useTheme } from '@/theme';

import { canFollowTask, type TaskLink, type TaskLinks } from './taskChain';
import { taskLinks } from './taskLinks';

export interface StartChoice {
  link: TaskLink;
  name: string;
  detail?: string;
  emoji?: string;
}

/**
 * What a task can be set to start after: active habits in `habitDisplayOrder` (with time-group and start-date
 * disambiguation for duplicates), and root tasks matching `targetDate` (with overdue tasks sharing today's pool).
 */
export function useStartChoices(taskId?: string, targetDate?: string | null, enabled = true): StartChoice[] {
  const { data: habits } = useHabits();
  const habitMeta = useHabitMetaMap();
  const { roots, byId } = useTaskIndex();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const links = taskLinks.useValue();

  return useMemo(() => {
    if (!enabled) return [];
    const allHabits = habits ?? [];
    const activeHabits = allHabits.filter((habit) => !habit.archived_at);
    const activeHabitIds = new Set(activeHabits.map((habit) => habit.id));
    const known = new Set(allHabits.map((habit) => habit.id));
    const orderedHabits = habitDisplayOrder(activeHabits, (id) => habitMeta[id], known);
    const twins = sharedNameIds(orderedHabits);
    const year = Temporal.Now.plainDateISO().year;
    const groupLabelOf = (id: string) => {
      const key = habitTimeGroup(id, (habitId) => habitMeta[habitId], known);
      return HABIT_TIME_GROUPS.find((group) => group.key === key)?.label ?? '';
    };

    const fromHabits: StartChoice[] = orderedHabits.map((habit) => ({
      link: { kind: 'habit', id: habit.id },
      name: habit.name,
      emoji: habitLook(habit.name, habitMeta[habit.id]).emoji,
      detail: [groupLabelOf(habit.id), twins.has(habit.id) ? startDateLabel(habit.start_date, year) : '']
        .filter(Boolean)
        .join(' · ') || undefined,
    }));

    // Drop phantom links pointing to completed/deleted tasks or archived habits before cycle checks.
    const liveLinks: Record<string, TaskLink> = {};
    for (const [ownerId, link] of Object.entries(links)) {
      if (!link || !byId.has(ownerId)) continue;
      if (link.kind === 'task' && !byId.has(link.id)) continue;
      if (link.kind === 'habit' && !activeHabitIds.has(link.id)) continue;
      liveLinks[ownerId] = link;
    }

    const todayIso = logicalToday(deviceTimeZone(), dayStartHour).toString();
    const matchDate = targetDate?.trim() || null;
    // Overdue tasks appear on Today alongside today's tasks, so they can follow any today/overdue task too.
    const isTodayOrOverdue = !matchDate || matchDate <= todayIso;

    const fromTasks: StartChoice[] = roots
      .filter((task) => {
        if (task.id === taskId) return false;
        if (taskId && !canFollowTask(taskId, task.id, liveLinks as TaskLinks)) return false;
        const d = dueDate(task);
        if (!d) return false;
        if (isTodayOrOverdue) {
          return Temporal.PlainDate.compare(d, logicalToday(task.timezone, dayStartHour)) <= 0;
        }
        return d.toString() === matchDate;
      })
      .slice()
      .sort(bySchedule)
      .map((task) => {
        const mins = dueMinutes(task);
        return {
          link: { kind: 'task', id: task.id },
          name: task.title,
          detail: mins !== null ? formatTime(mins, timeFormat) : undefined,
        };
      });

    return [...fromHabits, ...fromTasks];
  }, [enabled, habits, habitMeta, roots, byId, links, taskId, targetDate, dayStartHour, timeFormat]);
}

/** "명상하기 완료 후", or null when the link points at something archived or no longer present. */
export function useStartLabel(link: TaskLink | undefined): string | null {
  const { data: habits } = useHabits();
  const { byId } = useTaskIndex();
  if (!link) return null;
  const name = link.kind === 'habit'
    ? habits?.find((habit) => habit.id === link.id && !habit.archived_at)?.name
    : byId.get(link.id)?.title;
  return name ? name + ' 완료 후' : null;
}

export function StartAfterSheet({ visible, taskId, targetDate, value, onChange, onClose }: {
  visible: boolean;
  taskId?: string;
  targetDate?: string | null;
  value?: TaskLink;
  onChange: (link: TaskLink | undefined) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const choices = useStartChoices(taskId, targetDate);
  const startLabel = useStartLabel(value);
  // Treat phantom links pointing to completed/deleted tasks or archived habits as unset.
  const effectiveValue = startLabel ? value : undefined;
  const habitChoices = useMemo(() => choices.filter((choice) => choice.link.kind === 'habit'), [choices]);
  const taskChoices = useMemo(() => choices.filter((choice) => choice.link.kind === 'task'), [choices]);

  const pick = (link: TaskLink | undefined) => {
    haptic.tap();
    onChange(link);
    onClose();
  };

  const check = <Icon name="check" size={18} color={colors.accentText} />;
  const maxHeight = Math.min(420, Math.max(220, height * 0.6));

  return (
    <Sheet visible={visible} onClose={onClose} title="무엇이 끝나면 시작할까요?">
      <ScrollView style={{ maxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Row
          icon="slash"
          label="먼저 끝낼 일 없음"
          trailing={!effectiveValue ? check : undefined}
          onPress={() => pick(undefined)} />

        {habitChoices.length > 0 ? (
          <View style={styles.section}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.sectionHeader}>습관</Txt>
            {habitChoices.map((choice) => (
              <Row
                key={'habit:' + choice.link.id}
                leading={<HabitAvatar name={choice.name} emoji={choice.emoji} size={28} />}
                label={choice.name}
                detail={choice.detail}
                trailing={effectiveValue?.kind === 'habit' && effectiveValue.id === choice.link.id ? check : undefined}
                onPress={() => pick(choice.link)} />
            ))}
          </View>
        ) : null}

        {taskChoices.length > 0 ? (
          <View style={styles.section}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.sectionHeader}>할 일</Txt>
            {taskChoices.map((choice) => (
              <Row
                key={'task:' + choice.link.id}
                icon="check-circle"
                label={choice.name}
                detail={choice.detail}
                trailing={effectiveValue?.kind === 'task' && effectiveValue.id === choice.link.id ? check : undefined}
                onPress={() => pick(choice.link)} />
            ))}
          </View>
        ) : null}

        {choices.length === 0 ? (
          <Txt tone="muted" style={{ paddingVertical: space.md }}>연결할 습관이나 할 일이 아직 없어요.</Txt>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space.sm },
  sectionHeader: { paddingTop: space.xs, paddingBottom: 2 },
});
