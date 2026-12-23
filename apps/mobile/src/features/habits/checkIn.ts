import { Temporal } from '@js-temporal/polyfill';

import type { Habit, HabitLogStatus } from '@/lib/shared';

type CheckInHabit = Pick<Habit, 'name' | 'cadence' | 'target_count'>;

/** Human label for a habit log date relative to `todayIso`: "오늘", "어제", "12월 2일" (or "2025년 12월 2일"). */
export function habitDateLabel(isoDate: string, todayIso: string): string {
  if (!isoDate || isoDate === todayIso) return '오늘';
  try {
    const target = Temporal.PlainDate.from(isoDate);
    const ref = Temporal.PlainDate.from(todayIso);
    const delta = ref.until(target, { largestUnit: 'days' }).days;
    if (delta === 0) return '오늘';
    if (delta === -1) return '어제';
    if (delta === 1) return '내일';
    const base = `${target.month}월 ${target.day}일`;
    return target.year === ref.year ? base : `${target.year}년 ${base}`;
  } catch {
    return '오늘';
  }
}

export function checkInLabel(habit: CheckInHabit, doneToday: boolean, weeklyGoalMet = false): string {
  const action = !doneToday ? '기록' : habit.cadence === 'daily' && habit.target_count > 1 ? '기록 조절' : '기록 취소';
  const label = `${habit.name} ${action}`;
  return weeklyGoalMet ? `${label}, 주간 목표 달성` : label;
}

/** A day marked done from a selection: at least the goal, and never fewer than were already checked in. */
export function doneCount(habit: Pick<CheckInHabit, 'cadence' | 'target_count'>, checkedIn: number): number {
  return habit.cadence === 'weekly' ? 1 : Math.max(checkedIn, habit.target_count);
}

/** Finishing a routine step fills a daily goal, unlike a single +1 check-in. */
export function routineCompletion(habit: Pick<CheckInHabit, 'cadence' | 'target_count'>, todayCount: number, last: boolean) {
  const count = habit.cadence === 'weekly' ? 1 : Math.max(todayCount + 1, habit.target_count);
  const label = count > 1
    ? (last ? `${count}회까지 채우기` : `${count}회까지 채우고 다음`)
    : (last ? '완료하기' : '완료하고 다음');
  return { count, label };
}

/** The message for a tap, including the first time a weekly goal is reached and each extra day after it. */
export function checkInMessage(
  habit: CheckInHabit, progressBefore: number, nextCount: number, dateLabel = '오늘',
): string {
  const name = `‘${habit.name}’`;
  if (nextCount === 0) return `${name} ${dateLabel} 기록을 취소했습니다.`;
  if (habit.cadence === 'weekly') {
    const total = progressBefore + 1;
    const prefix = dateLabel === '오늘' ? '' : `${dateLabel} · `;
    if (progressBefore >= habit.target_count) return `${name} ${prefix}목표 달성 후 추가 기록 · 이번 주 ${total}회`;
    if (total >= habit.target_count) return `${name} ${prefix}주간 목표 달성 · ${total}/${habit.target_count}회`;
    return `${name} ${prefix}이번 주 ${total}/${habit.target_count}회 기록했습니다.`;
  }
  if (habit.target_count === 1) return `${name} ${dateLabel} 기록을 남겼습니다.`;
  return nextCount >= habit.target_count
    ? `${name} ${dateLabel} 목표(${habit.target_count}회)를 달성했습니다!`
    : dateLabel === '오늘'
      ? `${name} ${nextCount}/${habit.target_count}회 기록했습니다.`
      : `${name} ${dateLabel} ${nextCount}/${habit.target_count}회 기록했습니다.`;
}

/**
 * What one tap on a habit does. Daily habits count up to the goal, then a tap undoes today; weekly habits
 * tick once per day. Shared by the habit card, the widget and the habit alert so they never disagree.
 */
export function nextCheckIn(habit: { cadence: 'daily' | 'weekly'; target_count: number }, todayCount: number, progress: number):
  { status: HabitLogStatus | null; count: number; reaches: boolean } {
  const weekly = habit.cadence === 'weekly';
  const done = progress >= habit.target_count;
  const next = weekly ? (todayCount ? 0 : 1) : done ? 0 : todayCount + 1;
  if (next === 0) return { status: null, count: 0, reaches: false };
  return { status: 'completed', count: next, reaches: !done && (weekly ? progress + 1 : next) >= habit.target_count };
}
