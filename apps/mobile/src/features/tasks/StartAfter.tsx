import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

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

import { canFollowTask, type TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';

export interface StartChoice {
  link: TaskLink;
  name: string;
  detail?: string;
  emoji?: string;
}

/**
 * What a task can be set to start after: active habits in `habitDisplayOrder` (with time-group and start-date
 * disambiguation for duplicates), and root tasks matching `targetDate` (or today/overdue when absent).
 */
export function useStartChoices(taskId?: string, targetDate?: string | null): StartChoice[] {
  const { data: habits } = useHabits();
  const habitMeta = useHabitMetaMap();
  const { roots } = useTaskIndex();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const links = taskLinks.useValue();

  return useMemo(() => {
    const allHabits = habits ?? [];
    const activeHabits = allHabits.filter((habit) => !habit.archived_at);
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

    const todayIso = logicalToday(deviceTimeZone(), dayStartHour).toString();
    const matchDate = targetDate?.trim() || null;

    const fromTasks: StartChoice[] = roots
      .filter((task) => {
        if (task.id === taskId) return false;
        if (taskId && !canFollowTask(taskId, task.id, links)) return false;
        const d = dueDate(task);
        if (!d) return false;
        const iso = d.toString();
        if (matchDate) {
          if (matchDate === todayIso) {
            return Temporal.PlainDate.compare(d, logicalToday(task.timezone, dayStartHour)) <= 0;
          }
          return iso === matchDate;
        }
        return Temporal.PlainDate.compare(d, logicalToday(task.timezone, dayStartHour)) <= 0;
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
  }, [habits, habitMeta, roots, links, taskId, targetDate, dayStartHour, timeFormat]);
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
  const choices = useStartChoices(taskId, targetDate);
  const habitChoices = useMemo(() => choices.filter((choice) => choice.link.kind === 'habit'), [choices]);
  const taskChoices = useMemo(() => choices.filter((choice) => choice.link.kind === 'task'), [choices]);

  const pick = (link: TaskLink | undefined) => {
    haptic.tap();
    onChange(link);
    onClose();
  };

  const check = <Icon name="check" size={18} color={colors.accentText} />;

  return (
    <Sheet visible={visible} onClose={onClose} title="무엇이 끝나면 시작할까요?">
      <ScrollView style={{ maxHeight: 400 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Row
          icon="slash"
          label="조건 없음"
          trailing={!value ? check : undefined}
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
                trailing={value?.kind === 'habit' && value.id === choice.link.id ? check : undefined}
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
                trailing={value?.kind === 'task' && value.id === choice.link.id ? check : undefined}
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
