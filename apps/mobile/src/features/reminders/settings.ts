import { readPreference, useParsedPreference, writePreference } from '@/features/settings/accountPreferences';

import { defaultReminderSettings, normalizeReminders, type ReminderSettings } from '../../../../../packages/shared/reminderPrefs';

const KEY = 'dayframe-reminder-settings';
function parse(raw: string | null): ReminderSettings {
  try { return normalizeReminders(JSON.parse(raw ?? '{}')); } catch { return defaultReminderSettings; }
}
export const loadReminderSettings = async () => parse(await readPreference(KEY));
export const useReminderSettings = () => useParsedPreference(KEY, parse);
export function setReminderSettings(patch: Partial<ReminderSettings>) {
  void writePreference(KEY, JSON.stringify(patch)).catch(() => {});
}
