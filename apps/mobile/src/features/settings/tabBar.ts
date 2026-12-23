import type { IconName } from '@/components/ui';

import type { TabName } from '../../../../../packages/shared/tabBar.ts';

export * from '../../../../../packages/shared/tabBar.ts';

export const TAB_ICONS: Record<TabName, IconName> = {
  index: 'sun', inbox: 'list', upcoming: 'calendar', habits: 'repeat', focus: 'clock', growth: 'trending-up', workout: 'activity', diary: 'book-open',
};
