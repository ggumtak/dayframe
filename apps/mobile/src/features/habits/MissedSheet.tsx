import { useMemo } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Sheet, Txt } from '@/components/ui';
import { useHabitActions } from '@/data/habits';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { Temporal, weekdayName } from '@/lib/dates';
import type { Habit, HabitLog } from '@/lib/shared';
import { space } from '@/theme';

import { checkInDay } from './checkInDay';
import { checkInLabel } from './checkIn';
import { sharedNameIds, startDateLabel } from './display';
import { DAY_STATE_LABEL, dayMet, dayTarget } from './goal';
import { CheckIn } from './HabitCard';
import { useHabitMetaMap } from './habitMeta';
import { habitPriority } from './priority';

export type MissedHabit = { habit: Habit; date: string };

/**
 * Yesterday's missed habits, to record late. The list and its days are those of the moment it was opened, so a row
 * stays (with its ring filled) after it is recorded, and a day that rolls over meanwhile moves no record.
 */
export function MissedSheet({ visible, items, logsOf, onClose, onAdjust }: {
  visible: boolean; items: readonly MissedHabit[]; logsOf: (habit: Habit) => readonly HabitLog[]; onClose: () => void;
  onAdjust: (habit: Habit, date: string, typing: boolean) => void;
}) {
  const actions = useHabitActions();
  const sharedNames = useMemo(() => sharedNameIds(items.map(({ habit }) => habit)), [items]);
  const meta = useHabitMetaMap();
  const { height } = useWindowDimensions();
  return (
    <Sheet visible={visible} onClose={onClose} title="어제 빠진 습관">
      <ScrollView style={{ maxHeight: Math.round(height * 0.6) }} contentContainerStyle={styles.list}>
        {items.map(({ habit, date }) => {
          const day = Temporal.PlainDate.from(date);
          const log = logsOf(habit).find((item) => item.log_date === date);
          const priority = habitPriority(meta[habit.id]);
          const done = dayMet(habit, log);
          const excused = log?.status === 'skipped' || log?.status === 'frozen' ? log.status : undefined;
          const began = sharedNames.has(habit.id) ? startDateLabel(habit.start_date, day.year) : '';
          return (
            <View key={habit.id} style={styles.row}>
              <View style={styles.text}>
                <Txt variant="bodyStrong" numberOfLines={2}><PriorityMark priority={priority} />{habit.name}</Txt>
                <Txt variant="small" tone="muted" tabular>
                  {[`${day.month}월 ${day.day}일 ${weekdayName(day)}요일`, began].filter(Boolean).join(' · ')}
                </Txt>
              </View>
              <CheckIn
                priority={priority} progress={log?.status === 'completed' ? log.count : 0} target={dayTarget(habit)}
                done={done} excused={excused}
                label={taskA11yLabel(`어제 ${excused ? `${habit.name} ${DAY_STATE_LABEL[excused]}, 기록 지우기` : checkInLabel(habit, done)}${began && `, ${began}`}`, priority)}
                onPress={() => checkInDay(habit, date, '어제', actions.setLog, (typing) => onAdjust(habit, date, typing))}
                onLongPress={() => onAdjust(habit, date, false)} />
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // Room for the undo toast below the last ring.
  list: { paddingBottom: 72 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64 },
  text: { flex: 1, minWidth: 0 },
});
