/**
 * Which tabs sit in the bottom bar and in what order. 오늘 (`index`) is always first and always shown;
 * the other seven can be reordered or hidden. Hidden tabs keep their screens and are opened from 설정.
 * Kept free of React Native so it can be tested.
 */

import type { IconName } from '@/components/ui';

export const FIXED_TAB = 'index';
// The synced order still belongs to clients that have a dedicated skincare tab.
const STORED_TABS = ['inbox', 'upcoming', 'habits', 'focus', 'growth', 'skin', 'workout', 'diary'] as const;

type StoredTab = (typeof STORED_TABS)[number];
type StoredBar = { order: StoredTab[]; hidden: StoredTab[] };
export const MOVABLE_TABS = STORED_TABS.filter(tab => tab !== 'skin');
export type MovableTab = (typeof MOVABLE_TABS)[number];
export type TabName = typeof FIXED_TAB | MovableTab;

export interface TabBarConfig {
  /** Every movable tab exactly once, in bar order. */
  order: MovableTab[];
  /** The movable tabs left out of the bar, in no particular order. */
  hidden: MovableTab[];
}

export const TAB_LABELS: Record<TabName, string> = {
  index: '할 일', inbox: '목록', upcoming: '예정', habits: '습관', focus: '집중', growth: '성장', workout: '운동', diary: '기록',
};

export const TAB_ICONS: Record<TabName, IconName> = {
  index: 'sun', inbox: 'list', upcoming: 'calendar', habits: 'repeat', focus: 'clock', growth: 'trending-up', workout: 'activity', diary: 'book-open',
};

export const DEFAULT_TAB_BAR: TabBarConfig = { order: [...MOVABLE_TABS], hidden: [] };

export function isMovableTab(value: unknown): value is MovableTab {
  return typeof value === 'string' && (MOVABLE_TABS as readonly string[]).includes(value);
}

/** Any tab in the bar, 오늘 included (a stored last tab, for one). A tab from an earlier version is not one. */
export function isTabName(value: unknown): value is TabName {
  return value === FIXED_TAB || isMovableTab(value);
}

export function resumeTab(value: unknown): TabName | undefined {
  return value === 'skin' ? 'habits' : isTabName(value) ? value : undefined;
}

/** Validate individual fields without expanding partial orders during backup. */
export function storedTabs(value: unknown): StoredTab[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is StoredTab => STORED_TABS.includes(item)))];
}

/**
 * Makes any stored or half-built value a complete config: unknown names and duplicates are dropped,
 * and tabs missing from the order (say, a tab added in a later version) are appended in default order.
 */
function storedBar(value: unknown): StoredBar {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const order = storedTabs(source.order);
  // Respect any custom relative order. Only insert before 기록 on a stock bar.
  const eight = STORED_TABS.filter(name => name !== 'workout');
  const original = eight.filter(name => name !== 'growth' && name !== 'skin');
  const seven = eight.filter(name => name !== 'skin');
  if (!order.length || order.join() === eight.join() || order.join() === original.join() || order.join() === seven.join()) {
    order.splice(0, order.length, ...STORED_TABS);
  }
  for (const tab of [...original, 'growth', 'skin', 'workout'] as const) if (!order.includes(tab)) order.push(tab);
  const hiddenSet = new Set(storedTabs(source.hidden));
  // Each new tab has its own field. Older clients rewriting hidden cannot reset it.
  for (const tab of ['growth', 'skin', 'workout'] as const) {
    if (source[tab + 'Hidden'] === true) hiddenSet.add(tab);
    if (source[tab + 'Hidden'] === false) hiddenSet.delete(tab);
  }
  return { order, hidden: order.filter((tab) => hiddenSet.has(tab)) };
}

function activeBar({ order, hidden }: StoredBar): TabBarConfig {
  return { order: order.filter(isMovableTab), hidden: hidden.filter(isMovableTab) };
}

export function normalizeTabBar(value: unknown): TabBarConfig {
  return activeBar(storedBar(value));
}

export function parseStoredBar(raw: string | null | undefined): StoredBar {
  try {
    return storedBar(raw && JSON.parse(raw));
  } catch {
    return storedBar(null);
  }
}

export function parseTabBar(raw: string | null | undefined): TabBarConfig {
  return activeBar(parseStoredBar(raw));
}

/** Only explicit edits write. Refill active slots around the old client's skincare slot. */
export function tabBarPatch(old: StoredBar, next: TabBarConfig) {
  const previous = storedBar(old);
  const active = activeBar(previous);
  let index = 0;
  const order = previous.order.map(tab => tab === 'skin' ? tab : next.order[index++]);
  const hidden = order.filter(tab => tab === 'skin' ? previous.hidden.includes(tab) : next.hidden.includes(tab));
  return {
    ...(active.order.join() !== next.order.join() && { order }),
    ...(active.hidden.join() !== next.hidden.join() && { hidden }),
    ...Object.fromEntries((['growth', 'workout'] as const)
      .filter(tab => active.hidden.includes(tab) !== next.hidden.includes(tab))
      .map(tab => [tab + 'Hidden', next.hidden.includes(tab)])),
  };
}

/** The tabs shown in the bar, left to right: 오늘 first, then the visible movable tabs. */
export function visibleTabs(config: TabBarConfig): TabName[] {
  return [FIXED_TAB, ...config.order.filter((tab) => !config.hidden.includes(tab))];
}

/** The tab one step after (or before) `current` in the bar, tabs under 더 included, wrapping at the ends. A tab opened
 * while hidden from the bar steps to its first or last tab. Undefined when there is nowhere else to go. */
export function stepTab(config: TabBarConfig, current: string, step: -1 | 1): TabName | undefined {
  const names = visibleTabs(config);
  const at = names.indexOf(current as TabName);
  const next = names[at < 0 ? (step > 0 ? 0 : names.length - 1) : (at + step + names.length) % names.length];
  return next === current ? undefined : next;
}

/** Layout only. Neither overflow nor the currently open screen edits the saved bar.
 * At 320dp the default keeps 할 일, 예정, 습관, 집중, 성장, 운동 and 더. */
export function fitTabs(names: TabName[], width: number, fontScale = 1, measuredLabel = 0) {
  const cell = Math.max(44, Math.ceil(Math.max(25 * Math.min(2, fontScale), measuredLabel)) + 8);
  const capacity = Math.max(2, Math.floor(width / cell));
  if (names.length <= capacity) return { bar: names, more: [] as TabName[] };
  const stock = names.every((name, i) => !i || MOVABLE_TABS.indexOf(name as MovableTab)
    > MOVABLE_TABS.indexOf(names[i - 1] as MovableTab));
  const priorities: TabName[] = stock ? ['index', 'growth', 'habits', 'focus', 'upcoming', 'workout', 'diary', 'inbox']
    : names;
  const keep = new Set([...new Set(priorities)].filter(n => names.includes(n)).slice(0, capacity - 1));
  return { bar: names.filter(n => keep.has(n)), more: names.filter(n => !keep.has(n)) };
}

/** The hidden tabs in their configured order. */
export function hiddenTabs(config: TabBarConfig): MovableTab[] {
  return config.order.filter((tab) => config.hidden.includes(tab));
}

/** Moves a tab one place earlier (-1) or later (+1); a move past either end leaves the config as it is. */
export function moveTab(config: TabBarConfig, tab: MovableTab, delta: -1 | 1): TabBarConfig {
  const from = config.order.indexOf(tab);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= config.order.length) return config;
  const order = [...config.order];
  order.splice(from, 1);
  order.splice(to, 0, tab);
  return normalizeTabBar({ order, hidden: config.hidden });
}

export function setTabHidden(config: TabBarConfig, tab: MovableTab, hidden: boolean): TabBarConfig {
  if (config.hidden.includes(tab) === hidden) return config;
  return normalizeTabBar({ order: config.order, hidden: hidden ? [...config.hidden, tab] : config.hidden.filter((t) => t !== tab) });
}

export function isDefaultTabBar(config: TabBarConfig): boolean {
  return config.hidden.length === 0 && config.order.every((tab, index) => tab === MOVABLE_TABS[index]);
}
