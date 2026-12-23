import { openApplication } from 'expo-intent-launcher';
import { router } from 'expo-router';
import { AppState } from 'react-native';

import { guard, guardSettings } from '@/features/focusGuard/settings';
import { lendAppToRun } from '@/features/routineRun/run';
import { registerAccountStoreReset } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { appLinkCopy } from './copy';
import { appName, type LinkedApp } from './model';
import { createOpener } from './opener';
import { taskApps } from './taskApps';

/** Apps can be picked and opened here: Android, with the module that lists them. */
export const appLinksAvailable = !!guard?.listApps;

export const appOpener = createOpener({
  choices: guardSettings.get,
  configure: (apps, scopes) => guard?.configure(apps, scopes),
  allowInRun: lendAppToRun,
  launch: openApplication,
  inFront: () => AppState.currentState === 'active',
  onReturn: (back) => {
    let left = false;
    const watch = AppState.addEventListener('change', (state) => {
      if (state !== 'active') left = true;
      else if (left) back();
    });
    return () => watch.remove();
  },
});

registerAccountStoreReset(appOpener.release);

function openLinked(link: LinkedApp, change: () => void): void {
  if (appOpener.open(link.app) !== 'missing') return;
  showToast(appLinkCopy.missing(appName(link)), { tone: 'error', actionLabel: appLinkCopy.change, onAction: change });
}

/** Opens the app linked to a task, if it has one. The timer is never touched. */
export function openTaskApp(taskId: string): void {
  const link = appLinksAvailable ? taskApps.get()[taskId] : undefined;
  if (link) openLinked(link, () => router.push({ pathname: '/task/[id]', params: { id: taskId } }));
}

export function openHabitApp(habitId: string, link: LinkedApp): void {
  openLinked(link, () => router.push({ pathname: '/habit/[id]', params: { id: habitId } }));
}
