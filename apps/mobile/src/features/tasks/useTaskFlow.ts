import { copyTaskApps } from '@/features/appLink/taskApps';
import { kindReader } from '@/features/tasks/useTaskKinds';
import { useCallback, useRef } from 'react';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { completedTasksOnce, hideTasks, isTaskHidden, nextDueAfterComplete, nextPosition, openFamily, unhideTasks, useTaskActions } from '@/data/tasks';
import { setTaskReminder } from '@/features/reminders/overrides';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { dueBucket, dueDate, dueMinutes, formatDue, instantFor, logicalToday, type PlainDate, sameInstant, Temporal } from '@/lib/dates';
import { datePhrase } from '@/lib/occurrences';
import { josa } from '@/lib/josa';
import { nextOccurrence, occurrenceFloor, type Task, type TaskPatch } from '@/lib/shared';
import { getToastSnapshot, showToast } from '@/lib/toast';

import { completionPlan } from '../../../../../packages/shared/completionPlan';
import { deferDelete } from './pendingDeletes';
import { postponeTarget, restoredSchedule, scheduleUndo, seriesPatches, timeChangeScope } from './scheduleUndo';
import { taskWindow } from './nextTask';
import { followersOf } from './taskChain';
import { taskLinks } from './taskLinks';
import { withoutLinks } from '../../../../../packages/shared/recordCleanup';

export { timeChangeScope };

/** A copy beside the original, with its subtasks open again. Null while the kinds are not loaded yet. */
export function duplicateTask(
  create: ReturnType<typeof useTaskActions>['create'], task: Task, children: readonly Task[], tagNames?: string[],
): string | null {
  const kindOf = kindReader([task, ...children]);
  if (!kindOf) return null;
  const allOpen = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
  const siblings = allOpen.filter((item) => (task.parent_task_id
    ? item.parent_task_id === task.parent_task_id
    : !item.parent_task_id && item.project_id === task.project_id));
  const newId = create({
    input: {
      title: task.title,
      notes: task.notes,
      priority: task.priority,
      timezone: task.timezone,
      position: nextPosition(siblings),
      ...(task.parent_task_id ? { parent_task_id: task.parent_task_id } : {
        ...(task.project_id ? { project_id: task.project_id } : {}),
        ...(task.section_id ? { section_id: task.section_id } : {}),
      }),
      ...(task.due_at ? { due_at: task.due_at, all_day: task.all_day } : {}),
      ...(task.recurrence_rule ? { recurrence_rule: task.recurrence_rule, recurrence_mode: task.recurrence_mode } : {}),
      ...(task.recurrence_local_time ? { recurrence_local_time: task.recurrence_local_time } : {}),
      ...(task.duration_minutes ? { duration_minutes: task.duration_minutes } : {}),
    },
    taskKind: kindOf(task.id), tagNames,
  });
  const copies = children.map((child, index) => [child.id,
    create({
      taskKind: kindOf(child.id),
      input: {
        title: child.title,
        notes: child.notes,
        priority: child.priority,
        timezone: child.timezone,
        position: (index + 1) * 1024,
        parent_task_id: newId,
      },
    })] as const);
  copyTaskApps([[task.id, newId], ...copies]);
  return newId;
}

/** Restores `occurrence_at` after `updateTask.onMutate` (async `hold`) finishes, only if `due_at` still matches. */
function patchCachedOccurrenceAt(taskId: string, occurrenceAt: string | null, expectedDueAt: string | null) {
  setTimeout(() => {
    queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
      item.id === taskId && sameInstant(item.due_at, expectedDueAt)
        ? { ...item, occurrence_at: occurrenceAt }
        : item
    )));
  }, 0);
}

/** Formats minutes past midnight as `HH:MM:00` for `recurrence_local_time`. */
export function localTimeString(minutes: number): string {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0') + ':00';
}

/** The schedule fields for moving a task to `date`, keeping or updating its time of day. A null date clears the schedule. */
export function schedulePatch(task: Task, date: PlainDate | null, minutes: number | null | undefined = undefined): TaskPatch {
  if (!date) return { due_at: null, all_day: false, recurrence_rule: null, recurrence_mode: 'schedule', recurrence_local_time: null };
  const time = minutes === undefined ? dueMinutes(task) : minutes;
  const all_day = time === null;
  const patch: TaskPatch = { due_at: instantFor(date, time, task.timezone), all_day };
  if (task.recurrence_rule) patch.recurrence_local_time = all_day ? null : localTimeString(time);
  return patch;
}

/** Formats a task and its subtasks as a Markdown checklist for sharing. */
export function toMarkdownChecklist(task: Task, openSubtasks: Task[], completedSubtasks: Task[] = []): string {
  const lines = [`- [${task.completed_at ? 'x' : ' '}] ${task.title}`];
  if (task.notes?.trim()) {
    for (const line of task.notes.trim().split('\n')) lines.push(`  ${line}`);
  }
  for (const sub of openSubtasks) lines.push(`  - [ ] ${sub.title}`);
  for (const sub of completedSubtasks) lines.push(`  - [x] ${sub.title}`);
  return lines.join('\n');
}

export interface RescheduleOptions {
  /** A repeating task gets the new time for this occurrence only (see `timeChangeScope`). */
  occurrenceOnly?: boolean;
  durationMinutes?: number | null;
  toastMessage?: string;
  /** No toast: the caller shows one of its own (for a batch, or with its own wording) and runs the returned undo. */
  silent?: boolean;
}

/** Task gestures with their feedback: completion (including repeats), rescheduling, skipping, and deletion can be undone from the toast. */
export function useTaskFlow() {
  const recent = useRef<{ action: () => void; count: number; at: number } | null>(null);
  const actions = useTaskActions();

  /**
   * Takes back a completion. A one-off task is reopened; a repeating task has no completed state, so it
   * moves back to the occurrence that was checked off. `expectedNextDueAt` handles rapid undo before the
   * async completion `onMutate` has updated `keys.tasks`.
   */
  const uncomplete = useCallback((task: Task, occurrenceDueAt: string | null, expectedNextDueAt?: string | null) => {
    if (!task.recurrence_rule) {
      actions.reopen(task);
      return;
    }
    if (!occurrenceDueAt) return;
    const current = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === task.id);
    const expected = current?.due_at && !sameInstant(current.due_at, occurrenceDueAt)
      ? current.due_at
      : expectedNextDueAt && !sameInstant(expectedNextDueAt, occurrenceDueAt)
        ? expectedNextDueAt
        : null;
    if (!expected) return;
    actions.update(task.id, { due_at: occurrenceDueAt, expected_due_at: expected, preserve_recurrence: true });
    patchCachedOccurrenceAt(task.id, task.occurrence_at ?? null, occurrenceDueAt);
  }, [actions]);

  /**
   * `onUndo` runs after the toast's 실행 취소 has reopened the task, for a screen that showed it as done. `doneAt` is when
   * it was done, if that was before now, and `requestId` makes a repeated try of the same completion count once.
   */
  const complete = useCallback((task: Task, options?: { onUndo?: () => void; doneAt?: string; requestId?: string }) => {
    // A one-off parent takes its open subtasks with it, so none is left loose in 미분류; a recurring checklist (weekly
    // packing, a review) resets its completed subtasks for the next round. One undo puts all of it back.
    const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const completedTasks = queryClient.getQueryData<Task[]>(keys.completedTasks);
    const plan = completionPlan([task], openTasks, completedTasks ?? []);
    const openDescendants = plan.complete.slice(1);
    const completedChildren = plan.reopen;
    const doneAt = options?.doneAt;
    const next = nextDueAfterComplete(task, doneAt);
    const childNextById = new Map(openDescendants.map((child) => [child.id, nextDueAfterComplete(child, doneAt)]));
    for (const item of plan.complete) actions.complete(item, doneAt, item.id === task.id ? options?.requestId : undefined);
    for (const child of completedChildren) actions.reopen(child);
    let undone = false;
    // Right after a start the checked subtasks may not be known yet. They are reset once they are, without the ones
    // checked since, which belong to the next round.
    if (task.recurrence_rule && !completedTasks) {
      const at = Date.parse(doneAt ?? new Date().toISOString());
      void completedTasksOnce().then((list) => {
        if (undone || !list) return;
        for (const child of completionPlan([task], [], list).reopen) {
          if (Date.parse(child.completed_at ?? '') > at) continue;
          completedChildren.push(child);
          actions.reopen(child);
        }
      });
    }
    const { timeFormat, dayStartHour } = getPersonalPrefs();
    const when = next ? formatDue({ due_at: next, timezone: task.timezone, all_day: task.all_day }, timeFormat, dayStartHour) : null;
    const message = !task.recurrence_rule
      ? (openDescendants.length > 0 ? `하위 작업 ${openDescendants.length}개와 함께 완료했어요.` : task.title + ' · 완료')
      : completedChildren.length > 0
        ? (when ? `다음 일정: ${when} · 하위 작업 ${completedChildren.length}개 체크 해제` : `완료했어요. 하위 작업 ${completedChildren.length}개의 체크를 해제했어요.`)
        : (when ? `다음 일정: ${when}` : '완료했어요. 다음 일정으로 넘어가요.');
    // A task set to start after this one is named, so finishing one hands over to the next.
    const gone = new Set([task.id, ...openDescendants.map((child) => child.id)]);
    const followerId = followersOf(task.id, openTasks.filter((item) => !gone.has(item.id)).map((item) => item.id), taskLinks.get())[0];
    const follower = followerId ? openTasks.find(item => item.id === followerId && taskWindow(item, Date.now()) !== 'elapsed') : undefined;
    const undo = () => {
      undone = true;
      uncomplete(task, task.due_at, next);
      for (const child of openDescendants) uncomplete(child, child.due_at, childNextById.get(child.id));
      for (const child of completedChildren) actions.complete(child);
      options?.onUndo?.();
    };
    // Group only consecutive simple checks from this screen, while the previous Undo is still visible.
    const simple = !task.recurrence_rule && !openDescendants.length && !follower && !options?.onUndo;
    const prior = recent.current;
    const previous = simple && prior && getToastSnapshot().toast?.onAction === prior.action
      && Date.now() - prior.at < 3000 && prior.count < 20 ? prior : null;
    const count = (previous?.count ?? 0) + 1;
    const action = () => {
      undo();
      previous?.action();
    };
    recent.current = simple ? { action, count, at: Date.now() } : null;
    showToast(previous ? '할 일 ' + count + '개 완료' : follower ? '완료 · 다음 할 일 ' + follower.title : message, {
      cheer: true,
      actionLabel: previous ? '모두 취소' : '실행 취소',
      onAction: action,
    });
  }, [actions, uncomplete]);

  /**
   * 지난 일 → 완료: checks off those of `shown` that are still as the screen showed them, as the last thing of yesterday.
   * So 완료한 일 of today keeps to what was done today, and a repeat goes on to today's own occurrence: checked off now, a
   * missed daily task would take today's along. Subtasks go as in `complete`, and `undo` puts back all of it, nothing else.
   */
  const completeOverdue = useCallback((shown: readonly Task[]) => {
    const { dayStartHour } = getPersonalPrefs();
    const open = queryClient.getQueryData<Task[]>(keys.tasks)?.filter((item) => !isTaskHidden(item.id)) ?? [];
    const completed = queryClient.getQueryData<Task[]>(keys.completedTasks);
    const listed = new Map(open.map((item) => [item.id, item]));
    const done = shown.flatMap((was) => {
      const task = listed.get(was.id);
      return task && sameInstant(task.due_at, was.due_at) && task.recurrence_rule === was.recurrence_rule ? [task] : [];
    });
    const lastOfYesterday = (task: Task) => Temporal.Instant.from(instantFor(logicalToday(task.timezone, dayStartHour), null, task.timezone))
      .subtract({ milliseconds: 1 }).toString();
    const plan = completionPlan(done, open, completed ?? []);
    const nextById = new Map<string, string | null>();
    for (const task of plan.complete) {
      // A repeating subtask that is not overdue is done early: from yesterday its next date could be the one it has.
      const doneAt = task.recurrence_rule && dueBucket(task, dayStartHour) !== 'overdue' ? undefined : lastOfYesterday(task);
      nextById.set(task.id, nextDueAfterComplete(task, doneAt));
      actions.complete(task, doneAt);
    }
    for (const child of plan.reopen) actions.reopen(child);
    let undone = false;
    // As in `complete`: right after a start the checked subtasks of a repeat may not be known yet.
    if (!completed && done.some((task) => task.recurrence_rule)) {
      const at = Date.now();
      void completedTasksOnce().then((list) => {
        if (undone || !list) return;
        for (const child of completionPlan(done, [], list).reopen) {
          // Nor one that was completed here a moment ago, with a parent above the repeat.
          if (Date.parse(child.completed_at ?? '') > at || nextById.has(child.id)) continue;
          plan.reopen.push(child);
          actions.reopen(child);
        }
      });
    }
    return {
      done,
      undo: () => {
        undone = true;
        for (const task of plan.complete) uncomplete(task, task.due_at, nextById.get(task.id));
        for (const child of plan.reopen) actions.complete(child);
      },
    };
  }, [actions, uncomplete]);

  const remove = useCallback((task: Task) => {
    // Hide now, delete when the toast leaves, so "undo" never has to recreate anything.
    const ids = [...openFamily(task.id)];
    const deletedSet = new Set(ids);
    hideTasks(ids);
    // Remembered until the toast closes, so a delete cut short by the app closing is finished on the next start.
    const pending = deferDelete([task.id], actions.remove);
    const commitDelete = () => {
      pending.commit();
      taskLinks.set((links) => withoutLinks(links, 'task', deletedSet));
      for (const id of ids) setTaskReminder(id, null);
    };
    showToast(ids.length > 1 ? `하위 작업 ${ids.length - 1}개와 함께 삭제했어요.` : '삭제했어요.', {
      actionLabel: '실행 취소',
      onAction: () => {
        pending.undo();
        unhideTasks(ids);
      },
      onDismiss: commitDelete,
    });
  }, [actions]);

  /**
   * An undo for whatever is about to move `task`'s schedule: it puts back the schedule the task has now, moving a
   * repeating task's occurrence back without touching its series.
   */
  const restoreSchedule = useCallback((task: Task) => () => {
    const current = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === task.id);
    const { patch, then, occurrenceAt } = scheduleUndo(task, current);
    actions.update(task.id, patch);
    if (then) actions.update(task.id, then);
    if (patch.preserve_recurrence || occurrenceAt !== undefined) {
      patchCachedOccurrenceAt(task.id, occurrenceAt ?? null, task.due_at);
    }
  }, [actions]);

  /** 지난 일 → 오늘: moves every overdue task (including nested overdue subtasks) and returns one undo for all of them. */
  const moveOverdueToday = useCallback((overdue: Task[]) => {
    const { dayStartHour } = getPersonalPrefs();
    const allOpen = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const seen = new Set<string>();
    const targets: Task[] = [];
    for (const task of overdue) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      targets.push(task);
    }
    // `actions.rescheduleOverdue()` also moves nested overdue subtasks omitted from top-level `overdue`; snapshot them too.
    for (const task of allOpen) {
      if (seen.has(task.id)) continue;
      if (dueBucket(task, dayStartHour) === 'overdue') {
        seen.add(task.id);
        targets.push(task);
      }
    }
    const undos = targets.map(restoreSchedule);
    actions.rescheduleOverdue();
    return () => {
      for (const undo of undos) undo();
    };
  }, [actions, restoreSchedule]);

  const reschedule = useCallback((task: Task, date: PlainDate | null, minutes?: number | null, options?: RescheduleOptions): (() => void) => {
    const previousSnapshot = {
      due_at: task.due_at,
      all_day: task.all_day,
      recurrence_rule: task.recurrence_rule,
      recurrence_mode: task.recurrence_mode,
      recurrence_local_time: task.recurrence_local_time,
      occurrence_at: task.occurrence_at,
      duration_minutes: task.duration_minutes,
    };
    const durationChanged = options?.durationMinutes !== undefined && options.durationMinutes !== task.duration_minutes;
    const currentMinutes = dueMinutes(task);
    const timeChanged = minutes !== undefined && minutes !== currentMinutes;

    let movedDueAt: string | null = null;
    let movedAllDay = task.all_day;
    let usedPreserve = false;
    const scope = date ? timeChangeScope(task, timeChanged, minutes, !!options?.occurrenceOnly) : 'series';
    if (scope === 'refuse') {
      showToast('반복하는 종일 할 일은 이날만 시간을 정할 수 없어요.', { why: 'blocked' });
      return () => {};
    }

    if (date && task.recurrence_rule && task.due_at && (!timeChanged || scope === 'occurrence')) {
      usedPreserve = true;
      movedDueAt = scope === 'occurrence'
        ? instantFor(date, minutes ?? null, task.timezone)
        : task.recurrence_local_time
          ? date.toZonedDateTime({ timeZone: task.timezone, plainTime: task.recurrence_local_time }).toInstant().toString()
          : instantFor(date, currentMinutes, task.timezone);
      movedAllDay = scope === 'occurrence' ? false : currentMinutes === null;
      actions.update(task.id, { due_at: movedDueAt, expected_due_at: task.due_at, preserve_recurrence: true });
      if (durationChanged) {
        actions.update(task.id, { duration_minutes: options?.durationMinutes ?? null });
      }
    } else {
      const nextPatch = schedulePatch(task, date, minutes);
      if (!('preserve_recurrence' in nextPatch) && durationChanged) {
        nextPatch.duration_minutes = options?.durationMinutes ?? null;
      }
      movedDueAt = 'due_at' in nextPatch ? (nextPatch.due_at ?? null) : null;
      movedAllDay = 'all_day' in nextPatch ? !!nextPatch.all_day : false;
      for (const patch of seriesPatches(task, nextPatch)) actions.update(task.id, patch);
    }

    const undo = () => {
      if (usedPreserve && previousSnapshot.due_at) {
        const current = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === task.id);
        actions.update(task.id, {
          due_at: previousSnapshot.due_at,
          expected_due_at: current?.due_at ?? movedDueAt ?? previousSnapshot.due_at,
          preserve_recurrence: true,
        });
        patchCachedOccurrenceAt(task.id, previousSnapshot.occurrence_at ?? null, previousSnapshot.due_at);
        if (durationChanged) {
          actions.update(task.id, { duration_minutes: previousSnapshot.duration_minutes });
        }
        return;
      }
      for (const patch of restoredSchedule(previousSnapshot)) actions.update(task.id, patch);
      if (durationChanged) actions.update(task.id, { duration_minutes: previousSnapshot.duration_minutes });
    };

    if (options?.silent) return undo;

    if (options?.toastMessage) {
      showToast(options.toastMessage, { actionLabel: '실행 취소', onAction: undo });
      return undo;
    }

    if (!date) {
      if (previousSnapshot.due_at || durationChanged) {
        showToast(previousSnapshot.due_at ? '일정을 지웠어요.' : '소요 시간을 바꿨어요.', {
          actionLabel: '실행 취소',
          onAction: undo,
        });
      }
      return undo;
    }

    const { timeFormat, dayStartHour } = getPersonalPrefs();
    const when = movedDueAt
      ? formatDue({ due_at: movedDueAt, timezone: task.timezone, all_day: movedAllDay }, timeFormat, dayStartHour)
      : null;
    showToast(when ? `일정을 ‘${when}’${josa(when, '으로/로')} 바꿨어요.` : '일정을 바꿨어요.', {
      actionLabel: '실행 취소',
      onAction: undo,
    });
    return undo;
  }, [actions]);

  const postpone = useCallback((task: Task) => {
    const today = logicalToday(task.timezone, getPersonalPrefs().dayStartHour);
    const target = postponeTarget(dueDate(task), today);
    const word = datePhrase(target, today);
    reschedule(task, target, undefined, { toastMessage: `${word}${josa(word, '으로/로')} 옮겼어요.` });
  }, [reschedule]);

  const skipOccurrence = useCallback((task: Task) => {
    if (!task.recurrence_rule || !task.due_at) return;
    const anchorAt = task.recurrence_anchor_at ?? task.due_at;
    let nextDueAt: string;
    try {
      const mode = task.recurrence_mode ?? 'schedule';
      const floor = occurrenceFloor(task, Temporal.Now.instant());
      nextDueAt = nextOccurrence(
        task.recurrence_rule,
        task.timezone,
        anchorAt,
        floor,
        task.all_day,
        task.recurrence_local_time,
        mode,
      );
    } catch {
      return;
    }
    const previousDueAt = task.due_at;
    const previousOccurrenceAt = task.occurrence_at;
    actions.update(task.id, {
      due_at: nextDueAt,
      expected_due_at: previousDueAt,
      preserve_recurrence: true,
    });
    const { timeFormat, dayStartHour } = getPersonalPrefs();
    const when = formatDue({ due_at: nextDueAt, timezone: task.timezone, all_day: task.all_day }, timeFormat, dayStartHour);
    showToast(when ? `이번만 건너뛰었어요 · 다음: ${when}` : '이번만 건너뛰었어요.', {
      actionLabel: '실행 취소',
      onAction: () => {
        const current = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === task.id);
        actions.update(task.id, {
          due_at: previousDueAt,
          expected_due_at: current?.due_at ?? nextDueAt,
          preserve_recurrence: true,
        });
        patchCachedOccurrenceAt(task.id, previousOccurrenceAt ?? null, previousDueAt);
      },
    });
  }, [actions]);

  const duplicate = useCallback((task: Task, options: { openSubtasks?: Task[]; completedSubtasks?: Task[]; tagNames?: string[] } = {}) => {
    const allChildren = [...(options.openSubtasks ?? []), ...(options.completedSubtasks ?? [])];
    const newId = duplicateTask(actions.create, task, allChildren, options.tagNames);
    if (!newId) return;
    showToast(
      allChildren.length
        ? `‘${task.title}’${josa(task.title, '와/과')} 하위 작업 ${allChildren.length}개를 복제했어요.`
        : `‘${task.title}’${josa(task.title, '을/를')} 복제했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => actions.remove(newId),
      },
    );
    return newId;
  }, [actions]);

  const resetChecklist = useCallback((completedSubtasks: Task[]) => {
    if (!completedSubtasks.length) return;
    const targets = [...completedSubtasks];
    for (const sub of targets) actions.reopen(sub);
    showToast('하위 작업 체크를 모두 해제했어요.', {
      actionLabel: '실행 취소',
      onAction: () => {
        const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const sub of targets) {
          const current = openTasks.find((item) => item.id === sub.id) ?? { ...sub, completed_at: null };
          actions.complete(current, sub.completed_at);
        }
      },
    });
  }, [actions]);

  return {
    ...actions, complete, completeOverdue, uncomplete, remove, reschedule, restoreSchedule, moveOverdueToday, postpone, skipOccurrence, duplicate,
    resetChecklist,
  };
}
