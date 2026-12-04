import { memo, useCallback } from 'react';

import { SortableList } from '@/components/SortableList';
import type { useHabitDetails } from '@/data/habits';
import { type HabitDay, HabitListRow, useHabitDays } from '@/features/habits/TodayHabits';
import { type TaskListModel, useTaskRowRenderers } from '@/features/tasks/TaskList';
import type { TodayEntry } from '@/features/tasks/todayOrder';
import type { Habit, Task } from '@/lib/shared';

export type TodayListEntry = TodayEntry<Task, Habit>;

/**
 * 오늘's one sortable list: its tasks and, with 오늘 화면 습관 표시 = 할 일 목록, its habits, in one order (todayOrder.ts).
 * Hold and drag moves any row among all the others; hold and release selects a task (multi-select) or opens a habit's
 * HabitAdjustSheet. Taps, swipes and subtasks are those of `TaskRows` and `TodayHabits`. Not for selection mode, which
 * shows the tasks alone (`TaskRows`).
 */
export const TodayList = memo(function TodayList({
  entries, model, habitDetails, habitDates, onReorder, onStartSelect, onHoldHabit, nowTaskId, focusedTaskId, habitsReadOnly = false, hideDate = false,
}: {
  /** A day ahead: habit rows are shown, not checked in (they still move in the order). */
  habitsReadOnly?: boolean;
  /** Hides the repeated day word on non-today days, showing time only. */
  hideDate?: boolean;
  entries: TodayListEntry[];
  model: TaskListModel;
  habitDetails: ReturnType<typeof useHabitDetails>;
  habitDates: ReadonlyMap<string, string>;
  onReorder: (entries: TodayListEntry[], moved: TodayListEntry) => void;
  /** A task held and released in place (multi-select with it). Left out, the screen's `TaskSelectionContext`. */
  onStartSelect?: (task: Task) => void;
  /** A habit held and released in place; HabitAdjustSheet by default. */
  onHoldHabit?: (habit: Habit) => void;
  nowTaskId?: string | null;
  focusedTaskId?: string | null;
}) {
  const habits = entries.flatMap((entry) => (entry.kind === 'habit' ? [entry.habit] : []));
  const { days, sheet } = useHabitDays(habits, habitDetails, habitDates, habitsReadOnly);
  const { renderRow, renderSubtasks, hold } = useTaskRowRenderers({
    model, hideDate, selectedIds: null, onStartSelect, variant: 'today', nowTaskId, focusedTaskId, inSortable: true,
  });
  // A habit without a date for its time zone yet has nothing to show.
  const shown = entries.filter((entry) => entry.kind === 'task' || days.has(entry.habit.id));
  const last = shown.length - 1;

  const holdEntry = useCallback((entry: TodayListEntry) => {
    if (entry.kind === 'task') hold(entry.task);
    else if (onHoldHabit) onHoldHabit(entry.habit);
    else days.get(entry.habit.id)?.adjust();
  }, [hold, onHoldHabit, days]);

  return (
    <>
      <SortableList
        items={shown} keyOf={(entry) => entry.key}
        renderItem={(entry, index) => entry.kind === 'task'
          ? renderRow(entry.task, index === last)
          : <HabitListRow day={days.get(entry.habit.id) as HabitDay} isLast={index === last} />}
        renderDetail={(entry, index) => (entry.kind === 'task' ? renderSubtasks(entry.task, index === last) : null)}
        onReorder={onReorder} onHold={holdEntry} />
      {sheet}
    </>
  );
});
