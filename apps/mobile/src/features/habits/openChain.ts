import { router } from 'expo-router';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { logicalToday } from '@/lib/dates';
import { habitApplies } from '@/features/dayType/model';
import { getDayKind } from '@/features/dayType/store';
import { followersOf } from '@/features/tasks/taskChain';
import { taskLinks } from '@/features/tasks/taskLinks';
import type { Habit, HabitLog, Task } from '@/lib/shared';

import { dayMet } from './goal';
import { getHabitMetaMap } from './habitMeta';

export function openChain(after: string): boolean {
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  const links = getHabitMetaMap();
  const hasNext = habits.some(h => {
    if (h.archived_at || links[h.id]?.after !== after) return false;
    const date = logicalToday(h.timezone, getPersonalPrefs().dayStartHour).toString();
    // A habit of the other kind of day (주간 근무 / 24시간 근무 / 쉬는 날) is not part of today's routine.
    if (!habitApplies(links[h.id], getDayKind(date))) return false;
    const log = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(h.id))?.find(l => l.log_date === date);
    return h.start_date <= date && (!log || (log.status === 'completed' && !dayMet(h, log)));
  });
  if (hasNext) router.navigate({ pathname: '/habits', params: { after, chainRun: String(Date.now()) } });
  // A task set to start after this habit shows as the 지금 task on 오늘, so that is where the owner is taken.
  else if (followersOf(after, (queryClient.getQueryData<Task[]>(keys.tasks) ?? []).map(t => t.id), taskLinks.get()).length) router.navigate('/');
  return hasNext;
}
