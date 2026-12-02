import { router } from 'expo-router';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday } from '@/lib/dates';
import { getDayKind } from '@/features/dayType/store';
import { followersOf } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import type { Habit, HabitLog, Task } from '@/lib/shared';

import { getHabitMetaMap } from './habitMeta';
import { habitDayStatus } from './schedule';

export function openChain(after: string): boolean {
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  const links = getHabitMetaMap();
  const hasNext = habits.some(h => {
    if (h.archived_at || links[h.id]?.after !== after) return false;
    const date = logicalToday(h.timezone, getPersonalPrefs().dayStartHour).toString();
    // A habit not for today (출근 / 쉬는 날), skipped today or already done is not part of today's routine.
    const log = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(h.id))?.find(l => l.log_date === date);
    return habitDayStatus(h, links[h.id], log, date, getDayKind(date)) === 'open';
  });
  if (hasNext) router.navigate({ pathname: '/habits', params: { after, chainRun: String(Date.now()) } });
  // A task set to start after this habit shows as the 지금 task on 오늘, so that is where the owner is taken.
  else if (followersOf(after, (queryClient.getQueryData<Task[]>(keys.tasks) ?? []).map(t => t.id), taskLinks.get()).length) router.navigate('/');
  return hasNext;
}
