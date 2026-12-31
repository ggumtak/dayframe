import type { GestureResponderEvent, PointerEvent } from 'react-native';

import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, isTaskHidden, openFamily, unhideTasks, type useTaskActions } from '@/data/tasks';
import { setTaskReminder } from '@/features/reminders/overrides';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { withoutLinks } from '../../../../../packages/shared/recordCleanup';
import { batchSkip } from './batchSkip';
import { deletePlan } from './batchUndo';
import { type OverdueRow, rowCheck } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deferDelete } from './pendingDeletes';
import { taskLinks } from './taskLinks';
import type { useTaskFlow } from './useTaskFlow';

type Actions = ReturnType<typeof useTaskActions>;

/** The batch bar's own delete. */
function deferOneOffs(tasks: Task[], actions: Actions) {
  const { rootIds, hiddenIds } = deletePlan(tasks, openFamily);
  hideTasks(hiddenIds);
  const pending = deferDelete(rootIds, actions.remove);
  return {
    undo() {
      pending.undo();
      unhideTasks(hiddenIds);
    },
    commit() {
      pending.commit();
      const gone = new Set(hiddenIds);
      taskLinks.set(links => withoutLinks(links, 'task', gone));
      for (const id of hiddenIds) setTaskReminder(id, null);
    },
  };
}

/** Acts on the rows the screen showed, without those that changed since. */
export function deleteOverdue(actions: Actions, rows: readonly OverdueRow[]) {
  const read = (key: readonly unknown[]) => queryClient.getQueryData<Task[]>(key)?.filter(task => !isTaskHidden(task.id));
  const open = read(keys.tasks) ?? [];
  const can = rowCheck({
    open, completed: read(keys.completedTasks), hidden: isTaskHidden,
    pending: queryClient.getMutationCache().findAll({ mutationKey: ['write'], status: 'pending' })
      .map(({ options, state }) => ({ mutationKey: options.mutationKey, status: state.status, variables: state.variables })),
  });
  const now = new Map(open.map(task => [task.id, task]));
  const same = rows.filter(can);
  const take = (effect: OverdueRow['effect']) => same.filter(row => row.effect === effect).map(row => now.get(row.task.id)!);
  const remove = take('delete');
  const skipped = batchSkip(take('skip'), actions);
  const left = rows.length - remove.length - skipped.count;
  if (!remove.length && !skipped.count) {
    showToast(copy.kept(left), { why: 'blocked' });
    return;
  }
  haptic.warning();
  const pending = remove.length ? deferOneOffs(remove, actions) : undefined;
  const done = copy.done(remove.length, skipped.count);
  showToast(left ? `${done} ${copy.kept(left)}` : done, {
    duration: 10_000, actionLabel: '실행 취소',
    onAction: () => { pending?.undo(); skipped.undo(); },
    onDismiss: pending?.commit,
  });
}

/** 모두 완료 for the rows the screen showed, without those that changed since. No cheer: it is tidying up, and needs the width. */
export function completeOverdue(flow: Pick<ReturnType<typeof useTaskFlow>, 'completeOverdue'>, shown: readonly Task[]) {
  const { done, undo } = flow.completeOverdue(shown);
  const left = shown.length - done.length;
  if (!done.length) {
    showToast(copy.kept(left), { why: 'blocked' });
    return;
  }
  haptic.success();
  const message = copy.completed(done.length, done.some(task => task.recurrence_rule));
  showToast(left ? `${message} ${copy.kept(left)}` : message, { duration: 10_000, actionLabel: '실행 취소', onAction: undo });
}

/** Keep just this gesture's rendered action. Web press-in can arrive after a redraw. */
export function heldPress() {
  let held: (() => void) | undefined;
  const cancel = () => { held = undefined; };
  return (run: () => void) => ({
    onPointerDown: () => { held = run; },
    onTouchStart: () => { held = run; },
    onPointerCancel: cancel, onTouchCancel: cancel,
    onPointerLeave: (e: PointerEvent) => { if (e.nativeEvent.buttons) cancel(); },
    onPressOut: (e: GestureResponderEvent) => { if (e.nativeEvent?.touches?.length) cancel(); },
    onPress: (e: GestureResponderEvent) => {
      const native = e?.nativeEvent;
      const direct = !native || ('detail' in native ? native.detail === 0 : !native.touches);
      const action = direct ? run : held;
      cancel();
      action?.();
    },
  });
}
