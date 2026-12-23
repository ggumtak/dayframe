import { blockMeditation } from '@/features/meditation/transport';
import { queryClient } from '@/data/client';
import { hasUnpublishedStart } from '@/data/focus';
import { keys } from '@/data/keys';
import type { FocusSession } from '@/lib/shared';
import { createLocalStore } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { runCopy } from './copy';
import { parseRun, type TaskRun } from './model';

export const taskRun = createLocalStore<TaskRun | null>({
  key: 'dayframe-task-run-v1', accountScoped: true, initial: null, parse: parseRun,
});

export function ownsSession(session: string) {
  return taskRun.get()?.session === session;
}

export function blockHabitRun() {
  if (blockMeditation()) return true;
  const run = taskRun.get();
  const active = run && run.index < run.steps.length;
  const sessions = queryClient.getQueryData<FocusSession[]>(keys.focus);
  if (!active && !sessions?.some(s => s.status === 'running' && s.task_id)
    && !hasUnpublishedStart(sessions ?? [], true)) return false;
  showToast(active ? runCopy.inRun : runCopy.busy, { why: 'blocked' });
  return true;
}

// The controller sits below the focus runtime, so it lends its view of the run to taps that start focus.
type Claim = (taskId: string, advance: boolean) => boolean;
let claim: Claim | null = null;
/** True when a waiting run took the tap: its own next step advances (if asked), any other task is refused. */
export const claimRunTap: Claim = (taskId, advance) => claim?.(taskId, advance) ?? false;
export function lendRunTap(handler: Claim) {
  claim = handler;
  return () => { if (claim === handler) claim = null; };
}

// The JS habit runner is modal and has no native engine state.
let modals = 0;
export const habitModalOpen = () => modals > 0;
export function trackHabitModal() {
  modals++;
  return () => { modals--; };
}
