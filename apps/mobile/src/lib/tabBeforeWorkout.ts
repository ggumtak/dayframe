import { isTabName, type TabName } from '../features/settings/tabBar.ts';

type TabPath = '/' | `/${Exclude<TabName, 'index'>}`;
let last: TabName = 'index';

/** Called with each tab that comes to the front. */
export function rememberTab(name: unknown): void {
  if (isTabName(name) && name !== 'workout') last = name;
}

/** Where ← on a live workout goes. It fills the whole 운동 tab, so that is the tab the user came from. */
export function tabBeforeWorkout(): TabPath {
  return last === 'index' ? '/' : `/${last}`;
}
