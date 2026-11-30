import { readPreference, useParsedPreference, writePreference } from '@/features/settings/accountPreferences';

import { defaultReminderSettings, type ReminderSettings } from './plan';

const KEY = 'dayframe-reminder-settings';
function parse(raw: string | null): ReminderSettings {
  try {
    const v = JSON.parse(raw ?? '{}');
    const hour = (n: unknown, fallback: number | null) =>
      n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 23) ? n : fallback;
    return {
      enabled: typeof v.enabled === 'boolean' ? v.enabled : defaultReminderSettings.enabled,
      leadMinutes: [0, 5, 10, 15, 30, 60].includes(v.leadMinutes) ? v.leadMinutes : defaultReminderSettings.leadMinutes,
      allDayHour: hour(v.allDayHour, defaultReminderSettings.allDayHour),
      briefingHour: hour(v.briefingHour, defaultReminderSettings.briefingHour ?? null),
    };
  } catch { return defaultReminderSettings; }
}
export const loadReminderSettings = async () => parse(await readPreference(KEY));
export const useReminderSettings = () => useParsedPreference(KEY, parse);
export function setReminderSettings(patch: Partial<ReminderSettings>) {
  void writePreference(KEY, JSON.stringify(patch)).catch(() => {});
}
