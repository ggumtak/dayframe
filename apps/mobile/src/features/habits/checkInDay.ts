import { requireHabitDay, type useHabitActions } from '@/data/habits';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLogStatus } from '@/lib/shared';

import { checkInMessage, nextCheckIn } from './checkIn';
import { dayMet } from './goal';
import { showHabitUndoToast } from './undo';

/**
 * One tap on a ring: one unit for `date`, with undo. The day is read when the finger lands (requireHabitDay), so two
 * quick taps on a counted habit are two units. `adjust` opens that day's amount.
 */
export function checkInDay(
  habit: Habit, date: string, dateLabel: string, { setLog, undoLog }: Pick<ReturnType<typeof useHabitActions>, 'setLog' | 'undoLog'>,
  adjust: (typing: boolean) => void,
): void {
  const latest = requireHabitDay(habit, date);
  if (!latest) return;
  const { todayLog, todayCount, progress } = latest;
  const counted = habit.cadence === 'daily' && habit.target_count > 1;
  // Protect completed multi-count habits from accidental wipe to 0: open the adjust sheet instead.
  if (counted && dayMet(habit, todayLog)) {
    haptic.tap();
    adjust(false);
    return;
  }
  const prevStatus = todayLog?.status ?? null;
  const prevCount = todayLog?.count ?? 0;
  const record = (status: HabitLogStatus | null, count: number) => {
    const written = { habitId: habit.id, date, status, count };
    setLog(written);
    return () => undoLog(written, { habitId: habit.id, date, status: prevStatus, count: prevCount });
  };
  // 건너뜀 and 쉬어감 come off where they show: the ring goes back to open, and the next tap ticks it.
  if (prevStatus === 'skipped' || prevStatus === 'frozen') {
    haptic.light();
    showHabitUndoToast(`‘${habit.name}’ ${dateLabel} 기록을 초기화했습니다.`, record(null, 0));
    return;
  }
  const next = nextCheckIn(habit, todayCount, progress);
  if (next.reaches) haptic.success();
  else haptic.light();
  showHabitUndoToast(checkInMessage(habit, progress, next.count, dateLabel), record(next.status, next.count), next.reaches,
    counted ? { label: '직접 입력', onPress: () => adjust(true) } : undefined);
}
