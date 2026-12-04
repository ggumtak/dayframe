import { router } from 'expo-router';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday } from '@/lib/dates';
import { getDayKind } from '@/features/dayType/store';
import { followersOf } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import type { Habit, HabitLog, Task } from '@/lib/shared';

import { shownLinks } from './chain';
import { getHabitMetaMap } from './habitMeta';
import { habitDayStatus } from './schedule';

export function openChain(after: string): boolean {
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  const links = getHabitMetaMap();
  const status = new Map(habits.filter(h => !h.archived_at).map(h => {
    const date = logicalToday(h.timezone, getPersonalPrefs().dayStartHour).toString();
    const log = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(h.id))?.find(l => l.log_date === date);
    return [h.id, habitDayStatus(h, links[h.id], log, date, getDayKind(date))] as const;
  }));
  // Today's habits (as the 습관 tab lists them), linked past the ones not for today, so a habit of another day in the
  // middle of a chain does not end it (chain.ts). A habit skipped today or already done is not part of the run's work.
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
  const hasNext = today.some(id => status.get(id) === 'open' && leadsFrom(id));
  if (hasNext) router.navigate({ pathname: '/habits', params: { after, chainRun: String(Date.now()) } });
  // A task set to start after this habit shows as the 지금 task on 오늘, so that is where the owner is taken.
  else if (followersOf(after, (queryClient.getQueryData<Task[]>(keys.tasks) ?? []).map(t => t.id), taskLinks.get()).length) router.navigate('/');
  return hasNext;
}
