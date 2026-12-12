import { getPreference, useParsedPreference, writePreference } from './accountPreferences';
import { parseTabBar, type TabBarConfig } from './tabBar';

const KEY = 'dayframe-tab-bar-v1';
export const getTabBarConfig = () => parseTabBar(getPreference(KEY));
export function setTabBarConfig(next: TabBarConfig): void {
  const old = parseTabBar(getPreference(KEY));
  const patch = Object.fromEntries((['order', 'hidden'] as const)
    .filter((field) => JSON.stringify(old[field]) !== JSON.stringify(next[field]))
    .map((field) => [field, next[field]]));
  void writePreference(KEY, JSON.stringify(patch)).catch(() => {});
}
export const useTabBarConfig = () => useParsedPreference(KEY, parseTabBar);
