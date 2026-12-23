import { stepTab, type TabBarConfig, type TabName } from '../settings/tabBar.ts';
import { matchesCombo } from './normalize.ts';
import type { HardwareKeyEvent } from './types.ts';

/**
 * Tab / Shift+Tab on a tab screen: the bottom tab to go to. `{}` is ours but stays put (the key is held, or there is no
 * other tab). Null leaves the key alone: another screen is in front, a text field has focus, or something is open on top.
 */
export function tabKey(event: HardwareKeyEvent, segments: readonly string[], config: TabBarConfig): { to?: TabName } | null {
  if (segments[0] !== '(tabs)' || event.editing || event.modal) return null;
  const step = matchesCombo(event, 'tab') ? 1 : matchesCombo(event, 'shift+tab') ? -1 : 0;
  if (!step) return null;
  return event.repeat ? {} : { to: stepTab(config, segments[1] ?? 'index', step) };
}
