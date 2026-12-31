/** Widget names as declared in app.config.ts. Kept apart so screens can name widgets without loading the widget library. */
export const WIDGETS = { today: 'Today', upcoming: 'Upcoming', calendar: 'Calendar', habits: 'Habits', focus: 'Focus', quickAdd: 'QuickAdd', resolution: 'Resolution', diary: 'Diary' } as const;
export type WidgetName = typeof WIDGETS[keyof typeof WIDGETS];

/** Click actions the task handler understands; the rest open the app through deep links. */
export const ACTIONS = {
  complete: 'COMPLETE',
  habit: 'HABIT',
  startFocus: 'START_FOCUS',
  stopFocus: 'STOP_FOCUS',
  extendFocus: 'EXTEND_FOCUS',
  completeFocus: 'COMPLETE_FOCUS',
  calendarMove: 'CALENDAR_MOVE',
  calendarSelect: 'CALENDAR_SELECT',
  refresh: 'REFRESH',
  quickAdd: 'QUICK_ADD',
  repairKind: 'REPAIR_KIND',
  quickAddHabit: 'QUICK_ADD_HABIT',
  postpone: 'POSTPONE',
  rescheduleOverdue: 'RESCHEDULE_OVERDUE',
} as const;
