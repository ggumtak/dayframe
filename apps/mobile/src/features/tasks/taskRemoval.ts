import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, isTaskHidden, openFamily, unhideTasks, type useTaskActions } from '@/data/tasks';
import { taskApps } from '@/features/appLink/taskApps';
import { getOverridesSnapshot, setTaskReminder } from '@/features/reminders/overrides';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { haptic } from '@/lib/haptics';
import type { Tag, Task, TaskTag } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { withoutLinks } from '../../../../../packages/shared/recordCleanup';
import { batchSkip } from './batchSkip';
import { deletePlan } from './batchUndo';
import { overduePlan, type OverdueRow, unchanged } from './overdueDelete';
import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deferDelete } from './pendingDeletes';
import { completedRows } from './taskKind';
import { taskLinks } from './taskLinks';
import { taskPomos } from './taskPomo';

export const SECOND_TAP_MS = 600;
let deletedAllAt = -Infinity;
type Actions = ReturnType<typeof useTaskActions>;

function readCache() {
  const open = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
  const completed = completedRows(queryClient);
  return {
    open, completed, now: Date.now(), dayStartHour: getPersonalPrefs().dayStartHour,
    hidden: new Set([...open, ...completed].filter(t => isTaskHidden(t.id)).map(t => t.id)),
    tags: queryClient.getQueryData<Tag[]>(keys.tags), taskTags: queryClient.getQueryData<TaskTag[]>(keys.taskTags),
    details: [taskLinks.get(), taskApps.get(), taskPomos.get(), getOverridesSnapshot().tasks],
    pending: queryClient.getMutationCache().findAll({ mutationKey: ['write'], status: 'pending' })
      .map(m => ({ mutationKey: m.options.mutationKey, status: m.state.status, variables: m.state.variables })),
  };
}

function deferOneOffs(rows: OverdueRow[], actions: Actions) {
  const { rootIds, hiddenIds } = deletePlan(rows.map(row => row.task), openFamily);
  hideTasks(hiddenIds);
  const gone = new Set(hiddenIds);
  const pending = deferDelete(rootIds, id => {
    if (gone.has(id)) actions.remove(id);
  });
  return {
    undo() {
      pending.undo();
      unhideTasks(hiddenIds);
    },
    commit() {
      // Our own hidden rows are still in the cache. Check once before handing ids to the ordinary delete.
      const cache = readCache();
      for (const id of hiddenIds) cache.hidden.delete(id);
      const approved = new Set(unchanged(rows, cache).flatMap(row => [...row.family]));
      const kept = hiddenIds.filter(id => !approved.has(id));
      for (const id of kept) gone.delete(id);
      if (kept.length) unhideTasks(kept);
      pending.commit();
      if (!gone.size) return;
      taskLinks.set(links => withoutLinks(links, 'task', gone));
      for (const id of gone) setTaskReminder(id, null);
    },
  };
}

/** Take the selection now. A cancelled press never runs the returned action. */
export function prepareOverdueDelete(actions: Actions, listed: readonly string[],
  sheet?: { ticked: ReadonlySet<string>; going: ReadonlySet<string> }) {
  const plan = overduePlan(listed, sheet?.ticked ?? new Set(listed), readCache());
  const picked = plan.chosen.filter(row => !sheet || sheet.going.has(row.task.id));
  return () => {
    if (!sheet) {
      const now = performance.now();
      if (now - deletedAllAt < SECOND_TAP_MS) return;
      deletedAllAt = now;
    }
    const current = unchanged(picked, readCache());
    const remove = current.filter(row => row.effect === 'delete');
    const skipped = batchSkip(current.filter(row => row.effect === 'skip').map(row => row.task), actions);
    const left = plan.left + plan.chosen.length - remove.length - skipped.count;
    if (!remove.length && !skipped.count) {
      showToast(left ? copy.kept(left) : copy.none, { why: 'blocked' });
      return;
    }
    haptic.warning();
    const pending = remove.length ? deferOneOffs(remove, actions) : undefined;
    const done = !sheet && !skipped.count ? copy.doneAll(remove.length) : copy.done(remove.length, skipped.count);
    showToast(left ? `${done} · ${copy.kept(left)}` : done, {
      duration: 10_000, actionLabel: '실행 취소',
      onAction: () => { pending?.undo(); skipped.undo(); },
      onDismiss: pending?.commit,
    });
  };
}

/** Touch and press-in can arrive in either order. Sliding out and back is still one touch. */
export function heldPress() {
  let held: (() => void) | undefined;
  let touching = false;
  let released = false;
  const lift = () => {
    touching = false;
    released = true;
    const mine = held;
    setTimeout(() => { if (held === mine && released) held = undefined; }, 500);
  };
  return (prepare: () => () => void) => {
    const start = () => {
      if (!held || released) held = prepare();
      released = false;
    };
    return {
      onTouchStart: () => { if (!touching) start(); touching = true; },
      onTouchEnd: lift,
      onTouchCancel: () => { touching = false; held = undefined; },
      onPressIn: () => { if (!touching) start(); },
      onPressOut: () => { if (!touching) lift(); },
      onPress: () => {
        const run = held ?? prepare(); // Keyboard or screen reader.
        held = undefined;
        run();
      },
    };
  };
}
