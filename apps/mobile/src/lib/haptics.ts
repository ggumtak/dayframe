import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { getPreference, usePreference, writePreference } from '@/features/settings/accountPreferences';

const KEY = 'dayframe-haptics-enabled';
export function setHapticsEnabled(next: boolean): void {
  void writePreference(KEY, next ? '1' : '0').catch(() => {});
}
export const useHapticsEnabled = () => usePreference(KEY) !== '0';

const safely = (run: () => Promise<void>) => {
  if (getPreference(KEY) === '0' || Platform.OS === 'web') return;
  run().catch(() => {});
};

/** Small tactile cues; silently skipped when disabled or where the platform has none. */
export const haptic = {
  tap: () => safely(() => Haptics.selectionAsync()),
  light: () => safely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  medium: () => safely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  success: () => safely(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => safely(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
};
