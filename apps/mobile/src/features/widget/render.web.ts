import type { Task } from '@/lib/shared';

import type { StartOfWeek } from '@/features/settings/prefs';
import type { WidgetDoneToday, WidgetFocus, WidgetHabit, WidgetSnapshot } from './items';
import type { WidgetResolution } from './resolution';

// Home-screen widgets exist only on Android.
export async function redrawWidgets(_snapshot?: WidgetSnapshot): Promise<boolean> { return true; }
export async function saveWidget(
  _tasks: Task[],
  _extra?: {
    habits?: WidgetHabit[];
    focus?: WidgetFocus | null;
    calendar?: Record<string, number>;
    doneToday?: WidgetDoneToday;
    projectName?: (task: { id: string; project_id?: string | null }) => string | undefined;
    subtaskLabel?: (taskId: string) => string | undefined;
  },
): Promise<void> {}
export async function leaveAccount(): Promise<{ wall: boolean; widgets: boolean }> { return { wall: true, widgets: true }; }
export async function joinAccount(): Promise<void> {}
export async function saveResolution(_resolution: WidgetResolution | null): Promise<void> {}
export async function widgetTaskChanged(_taskId: string, _task: Task | null, _completedAt?: string): Promise<void> {}
export async function widgetHabitChanged(_habitId: string, _date: string, _todayCount: number,
  _progressOf: (startOfWeek: StartOfWeek) => number): Promise<void> {}
export async function retryPendingQuickAdds(): Promise<void> {}
