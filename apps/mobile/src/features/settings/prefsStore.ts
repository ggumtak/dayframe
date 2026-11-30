import { getPreference, useParsedPreference, writePreference } from './accountPreferences';
import { DEFAULT_PERSONAL_PREFS, mergePersonalPrefs, parsePersonalPrefs, type PersonalPrefs } from './prefs';

const KEY = 'dayframe-personal-prefs-v1';
export const usePersonalPrefs = () => useParsedPreference(KEY, parsePersonalPrefs);
export const getPersonalPrefs = () => parsePersonalPrefs(getPreference(KEY));

export function setPersonalPrefs(patch: Partial<PersonalPrefs>): void {
  const next = mergePersonalPrefs(getPersonalPrefs(), patch);
  const fields = Object.fromEntries(Object.keys(patch).map((key) => [key, next[key as keyof PersonalPrefs]]));
  void writePreference(KEY, JSON.stringify(fields)).catch(() => {});
}
export const resetPersonalPrefs = () => writePreference(KEY, JSON.stringify(DEFAULT_PERSONAL_PREFS));
