import { selectOverdue } from '@/data/tasks';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';

import { overdueDeleteCopy as copy } from './overdueDeleteCopy';
import { deferOverdue } from './pendingDeletes';

export const SECOND_TAP_MS = 600;
let deletedAllAt = -Infinity;

export function deleteAllOverdue(listed: readonly string[]): void {
  const now = performance.now();
  if (now - deletedAllAt < SECOND_TAP_MS) return;
  deletedAllAt = now;
  deleteOverdue(listed, new Set(listed), true);
}

export function deleteOverdue(listed: readonly string[], ticked: ReadonlySet<string>, everything = false): void {
  const { changes, left } = selectOverdue(listed, ticked);
  if (!changes.length) {
    showToast(left ? copy.kept(left) : copy.none, { why: 'blocked' });
    return;
  }
  haptic.warning();
  const waiting = deferOverdue(changes);
  const skipped = changes.filter(item => item.next).length;
  const done = everything && !skipped ? copy.doneAll(changes.length) : copy.done(changes.length - skipped, skipped);
  showToast(left ? `${done} · ${copy.kept(left)}` : done, {
    duration: 10_000, actionLabel: '실행 취소', onAction: waiting.undo, onDismiss: waiting.commit,
  });
}
