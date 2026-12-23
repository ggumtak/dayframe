/**
 * Personalization preferences for how Dayframe behaves and feels on this device.
 * Kept free of React Native and storage imports so it can be unit-tested directly with Node.
 */

export const COMPLETION_EFFECTS = ['ailey', 'spark', 'off'] as const;
export type CompletionEffect = (typeof COMPLETION_EFFECTS)[number];
export const COMPLETION_LABELS = { ailey: '에일리', spark: '반짝임만', off: '끄기' } as const;

export const DENSITIES = ['compact', 'default', 'comfortable'] as const;
export type Density = (typeof DENSITIES)[number];

export const SWIPE_ACTIONS = ['complete', 'tomorrow', 'schedule', 'focus', 'none'] as const;
export type SwipeAction = (typeof SWIPE_ACTIONS)[number];

export const SWIPE_RIGHT_SECONDARIES = ['delete', 'schedule', 'tomorrow', 'focus', 'none'] as const;
export type SwipeRightSecondary = (typeof SWIPE_RIGHT_SECONDARIES)[number];

export const STARTUP_TABS = ['index', 'inbox', 'upcoming', 'habits', 'focus', 'growth', 'workout', 'diary', 'last'] as const;
export type StartupTab = (typeof STARTUP_TABS)[number];

/** The red dot on the 오늘 tab: while anything is overdue, or never. */
export const TODAY_BADGE_MODES = ['overdue', 'off'] as const;
export type TodayBadgeMode = (typeof TODAY_BADGE_MODES)[number];
/** Older versions wrote 'all', which has always drawn the dot exactly like 'overdue'. */
const LEGACY_BADGE_MODES: Readonly<Record<string, TodayBadgeMode>> = { all: 'overdue' };

/** `top` and `bottom` draw the habits as a row of circles; `list` puts them in the task list as rows to tick. */
export const FOCUS_SOUNDS = ['earphones', 'alert', 'off'] as const;
export type FocusSound = (typeof FOCUS_SOUNDS)[number];

/**
 * Other apps' notifications while focusing and during routine runs (집중 · 루틴 중 알림): put away those of apps that
 * are not allowed (default), turn Do Not Disturb on, or leave them alone.
 */
export const FOCUS_QUIET_MODES = ['hide', 'dnd', 'off'] as const;
export type FocusQuiet = (typeof FOCUS_QUIET_MODES)[number];

export const TODAY_HABITS_POSITIONS = ['top', 'bottom', 'list', 'hidden'] as const;
export type TodayHabitsPosition = (typeof TODAY_HABITS_POSITIONS)[number];

export const START_OF_WEEK_OPTIONS = ['monday', 'sunday'] as const;
export type StartOfWeek = (typeof START_OF_WEEK_OPTIONS)[number];

export const TIME_FORMATS = ['12h', '24h'] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

export const DAY_START_HOUR_MIN = 0;
export const DAY_START_HOUR_MAX = 5;
export const FOCUS_DAILY_GOAL_MIN = 0;
export const FOCUS_DAILY_GOAL_MAX = 600;
export const MAX_QUICK_ADD_PRESETS = 12;

export const DEFAULT_QUICK_ADD_PRESETS: readonly string[] = [
  '오늘',
  '내일',
  '저녁 7시',
  '30분간',
  '매일',
];

export interface PersonalPrefs {
  /** Hour (0..5) when a new logical day begins; e.g. 2 means 00:00–01:59 still counts as yesterday. */
  dayStartHour: number;
  startOfWeek: StartOfWeek;
  timeFormat: TimeFormat;
  density: Density;
  completionEffect: CompletionEffect;
  /** Retired (rows show title + one meta, DESIGN rule 19): no setting and no row reads it. Still parsed. */
  showNotePreview: boolean;
  /** Revealed when dragging right (left side of the row). Default `'complete'` matches existing swipe gesture. */
  swipeLeft: SwipeAction;
  /** Primary action revealed when dragging left (right side of the row). */
  swipeRightPrimary: SwipeAction;
  /** Secondary action revealed when dragging left (right side of the row). */
  swipeRightSecondary: SwipeRightSecondary;
  startupTab: StartupTab;
  todayBadgeMode: TodayBadgeMode;
  /** Placement of the habit circles on the Today screen: under the list by default. */
  todayHabitsPosition: TodayHabitsPosition;
  /** Retired: the 오늘 day bar is gone (the hairline under the date shows progress). Still parsed so stored values read. */
  showTodayFocusStrip: boolean;
  /** Retired: no setting reads it. Still parsed so stored values read. */
  showAllDoneArt: boolean;
  quickAddDefaultProjectId: string | null;
  quickAddKeepOpen: boolean;
  quickAddPresets: string[];
  /** Daily focus target in minutes (0..600; 0 disables the daily goal). */
  focusDailyGoalMinutes: number;
  focusKeepAwake: boolean;
  /**
   * Retired: folded into `focusQuiet` (its 방해금지 켜기). Not migrated: it defaulted to on and was saved with every
   * other preference, so "on" never said the owner chose it. Still parsed so stored values read.
   */
  focusDnd: boolean;
  /** Other apps' notifications while focusing (every mode, not on a pause or a break) and during routine runs. */
  focusQuiet: FocusQuiet;
  /** 휴식 · 일시정지 중에도 숨기기: `focusQuiet` lasts the whole focus session, through pauses (capped) and breaks. */
  focusQuietBreaks: boolean;
  /** 오늘 루틴 완료까지 유지: keeps `focusQuiet` active while any of today's routines remain open (except long break). */
  focusQuietUntilRoutinesDone: boolean;
  /** 오늘 루틴 완료까지 계속 차단: blocks chosen apps while any of today's routines remain open (except long break). */
  focusBlockUntilRoutinesDone: boolean;
  /**
   * The sound as a focus round or a break ends: a soft chime at media volume with earphones only, the
   * notification sound, or none.
   */
  focusSound: FocusSound;
  /** The running timer as a small pill over other apps (Android, with 다른 앱 위에 표시 allowed). */
  focusOverlay: boolean;
  singleKeyShortcuts: boolean;
}

export const DEFAULT_PERSONAL_PREFS: PersonalPrefs = {
  dayStartHour: 0,
  startOfWeek: 'monday',
  timeFormat: '12h',
  density: 'default',
  completionEffect: 'ailey',
  showNotePreview: false,
  swipeLeft: 'complete',
  swipeRightPrimary: 'schedule',
  swipeRightSecondary: 'delete',
  startupTab: 'index',
  todayBadgeMode: 'overdue',
  todayHabitsPosition: 'bottom',
  showTodayFocusStrip: false,
  showAllDoneArt: true,
  quickAddDefaultProjectId: null,
  quickAddKeepOpen: false,
  quickAddPresets: [...DEFAULT_QUICK_ADD_PRESETS],
  focusDailyGoalMinutes: 60,
  focusKeepAwake: true,
  focusDnd: true,
  focusQuiet: 'hide',
  focusQuietBreaks: false,
  focusQuietUntilRoutinesDone: false,
  focusBlockUntilRoutinesDone: false,
  focusSound: 'earphones',
  focusOverlay: true,
  singleKeyShortcuts: true,
};

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeProjectId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePresets(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_QUICK_ADD_PRESETS];
  if (value.length === 0) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 40);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
    if (cleaned.length >= MAX_QUICK_ADD_PRESETS) break;
  }
  return cleaned.length > 0 ? cleaned : [...DEFAULT_QUICK_ADD_PRESETS];
}

/**
 * The two buttons a left swipe reveals never do the same thing: a second button equal to the first (saved by an older
 * version, or arriving from another phone) reads as 끄기.
 */
function distinctSecondary(primary: SwipeAction, secondary: SwipeRightSecondary): SwipeRightSecondary {
  return secondary !== 'none' && secondary === primary ? 'none' : secondary;
}

/** Validates and clamps any untrusted object into a complete `PersonalPrefs`. */
export function normalizePersonalPrefs(value: unknown): PersonalPrefs {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
  return {
    dayStartHour: clampInt(source.dayStartHour, DAY_START_HOUR_MIN, DAY_START_HOUR_MAX, DEFAULT_PERSONAL_PREFS.dayStartHour),
    startOfWeek: oneOf(source.startOfWeek, START_OF_WEEK_OPTIONS, DEFAULT_PERSONAL_PREFS.startOfWeek),
    timeFormat: oneOf(source.timeFormat, TIME_FORMATS, DEFAULT_PERSONAL_PREFS.timeFormat),
    completionEffect: oneOf(source.completionEffect, COMPLETION_EFFECTS, DEFAULT_PERSONAL_PREFS.completionEffect),
    density: oneOf(source.density, DENSITIES, DEFAULT_PERSONAL_PREFS.density),
    showNotePreview: bool(source.showNotePreview, DEFAULT_PERSONAL_PREFS.showNotePreview),
    swipeLeft: oneOf(source.swipeLeft, SWIPE_ACTIONS, DEFAULT_PERSONAL_PREFS.swipeLeft),
    swipeRightPrimary: oneOf(source.swipeRightPrimary, SWIPE_ACTIONS, DEFAULT_PERSONAL_PREFS.swipeRightPrimary),
    swipeRightSecondary: distinctSecondary(
      oneOf(source.swipeRightPrimary, SWIPE_ACTIONS, DEFAULT_PERSONAL_PREFS.swipeRightPrimary),
      oneOf(source.swipeRightSecondary, SWIPE_RIGHT_SECONDARIES, DEFAULT_PERSONAL_PREFS.swipeRightSecondary),
    ),
    startupTab: source.startupTab === 'skin' ? 'habits' : oneOf(source.startupTab, STARTUP_TABS, DEFAULT_PERSONAL_PREFS.startupTab),
    todayBadgeMode: oneOf(
      typeof source.todayBadgeMode === 'string' ? LEGACY_BADGE_MODES[source.todayBadgeMode] ?? source.todayBadgeMode : undefined,
      TODAY_BADGE_MODES,
      DEFAULT_PERSONAL_PREFS.todayBadgeMode,
    ),
    todayHabitsPosition: oneOf(source.todayHabitsPosition, TODAY_HABITS_POSITIONS, DEFAULT_PERSONAL_PREFS.todayHabitsPosition),
    showTodayFocusStrip: bool(source.showTodayFocusStrip, DEFAULT_PERSONAL_PREFS.showTodayFocusStrip),
    showAllDoneArt: bool(source.showAllDoneArt, DEFAULT_PERSONAL_PREFS.showAllDoneArt),
    quickAddDefaultProjectId: normalizeProjectId(source.quickAddDefaultProjectId),
    quickAddKeepOpen: bool(source.quickAddKeepOpen, DEFAULT_PERSONAL_PREFS.quickAddKeepOpen),
    quickAddPresets: normalizePresets(source.quickAddPresets),
    focusDailyGoalMinutes: clampInt(
      source.focusDailyGoalMinutes,
      FOCUS_DAILY_GOAL_MIN,
      FOCUS_DAILY_GOAL_MAX,
      DEFAULT_PERSONAL_PREFS.focusDailyGoalMinutes,
    ),
    focusKeepAwake: bool(source.focusKeepAwake, DEFAULT_PERSONAL_PREFS.focusKeepAwake),
    focusDnd: bool(source.focusDnd, DEFAULT_PERSONAL_PREFS.focusDnd),
    focusQuiet: oneOf(source.focusQuiet, FOCUS_QUIET_MODES, DEFAULT_PERSONAL_PREFS.focusQuiet),
    focusQuietBreaks: bool(source.focusQuietBreaks, DEFAULT_PERSONAL_PREFS.focusQuietBreaks),
    focusQuietUntilRoutinesDone: bool(
      source.focusQuietUntilRoutinesDone,
      DEFAULT_PERSONAL_PREFS.focusQuietUntilRoutinesDone,
    ),
    focusBlockUntilRoutinesDone: bool(
      source.focusBlockUntilRoutinesDone,
      DEFAULT_PERSONAL_PREFS.focusBlockUntilRoutinesDone,
    ),
    focusSound: oneOf(source.focusSound, FOCUS_SOUNDS, DEFAULT_PERSONAL_PREFS.focusSound),
    focusOverlay: bool(source.focusOverlay, DEFAULT_PERSONAL_PREFS.focusOverlay),
    singleKeyShortcuts: bool(source.singleKeyShortcuts, DEFAULT_PERSONAL_PREFS.singleKeyShortcuts),
  };
}

/** Reads stored JSON; anything missing or unreadable yields the default preferences. */
export function parsePersonalPrefs(raw: string | null | undefined): PersonalPrefs {
  if (!raw) return DEFAULT_PERSONAL_PREFS;
  try {
    return normalizePersonalPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_PERSONAL_PREFS;
  }
}

/** Merges a partial update into existing preferences and clamps/validates every field. */
export function mergePersonalPrefs(current: PersonalPrefs, patch: Partial<PersonalPrefs>): PersonalPrefs {
  return normalizePersonalPrefs({ ...current, ...patch });
}

/**
 * Which settings screen owns each preference. A screen's 기본값으로 되돌리기 resets exactly its own group, and every
 * live preference belongs to one group (prefs.test.ts checks both).
 */
export const PREF_GROUPS = {
  today: ['dayStartHour', 'startOfWeek', 'timeFormat', 'todayHabitsPosition', 'todayBadgeMode'],
  gestures: ['quickAddDefaultProjectId', 'quickAddKeepOpen', 'quickAddPresets', 'swipeLeft', 'swipeRightPrimary', 'swipeRightSecondary'],
  focus: [
    'focusDailyGoalMinutes', 'focusKeepAwake', 'focusQuiet', 'focusQuietBreaks',
    'focusQuietUntilRoutinesDone', 'focusBlockUntilRoutinesDone', 'focusSound', 'focusOverlay',
  ],
  appearance: ['density', 'completionEffect'],
  tabBar: ['startupTab'],
  keyboard: ['singleKeyShortcuts'],
} as const satisfies Record<string, readonly (keyof PersonalPrefs)[]>;
export type PrefGroup = keyof typeof PREF_GROUPS;

/** Parsed for stored values but shown and read nowhere. */
export const RETIRED_PREFS: readonly (keyof PersonalPrefs)[] = ['showNotePreview', 'showTodayFocusStrip', 'showAllDoneArt', 'focusDnd'];

/** The default values of one group, as a patch for `setPersonalPrefs`. */
export function groupDefaults(group: PrefGroup): Partial<PersonalPrefs> {
  const keys: readonly (keyof PersonalPrefs)[] = PREF_GROUPS[group];
  return Object.fromEntries(keys.map((key) => [key, DEFAULT_PERSONAL_PREFS[key]])) as Partial<PersonalPrefs>;
}

/** True when every preference of the group holds its default (the reset button has nothing to do). */
export function groupIsDefault(prefs: PersonalPrefs, group: PrefGroup): boolean {
  const keys: readonly (keyof PersonalPrefs)[] = PREF_GROUPS[group];
  return keys.every((key) => JSON.stringify(prefs[key]) === JSON.stringify(DEFAULT_PERSONAL_PREFS[key]));
}
