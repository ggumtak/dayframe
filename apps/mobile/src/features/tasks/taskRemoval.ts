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
import { onRelease, type OverduePlan } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deferDelete } from './pendingDeletes';
import { completedRows } from './taskKind';
import { taskLinks } from './taskLinks';

export const SECOND_TAP_MS = 600;
let deletedAllAt = -Infinity;
type Actions = ReturnType<typeof useTaskActions>;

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

export function deleteOverdue(actions: Actions, plan: OverduePlan, all = false) {
  if (all) {
    const now = performance.now();
    if (now - deletedAllAt < SECOND_TAP_MS) return;
    deletedAllAt = now;
  }
  const visible = (task: Task) => !isTaskHidden(task.id);
  const { remove, skip } = onRelease(plan, {
    open: (queryClient.getQueryData<Task[]>(keys.tasks) ?? []).filter(visible),
    completed: completedRows(queryClient).filter(visible),
  });
  const skipped = batchSkip(skip, actions);
  const left = plan.left + plan.chosen.length - remove.length - skipped.count;
  if (!remove.length && !skipped.count) {
    showToast(left ? copy.kept(left) : copy.none, { why: 'blocked' });
    return;
  }
  haptic.warning();
  const pending = remove.length ? deferOneOffs(remove, actions) : undefined;
  const done = all && !skipped.count ? copy.doneAll(remove.length) : copy.done(remove.length, skipped.count);
  showToast(left ? `${done} · ${copy.kept(left)}` : done, {
    duration: 10_000, actionLabel: '실행 취소',
    onAction: () => { pending?.undo(); skipped.undo(); },
    onDismiss: pending?.commit,
  });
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
