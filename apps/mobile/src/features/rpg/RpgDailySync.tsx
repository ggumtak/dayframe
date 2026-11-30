// Keeps the RPG daily rollover (login streak, fair boss retaliation cap, daily chest reset) synced to logicalToday.
import { useEffect, useMemo } from 'react';

import { useTasks } from '@/data/tasks';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueDate, logicalToday, Temporal } from '@/lib/dates';

import { syncRpgDailyRollover } from './store';

export function RpgDailySync() {
  const { data: tasks } = useTasks();
  const { dayStartHour } = usePersonalPrefs();
  const minute = useMinute();
  const timeZone = deviceTimeZone();

  const todayIso = useMemo(
    () => logicalToday(timeZone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(minute * 60_000)).toString(),
    [timeZone, dayStartHour, minute],
  );

  const overdueCount = useMemo(() => {
    const today = Temporal.PlainDate.from(todayIso);
    return (tasks ?? []).filter((t) => {
      const d = dueDate(t);
      return !!d && Temporal.PlainDate.compare(d, today) < 0;
    }).length;
  }, [tasks, todayIso]);

  useEffect(() => {
    if (!tasks) return;
    syncRpgDailyRollover(todayIso, overdueCount);
  }, [tasks, todayIso, overdueCount]);

  return null;
}
