import type { Project, Task } from '@/lib/shared';

/**
 * Tells the running app that something changed its data from outside the screens: a widget tap or a
 * notification button. The app reloads in response, so its alerts and lists stop showing old state.
 */
const listeners = new Set<() => void>();

export function onExternalChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The open tasks as the server just listed them; `current` turns false once a tap has changed one since. */
export interface FetchedTasks { tasks: Task[]; projects: Project[]; current: () => boolean }

/**
 * What plans the alerts for what the widgets learn or change while no screen of the app does. Set in `src/background.ts`,
 * since the alerts module itself uses the widgets.
 */
export const widgetAlerts: {
  /** Called before a fetch. What it gives plans from the list; null leaves every alert as it is. */
  beforeFetch?: () => Promise<((fetched: FetchedTasks) => Promise<void>) | null>;
  /** One task a widget just added or moved. */
  forTask?: (task: Task) => Promise<void>;
} = {};

/** Whether the app's screens are up (behind another app too): they listen as long as they are mounted. */
export const appIsOpen = () => listeners.size > 0;

export function externalChange(): void {
  listeners.forEach((listener) => listener());
}
