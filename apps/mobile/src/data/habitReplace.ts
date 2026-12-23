import { api } from '@/lib/api';
import { ApiFailure } from '@/lib/apiErrors';
import type { HabitLog } from '@/lib/shared';

/** The last step of a goal change: `to` has taken the place of `from`, with the days in `copied` (see `logLine`). */
export interface ReplaceHabitVars { from: string; to: string; copied: string[] }

export const logLine = (log: HabitLog) => `${log.log_date} ${log.status} ${log.count}`;

/**
 * Deletes the replaced habit. Days checked on it after the copy, here or on another device, go to the new habit first,
 * unless that day was changed there too. Safe to run again after a lost reply.
 */
export async function replaceHabit({ from, to, copied }: ReplaceHabitVars): Promise<void> {
  const known = new Set(copied);
  let late: HabitLog[];
  try {
    late = (await api.habitLogs(from)).filter((log) => !known.has(logLine(log)));
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 404) return;
    throw error;
  }
  if (late.length) {
    const byDate = (line: string) => [line.slice(0, 10), line] as const;
    const then = new Map(copied.map(byDate));
    const now = new Map((await api.habitLogs(to)).map((log) => byDate(logLine(log))));
    for (const log of late) {
      if (now.get(log.log_date) !== then.get(log.log_date)) continue;
      await api.setHabitLog(to, log.log_date, log.status === 'completed'
        ? { status: 'completed', count: Math.max(1, Math.min(100, Math.round(log.count || 1))) }
        : { status: log.status, count: 0 });
    }
  }
  await api.deleteHabit(from);
}
