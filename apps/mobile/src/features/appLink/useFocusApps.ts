import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import type { FocusTarget } from '@/features/focus/runtime';
import { guardSettings } from '@/features/focusGuard/settings';
import { getHabitMetaMap, subscribeHabitMeta } from '@/features/habits/habitMeta';
import type { FocusSession } from '@/lib/shared';

import { appOpener, openTaskApp } from './launch';
import { habitApps, type PendingOpen, pendingOpen } from './model';
import { taskApps } from './taskApps';

const subscribe = (listener: () => void) => {
  const stops = [taskApps.subscribe(listener), subscribeHabitMeta(listener)];
  return () => stops.forEach(stop => stop());
};

/** Gives 집중 앱 차단 the owner's list without the apps linked to `target`, the task or habit in focus (or on its break). */
export function useGuardChoices(target: FocusTarget): void {
  const choices = guardSettings.useValue();
  const kind = target?.kind, id = target?.id;
  // One string, so the focus runtime renders again only when these apps change.
  const read = useCallback(() => (!id ? '' : kind === 'task' ? taskApps.get()[id]?.app ?? ''
    : habitApps(getHabitMetaMap()[id]).map(link => link.app).join('\n')), [kind, id]);
  const apps = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    appOpener.setFocused(apps ? apps.split('\n') : []);
  }, [apps, choices]);
}

type Start = (override?: { target?: FocusTarget }) => boolean;

/**
 * `start` for the owner's own taps: once the session it began is on screen (so the timer, the guard and the
 * notification are set while Dayframe still runs), the task's app opens. Breaks ending, resumes and widgets use the
 * plain `start` and open nothing. Call it after the hooks that hand the running session to the guard.
 */
export function useOpenAppOnStart<T extends Start>(start: T, selected: FocusTarget, running: FocusSession | null): T {
  const pending = useRef<PendingOpen | null>(null);
  useEffect(() => {
    if (!pending.current) return;
    const { taskId } = pending.current;
    const next = pendingOpen(pending.current, running, Date.now());
    if (next !== 'wait') pending.current = null;
    if (next === 'open') openTaskApp(taskId);
  }, [running]);
  return useCallback((override?: { target?: FocusTarget }) => {
    const at = Date.now();
    const target = override && 'target' in override ? override.target : selected;
    const started = start(override);
    if (started) pending.current = target?.kind === 'task' ? { taskId: target.id, at } : null;
    return started;
  }, [start, selected]) as T;
}
