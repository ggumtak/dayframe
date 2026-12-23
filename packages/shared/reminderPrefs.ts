// The reminder settings that sync with the account. Read by the app and the MCP server.
export interface ReminderSettings {
  enabled: boolean;
  /** Minutes before a timed task's due time. */
  leadMinutes: 0 | 5 | 10 | 15 | 30 | 60;
  /** Local hour that an all-day task is announced on its day, or null for no alert. */
  allDayHour: number | null;
  /** Local hour for the daily Today digest summary, or null when off. */
  briefingHour?: number | null;
}

export const defaultReminderSettings: ReminderSettings = {
  enabled: true, leadMinutes: 0, allDayHour: 9, briefingHour: 8,
};

export const REMINDER_LEADS = [0, 5, 10, 15, 30, 60] as const;

export function normalizeReminders(value: unknown): ReminderSettings {
  const v = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const hour = (n: unknown, fallback: number | null) =>
    n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 23) ? n : fallback;
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : defaultReminderSettings.enabled,
    leadMinutes: REMINDER_LEADS.find(minutes => minutes === v.leadMinutes) ?? defaultReminderSettings.leadMinutes,
    allDayHour: hour(v.allDayHour, defaultReminderSettings.allDayHour),
    briefingHour: hour(v.briefingHour, defaultReminderSettings.briefingHour ?? null),
  };
}
