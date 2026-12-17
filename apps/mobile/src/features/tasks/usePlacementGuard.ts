import { useCallback, useMemo } from 'react';

import { queryClient } from '@/data/client';
import { habitHistory, useHabitLogsMap, useHabits } from '@/data/habits';
import { keys } from '@/data/keys';
import { useTasks } from '@/data/tasks';
import { allDayKinds } from '@/features/dayType/model';
import { dayTypes, getDayKind } from '@/features/dayType/store';
import { getHabitMetaMap, useHabitMetaHydrated, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDayStatus } from '@/features/habits/schedule';
import { type PlainDate } from '@/lib/dates';
import type { Habit, Task } from '@/lib/shared';

import { prerequisiteMet } from './placement';
import { taskLinks } from './taskLinks';

const indexes = new WeakMap<Task[], Map<string, Task>>();

/** All three planners subscribe to the same prerequisites. Read again at use time because an
 * AI preview or a next-day toast can outlive the render that offered it. */
export function usePlacementGuard() {
  const links = taskLinks.useValue();
  const hydrated = taskLinks.useHydrated();
  const { isError } = useTasks();
  const { data: habits, isError: habitsError } = useHabits();
  const linked = useMemo(() => {
    const ids = new Set(Object.values(links).filter(link => link.kind === 'habit').map(link => link.id));
    return habits?.filter(habit => !habit.archived_at && ids.has(habit.id)) ?? [];
  }, [habits, links]);
  const details = useHabitLogsMap(linked);
  const metaReady = useHabitMetaHydrated();
  const meta = useHabitMetaMap();
  const days = dayTypes.useValue();
  const daysReady = dayTypes.useHydrated();

  return useCallback((task: Task, day: PlainDate) => {
    if (!hydrated || taskLinks.get() !== links) return false;
    const current = queryClient.getQueryState<Task[]>(keys.tasks);
    if (isError || current?.status !== 'success' || !current.data) return false;
    let index = indexes.get(current.data);
    if (!index) {
      index = new Map(current.data.map(item => [item.id, item]));
      indexes.set(current.data, index);
    }
    const live = index.get(task.id);
    if (!live || live.completed_at || live.due_at !== task.due_at || live.duration_minutes !== task.duration_minutes
      || live.all_day !== task.all_day || live.timezone !== task.timezone || live.recurrence_rule !== task.recurrence_rule
      || live.recurrence_local_time !== task.recurrence_local_time) return false;
    return prerequisiteMet(links[task.id],
      id => index.has(id) && !index.get(id)?.completed_at,
      id => {
        if (!metaReady || !daysReady || habitsError || dayTypes.get() !== days || getHabitMetaMap() !== meta) return;
        if (details.get(id)?.logsPending || details.get(id)?.logsFailed) return;
        const list = queryClient.getQueryState<Habit[]>(keys.habits);
        if (list?.status !== 'success') return;
        const habit = list.data?.find(item => item.id === id && !item.archived_at);
        if (!habit) return 'off';
        const date = day.toString();
        const logs = habitHistory(id, date);
        if (!logs) return;
        return habitDayStatus(habit, meta[id], logs.find(log => log.log_date === date), date,
          getDayKind(date), allDayKinds(days.custom, days.hiddenBuiltins).map(kind => kind.id));
      });
  }, [hydrated, isError, metaReady, daysReady, habitsError, links, details, meta, days]);
}
