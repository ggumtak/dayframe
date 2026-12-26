import { HabitSteps } from '@/features/habitSteps/HabitSteps';
import { memo, useCallback, useMemo } from 'react';

import { SortableList } from '@/components/SortableList';
import type { useHabitDetails } from '@/data/habits';
import { type HabitDay, HabitListRow, useHabitDays } from '@/features/habits/TodayHabits';
import { type TaskListModel, useTaskRowRenderers } from '@/features/tasks/TaskList';
import type { TodayEntry } from '@/features/tasks/todayOrder';
import type { Habit, Task } from '@/lib/shared';

import type { HabitCue } from './listCue';
import { SectionLine } from './SectionLine';

export type TodayListEntry = TodayEntry<Task, Habit>;

/**
 * 오늘's one sortable list: its tasks and, with 오늘 화면 습관 표시 = 할 일 목록, its habits, in one order (todayOrder.ts).
 * Hold and drag moves any row among all the others; hold and release selects a task (multi-select), while habit rows
 * only drag to reorder. Taps, swipes and subtasks are those of `TaskRows` and `TodayHabits`. Not for selection mode,
 * which shows the tasks alone (`TaskRows`).
 */
export const TodayList = memo(function TodayList({
  entries, model, habitDetails, habitDates, onReorder, onStartSelect, badge, focusedTaskId, habitsReadOnly = false, hideDate = false, dayHabits,
  compact, habitCue, activeStepId, eveningFrom,
}: {
  /** The row the 저녁 heading stands above. */
  eveningFrom?: string | null;
  compact?: boolean;
  habitCue?: HabitCue;
  activeStepId?: string;
  /** A day ahead: habit rows are shown, not checked in (they still move in the order). */
  habitsReadOnly?: boolean;
  /** Resolve duplicate-name labels against the whole day, even when only some rows are visible. */
  dayHabits?: Habit[];
  /** Hides the repeated day word on non-today days, showing time only. */
  hideDate?: boolean;
  entries: TodayListEntry[];
  model: TaskListModel;
  habitDetails: ReturnType<typeof useHabitDetails>;
  habitDates: ReadonlyMap<string, string>;
  onReorder: (entries: TodayListEntry[], moved: TodayListEntry) => void;
  /** A task held and released in place (multi-select with it). Left out, the screen's `TaskSelectionContext`. */
  onStartSelect?: (task: Task) => void;
  badge?: import('@/features/tasks/todayList').TodayBadge | null;
  focusedTaskId?: string | null;
}) {
  const habits = useMemo(() => dayHabits ?? entries.flatMap((entry) => (entry.kind === 'habit' ? [entry.habit] : [])), [dayHabits, entries]);
  const { days, sheet } = useHabitDays(habits, habitDetails, habitDates, habitsReadOnly);
  const { renderRow, renderSubtasks, hold } = useTaskRowRenderers({
    model, hideDate, selectedIds: null, onStartSelect, variant: 'today', badge, eveningFrom, focusedTaskId, inSortable: true,
  });
  // A habit without a date for its time zone yet has nothing to show.
  const shown = useMemo(() => entries.filter((entry) => entry.kind === 'task' || days.has(entry.habit.id)), [entries, days]);
  const last = shown.length - 1;

  const canHoldEntry = useCallback((entry: TodayListEntry) => entry.kind === 'task', []);
  const holdEntry = useCallback((entry: TodayListEntry) => {
    if (entry.kind === 'task') hold(entry.task);
  }, [hold]);

  return (
    <>
      <SortableList
        items={shown} keyOf={(entry) => entry.key}
        renderItem={(entry, index) => entry.kind === 'task'
          ? renderRow(entry.task, index === last)
          : <>
              {eveningFrom === entry.key ? <SectionLine title="저녁" /> : null}
              <HabitListRow day={days.get(entry.habit.id) as HabitDay} isLast
                compact={compact} inRun={activeStepId === entry.habit.id}
                cue={habitCue?.id === entry.habit.id ? habitCue.label : undefined} />
            </>}
        renderDetail={(entry, index) => (entry.kind === 'task' ? renderSubtasks(entry.task, index === last) :
          <HabitSteps dated={hideDate} habit={entry.habit} date={days.get(entry.habit.id)!.date} readOnly={habitsReadOnly} divider={index !== last} />)}
        onReorder={onReorder} onHold={holdEntry} canHoldItem={canHoldEntry} />
      {sheet}
    </>
  );
});
