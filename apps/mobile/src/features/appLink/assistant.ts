import type { CommandHabitApp, CommandInstalledApp } from '@/features/ai/schemas';

import { appLinkCopy } from './copy';
import type { LinkedApp } from './model';
import { setTaskApp, taskApps } from './taskApps';

/** What 에일리 asks for the app of a task or a habit: one to link, or `clear`. */
type AppChange = CommandHabitApp | 'clear' | undefined;

export const describeApp = (change: AppChange): string[] =>
  !change ? [] : [change === 'clear' ? appLinkCopy.aiClear : appLinkCopy.ai(change.appLabel)];

/** Applies it, and returns the undo steps. */
export function applyTaskApp(taskId: string, change: AppChange): (() => void)[] {
  if (!change) return [];
  const before = taskApps.get()[taskId];
  setTaskApp(taskId, change === 'clear' ? undefined : change);
  return [() => setTaskApp(taskId, before)];
}

/** The apps already linked to tasks, for 에일리 to choose from like the habits' own. */
export const linkedTaskApps = (): CommandInstalledApp[] =>
  Object.values(taskApps.get()).map(({ app, appLabel }: LinkedApp) => ({ package: app, label: appLabel ?? app }));
