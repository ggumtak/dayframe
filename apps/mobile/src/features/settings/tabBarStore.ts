import { getPreference, useParsedPreference, writePreference } from './accountPreferences';
import { parseStoredBar, parseTabBar, tabBarPatch, type TabBarConfig } from './tabBar';

const KEY = 'dayframe-tab-bar-v1';
export const getTabBarConfig = () => parseTabBar(getPreference(KEY));
export function setTabBarConfig(next: TabBarConfig): void {
  const old = parseStoredBar(getPreference(KEY));
  const patch = tabBarPatch(old, next);
  if (!Object.keys(patch).length) return;
  void writePreference(KEY, JSON.stringify(patch)).catch(() => {});
}
export const useTabBarConfig = () => useParsedPreference(KEY, parseTabBar);
