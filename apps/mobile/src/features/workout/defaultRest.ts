import { useParsedPreference, writePreference } from '@/features/settings/accountPreferences';
import { warnLocalWrite } from '@/lib/toast';

import { parseRest } from './register';

/** 기본 휴식: what a new exercise starts with. Kept with the account's other settings, so every phone has the same one. */
const KEY = 'dayframe-workout-rest';
export const useDefaultRest = () => useParsedPreference(KEY, parseRest);
export function setDefaultRest(seconds: number) {
  void writePreference(KEY, String(seconds)).catch(() => warnLocalWrite('write'));
}
