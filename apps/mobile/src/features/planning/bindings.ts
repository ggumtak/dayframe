import type { Habit } from '@/lib/shared';

import { habitDaysList, normalizeWeekdays } from '../dayType/model.ts';
import type { HabitSchedule } from '../habits/schedule.ts';

import { bindRole, boundHabitId, planningBindings, type PlanningExtrasBook, type PlanningRole } from './extras.ts';

export type BindProblem = 'archived' | 'notDaily' | 'notStarted' | 'restricted' | 'otherRole';
export type BindableHabit = Pick<Habit, 'id' | 'archived_at' | 'cadence' | 'target_count' | 'start_date'>;

/** A planning habit is due every logical day exactly once, so its log alone says whether planning happened. */
export function bindingProblem(habit: BindableHabit, schedule: HabitSchedule | undefined, date: string,
  otherRoleId: string | null): BindProblem | undefined {
  if (habit.archived_at) return 'archived';
  if (habit.cadence !== 'daily' || habit.target_count !== 1) return 'notDaily';
  if (habit.start_date > date) return 'notStarted';
  if (habitDaysList(schedule?.days).length || normalizeWeekdays(schedule?.weekdays)) return 'restricted';
  if (habit.id === otherRoleId) return 'otherRole';
}

/** Runtime check for an existing binding. A restriction added later is the owner's choice, not a reason to drop it. */
export function stillCompatible(habit: BindableHabit) {
  return habit.cadence === 'daily' && habit.target_count === 1;
}

/**
 * The bound ids taken out of the ordinary habit list, routine lock and widget: a live bound habit, or any bound
 * id while the habit list is still loading. An incompatible one stays an ordinary habit (its role shows a
 * repair row) so it never vanishes from Today. Archived and deleted ones are not in those lists anyway.
 */
export function pinnedPlanningIds(ids: readonly (string | null)[], habits: readonly BindableHabit[] | undefined): string[] {
  return ids.filter((id): id is string => !!id
    && (!habits || habits.some(habit => habit.id === id && !habit.archived_at && stillCompatible(habit))));
}

/**
 * The one explicit binding path for the settings screen and, later, the assistant and MCP adapters.
 * Never discovers habits by title and never creates one. Returns the book unchanged when nothing changes.
 */
export function bindPlanningHabit(book: PlanningExtrasBook, role: PlanningRole, habitId: string | null,
  habits: readonly BindableHabit[] | undefined, schedules: Readonly<Record<string, HabitSchedule | undefined>>,
  date: string): PlanningExtrasBook {
  if (habitId !== null) {
    const habit = habits?.find(h => h.id === habitId);
    if (!habit) throw new Error('Unknown habit');
    const other = boundHabitId(planningBindings(book), role === 'morning' ? 'evening' : 'morning');
    const problem = bindingProblem(habit, schedules[habitId], date, other);
    if (problem) throw new Error('Habit cannot be bound: ' + problem);
  }
  return bindRole(book, role, habitId);
}
