import { type Href, router, useSegments } from 'expo-router';
import { useCallback } from 'react';

import { invalidateAppQueries } from '@/data/client';
import { useDrawerOpen } from '@/features/drawer';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { type TabName, visibleTabs } from '@/features/settings/tabBar';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { haptic } from '@/lib/haptics';
import { emitTabReselect } from '@/lib/tabScroll';
import { showToast, triggerActiveToastAction } from '@/lib/toast';

import { useCurrentScreenContext, useKeyboard, useKeyHandler } from './manager';
import { matchesCombo } from './normalize';
import { tabKey } from './tabKey';
import { type HardwareKeyEvent, KEY_PRIORITY } from './types';

function tabRoute(name: TabName): Href {
  switch (name) {
    case 'index':
      return '/';
    case 'inbox':
      return '/inbox';
    case 'upcoming':
      return '/upcoming';
    case 'habits':
      return '/habits';
    case 'focus':
      return '/focus';
    case 'workout':
      return '/workout';
    case 'growth':
      return '/growth';
    case 'diary':
      return '/diary';
  }
}

export function GlobalShortcuts() {
  const inSkin = useCurrentScreenContext() === 'skin';
  const segments: string[] = useSegments();
  const quickAdd = useQuickAdd();
  const tabConfig = useTabBarConfig();
  const { singleKeyShortcuts } = usePersonalPrefs();
  const drawerOpen = useDrawerOpen();
  const { togglePalette, toggleHelp, blurActiveInput } = useKeyboard();

  const navigateToTab = useCallback(
    (digit: number) => {
      const name = visibleTabs(tabConfig)[digit - 1];
      if (!name) return;
      haptic.tap();
      if (segments[0] === '(tabs)' && (segments[1] ?? 'index') === name) {
        emitTabReselect(name);
      } else {
        router.navigate(tabRoute(name));
      }
    },
    [segments, tabConfig],
  );

  const handleKey = useCallback(
    (event: HardwareKeyEvent): boolean => {
      // Never fire global shortcuts behind an open modal, sheet, overlay, or navigation drawer.
      if (event.modal || drawerOpen) {
        return false;
      }

      const digit =
        event.key.length === 1 && event.key >= '1' && event.key <= '7' ? Number(event.key) : 0;

      // Always active, including while editing inside a page-level text input.
      if (matchesCombo(event, 'mod+k')) {
        if (!event.repeat) togglePalette();
        return true;
      }
      if (matchesCombo(event, 'mod+/') || matchesCombo(event, 'f1')) {
        if (!event.repeat) toggleHelp();
        return true;
      }
      if (matchesCombo(event, 'ctrl+shift+a') || matchesCombo(event, 'ctrl+n')) {
        if (!event.repeat) quickAdd.open();
        return true;
      }
      if (matchesCombo(event, 'mod+f')) {
        if (!event.repeat && segments[0] !== 'search') {
          router.push('/search');
        }
        return true;
      }
      // Settings by Ctrl/Cmd+, works whether or not single-key shortcuts are on.
      if (matchesCombo(event, 'mod+,')) {
        if (!event.repeat && segments[0] !== 'settings') {
          router.push('/settings');
        }
        return true;
      }
      if (digit > 0 && event.alt && !event.ctrl && !event.meta && !event.shift) {
        if (!event.repeat) navigateToTab(digit);
        return true;
      }
      if (event.editing && matchesCombo(event, 'escape')) {
        if (!event.repeat) blurActiveInput();
        return true;
      }

      if (event.editing) {
        return false;
      }

      // Tab / Shift+Tab: the next or previous bottom tab, while a tab screen is in front.
      const tab = tabKey(event, segments, tabConfig);
      if (tab) {
        if (tab.to) {
          haptic.tap();
          router.navigate(tabRoute(tab.to));
        }
        return true;
      }

      // Always active outside text inputs: help (?), modifier undo (Ctrl/Cmd+Z), and back (Escape).
      if (matchesCombo(event, '?')) {
        if (!event.repeat) toggleHelp();
        return true;
      }
      if (matchesCombo(event, 'mod+z')) {
        if (!event.repeat && triggerActiveToastAction()) {
          haptic.tap();
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'escape')) {
        if (!router.canGoBack()) return false;
        if (!event.repeat) router.back();
        return true;
      }

      // Single-key shortcuts respect 설정 → 키보드 단축키.
      if (!singleKeyShortcuts) {
        return false;
      }

      if (matchesCombo(event, 'q')) {
        if (!event.repeat) quickAdd.open();
        return true;
      }
      if (inSkin && (matchesCombo(event, 'n') || matchesCombo(event, 'shift+n'))) return false;
      if (matchesCombo(event, 'n')) {
        if (!event.repeat) {
          if (segments[0] === '(tabs)' && segments[1] === 'habits') {
            router.push('/habit/new');
          } else {
            quickAdd.open();
          }
        }
        return true;
      }
      if (matchesCombo(event, 'shift+n')) {
        if (!event.repeat) router.push('/habit/new');
        return true;
      }
      if (matchesCombo(event, '/')) {
        if (!event.repeat && segments[0] !== 'search') {
          router.push('/search');
        }
        return true;
      }
      if (matchesCombo(event, ',')) {
        if (!event.repeat && segments[0] !== 'settings') {
          router.push('/settings');
        }
        return true;
      }
      if (digit > 0 && !event.ctrl && !event.alt && !event.meta && !event.shift) {
        if (!event.repeat) navigateToTab(digit);
        return true;
      }
      if (matchesCombo(event, 'u')) {
        if (!event.repeat && triggerActiveToastAction()) {
          haptic.tap();
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'r')) {
        if (!event.repeat) {
          haptic.tap();
          void invalidateAppQueries();
          showToast('새로고침했습니다');
        }
        return true;
      }

      return false;
    },
    [blurActiveInput, drawerOpen, inSkin, navigateToTab, quickAdd, segments, singleKeyShortcuts, tabConfig, toggleHelp, togglePalette],
  );

  useKeyHandler(handleKey, { priority: KEY_PRIORITY.global });

  return null;
}
