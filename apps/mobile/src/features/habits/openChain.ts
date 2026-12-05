import { router } from 'expo-router';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { dueDate, logicalToday, Temporal } from '@/lib/dates';
import { getDayKind } from '@/features/dayType/store';
import { followersOf } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import type { Habit, HabitLog, Task } from '@/lib/shared';

import { shownLinks } from './chain';
import { getHabitMetaMap } from './habitMeta';
import { habitDayStatus } from './schedule';

export function hasNextChain(after: string): boolean {
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  const links = getHabitMetaMap();
  const dayStartHour = getPersonalPrefs().dayStartHour;
  const cachedLogs = new Map<string, HabitLog[] | undefined>();
  const status = new Map(habits.filter(h => !h.archived_at).map(h => {
    const date = logicalToday(h.timezone, dayStartHour).toString();
    const logs = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(h.id));
    cachedLogs.set(h.id, logs);
    const log = logs?.find(l => l.log_date === date);
    return [h.id, habitDayStatus(h, links[h.id], log, date, getDayKind(date))] as const;
  }));
  // Today's habits (as the 습관 tab lists them), linked past the ones not for today, so a habit of another day in the
  // middle of a chain does not end it (chain.ts). A habit skipped today, already done, or with uncached logs is not
  // offered prematurely.
  const today = [...status].filter(([, state]) => state !== 'off').map(([id]) => id);
  const linked = shownLinks(today.includes(after) ? today : [...today, after], links);
  const leadsFrom = (id: string) => {
    const seen = new Set<string>();
    for (let parent = linked[id]?.after; parent && !seen.has(parent); parent = linked[parent]?.after) {
      if (parent === after) return true;
      seen.add(parent);
    }
    return false;
  };
  return today.some(id => id !== after && cachedLogs.get(id) !== undefined && status.get(id) === 'open' && leadsFrom(id));
}

/** Explicitly opens the chained routine runner in 습관 only when invoked by user action (never auto-hijacks tabs). */
export function openChain(after: string): boolean {
  const hasNext = hasNextChain(after);
  if (hasNext) {
    router.navigate({ pathname: '/habits', params: { after, chainRun: String(Date.now()) } });
  } else {
    const dayStartHour = getPersonalPrefs().dayStartHour;
    // Only navigate to 오늘 when a linked open task is actually due today or overdue (never undated or future tasks).
    const dueTaskIds = (queryClient.getQueryData<Task[]>(keys.tasks) ?? [])
      .filter((task) => {
        if (task.completed_at) return false;
        const on = dueDate(task);
        if (!on) return false;
        return Temporal.PlainDate.compare(on, logicalToday(task.timezone, dayStartHour)) <= 0;
      })
      .map((task) => task.id);
    if (followersOf(after, dueTaskIds, taskLinks.get()).length) router.navigate('/');
  }
  return hasNext;
}
