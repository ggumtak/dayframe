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

/** Minutes before a task's time, or off. Absent means the default from settings. Any whole number of minutes is allowed. */
export type TaskReminder = number | 'off';

export const DAY_MINUTES = 1440;
/** The longest lead the custom picker offers: 30 days. */
export const MAX_LEAD_MINUTES = 30 * DAY_MINUTES;

/** Reads a stored value back. Older versions stored 0, 5, 10, 30 or 60; anything unreadable counts as "not set". */
export function cleanReminder(value: unknown): TaskReminder | undefined {
  if (value === 'off') return 'off';
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return clampLead(value);
}

export const clampLead = (minutes: number) => Math.min(MAX_LEAD_MINUTES, Math.max(0, Math.round(minutes)));

/** A habit's alert, "HH:MM" in the habit's own time zone. */
export const isReminderTime = (time: unknown): time is string =>
  typeof time === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(time);
