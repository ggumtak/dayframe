// The settings that sync with the account, by the names 에일리 and MCP use for them. The app stores the same values in
// the same fields (preferenceFields.ts), so a change made here reaches every phone as an ordinary synced change.
import { FOCUS_LIMITS, type FocusPrefs, normalizeFocusPrefs } from './focusPrefs.ts';
import { type Fields, joinPreference, splitPreference } from './preferenceFields.ts';
import {
  COMPLETION_EFFECTS, DENSITIES, FOCUS_DAILY_GOAL_MAX, FOCUS_DAILY_GOAL_MIN, FOCUS_SOUNDS, MAX_QUICK_ADD_PRESETS, normalizePersonalPrefs,
  type PersonalPrefs, START_OF_WEEK_OPTIONS, STARTUP_TABS, SWIPE_ACTIONS, SWIPE_RIGHT_SECONDARIES, TIME_FORMATS, TODAY_BADGE_MODES,
  TODAY_HABITS_POSITIONS,
} from './prefs.ts';
import { normalizeReminders, REMINDER_LEADS, type ReminderSettings } from './reminderPrefs.ts';
import { MOVABLE_TABS, type MovableTab, parseStoredBar, parseTabBar, tabBarPatch } from './tabBar.ts';

/** What a setting takes, in a form that can be shown to an assistant as it is. */
export type Takes =
  | { values: readonly (string | number)[] }
  | { boolean: true }
  | { min: number; max: number; off?: null }
  | { list: 'text'; max: number }
  | { list: 'tabs' }
  | { list_id: true };

const yes: Takes = { boolean: true };
const hour: Takes = { min: 0, max: 23, off: null };

/** Settings kept as one plain text each: its key, what is stored, and what an untouched one shows. */
export const PLAIN_SETTINGS = {
  theme_mode: ['dayframe-theme', ['system', 'light', 'dark'], 'system'],
  accent: ['dayframe-accent', ['blue', 'indigo', 'teal', 'amber', 'mono'], 'blue'],
  today_view: ['dayframe-today-view', ['list', 'timeline', 'matrix'], 'list'],
  today_sort: ['dayframe-today-sort', ['schedule', 'smart', 'priority', 'manual'], 'schedule'],
  today_group: ['dayframe-today-group', ['none', 'project', 'time', 'priority'], 'none'],
  today_done: ['dayframe-today-done', ['open', 'closed'], 'closed'],
  list_sort: ['dayframe-list-sort', ['manual', 'smart', 'schedule', 'priority', 'title'], 'manual'],
  list_done_window: ['dayframe-list-done-window', ['today', '3', '7', '30', 'all'], '7'],
  upcoming_view: ['dayframe-upcoming-view', ['week', 'month', 'year'], 'week'],
  matrix_scope: ['dayframe-matrix-scope', ['near', 'all'], 'near'],
} as const satisfies Record<string, readonly [string, readonly string[], string]>;

const personal = {
  density: ['density', { values: DENSITIES }],
  completion_effect: ['completionEffect', { values: COMPLETION_EFFECTS }],
  start_of_week: ['startOfWeek', { values: START_OF_WEEK_OPTIONS }],
  time_format: ['timeFormat', { values: TIME_FORMATS }],
  today_habits_position: ['todayHabitsPosition', { values: TODAY_HABITS_POSITIONS }],
  today_badge_mode: ['todayBadgeMode', { values: TODAY_BADGE_MODES }],
  startup_tab: ['startupTab', { values: STARTUP_TABS }],
  quick_add_keep_open: ['quickAddKeepOpen', yes],
  quick_add_default_project: ['quickAddDefaultProjectId', { list_id: true }],
  quick_add_presets: ['quickAddPresets', { list: 'text', max: MAX_QUICK_ADD_PRESETS }],
  single_key_shortcuts: ['singleKeyShortcuts', yes],
  swipe_left: ['swipeLeft', { values: SWIPE_ACTIONS }],
  swipe_right_primary: ['swipeRightPrimary', { values: SWIPE_ACTIONS }],
  swipe_right_secondary: ['swipeRightSecondary', { values: SWIPE_RIGHT_SECONDARIES }],
  focus_daily_goal_minutes: ['focusDailyGoalMinutes', { min: FOCUS_DAILY_GOAL_MIN, max: FOCUS_DAILY_GOAL_MAX }],
  focus_keep_awake: ['focusKeepAwake', yes],
  focus_sound: ['focusSound', { values: FOCUS_SOUNDS }],
  focus_overlay: ['focusOverlay', yes],
} as const satisfies Record<string, readonly [keyof PersonalPrefs, Takes]>;

const focus = {
  focus_mode: ['mode', { values: ['pomodoro', 'timer', 'stopwatch'] }],
  focus_minutes: ['focusMinutes', FOCUS_LIMITS.focus],
  timer_minutes: ['timerMinutes', FOCUS_LIMITS.focus],
  short_break_minutes: ['shortBreakMinutes', FOCUS_LIMITS.shortBreak],
  long_break_minutes: ['longBreakMinutes', FOCUS_LIMITS.longBreak],
  rounds_before_long_break: ['roundsBeforeLongBreak', FOCUS_LIMITS.rounds],
  auto_next_focus: ['autoNextFocus', yes],
} as const satisfies Record<string, readonly [keyof FocusPrefs, Takes]>;

const reminders = {
  reminders_enabled: ['enabled', yes],
  reminders_lead_minutes: ['leadMinutes', { values: REMINDER_LEADS }],
  reminders_all_day_hour: ['allDayHour', hour],
  reminders_briefing_hour: ['briefingHour', hour],
} as const satisfies Record<string, readonly [keyof ReminderSettings, Takes]>;

/** 하루 계획's day window, minutes after midnight. */
const windowNames = ['plan_day_start_minutes', 'plan_day_end_minutes'] as const;
export const DEFAULT_PLAN_WINDOW = { dayStart: 9 * 60, dayEnd: 22 * 60 };
export const MIN_PLAN_WINDOW = 60;
const tabNames = ['tab_order', 'hidden_tabs'] as const;

/** Shown over MCP but only changed on the phone: they decide what a day is, or how firmly the owner is held to it. */
export const PHONE_ONLY_SETTINGS = {
  day_start_hour: 'dayStartHour',
  focus_quiet: 'focusQuiet',
  focus_quiet_breaks: 'focusQuietBreaks',
  focus_quiet_until_routines_done: 'focusQuietUntilRoutinesDone',
  focus_block_until_routines_done: 'focusBlockUntilRoutinesDone',
} as const satisfies Record<string, keyof PersonalPrefs>;

export type SettingName = keyof typeof PLAIN_SETTINGS | 'haptics_enabled' | keyof typeof personal | keyof typeof focus | keyof typeof reminders
  | typeof windowNames[number] | typeof tabNames[number];
type Entry = readonly [string, Takes];
const takes = (group: Record<string, readonly [string, Takes]>) => Object.entries(group).map(([name, [, what]]): Entry => [name, what]);
export const SETTING_TAKES = Object.fromEntries([
  ...Object.entries(PLAIN_SETTINGS).map(([name, [, values]]): Entry => [name, { values }]),
  ['haptics_enabled', yes] satisfies Entry,
  ...takes(personal), ...takes(focus), ...takes(reminders),
  ...windowNames.map((name): Entry => [name, { min: 0, max: 24 * 60 }]),
  ...tabNames.map((name): Entry => [name, { list: 'tabs' }]),
]) as Record<SettingName, Takes>;
export const SETTING_NAMES = Object.keys(SETTING_TAKES) as SettingName[];

const keys = {
  haptics: 'dayframe-haptics-enabled', personal: 'dayframe-personal-prefs-v1', focus: 'dayframe-focus-prefs',
  reminders: 'dayframe-reminder-settings', window: 'dayframe-ai-prefs-v1', tabs: 'dayframe-tab-bar-v1',
};
/** The preferences that hold any of these settings. */
export const settingPreferences: readonly string[] = [...Object.values(PLAIN_SETTINGS).map(([key]) => key), ...Object.values(keys)];

export type SettingValue = string | number | boolean | null | readonly string[];
export type Settings = Record<SettingName, SettingValue>;

function parsed(fields: Fields, key: string): unknown {
  return JSON.parse(joinPreference(key, fields) ?? '{}');
}
const pick = (group: Record<string, readonly [string, Takes]>, from: object) =>
  Object.fromEntries(Object.entries(group).map(([name, [field]]) => [name, (from as Record<string, SettingValue>)[field]]));

function planWindow(value: unknown) {
  const { dayStart, dayEnd } = { ...DEFAULT_PLAN_WINDOW, ...(value as object) };
  const minutes = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 24 * 60;
  return minutes(dayStart) && minutes(dayEnd) && dayEnd > dayStart ? { dayStart, dayEnd } : DEFAULT_PLAN_WINDOW;
}

/** The settings as the app shows them, whatever is stored. */
export function readSettings(fields: Fields): Settings {
  const bar = parseTabBar(joinPreference(keys.tabs, fields));
  const { dayStart, dayEnd } = planWindow(parsed(fields, keys.window));
  return {
    ...Object.fromEntries(Object.entries(PLAIN_SETTINGS).map(([name, [key, values, initial]]) => {
      const raw = joinPreference(key, fields);
      return [name, (values as readonly string[]).includes(raw ?? '') ? raw : initial];
    })),
    haptics_enabled: joinPreference(keys.haptics, fields) !== '0',
    ...pick(personal, normalizePersonalPrefs(parsed(fields, keys.personal))),
    ...pick(focus, normalizeFocusPrefs(parsed(fields, keys.focus) as Partial<FocusPrefs>)),
    ...pick(reminders, normalizeReminders(parsed(fields, keys.reminders))),
    plan_day_start_minutes: dayStart, plan_day_end_minutes: dayEnd,
    tab_order: bar.order, hidden_tabs: bar.hidden,
  } as unknown as Settings;
}

export function readPhoneOnly(fields: Fields) {
  const prefs = normalizePersonalPrefs(parsed(fields, keys.personal));
  return Object.fromEntries(Object.entries(PHONE_ONLY_SETTINGS).map(([name, field]) => [name, prefs[field]]));
}

const distinct = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string') && new Set(value).size === value.length;

/** Whether `value` is one a setting takes. Whether a list still exists is for the caller to check. */
export function acceptsSetting(name: SettingName, value: unknown): value is SettingValue {
  const what = SETTING_TAKES[name];
  if ('values' in what) return (what.values as readonly unknown[]).includes(value);
  if ('boolean' in what) return typeof value === 'boolean';
  if ('min' in what) return (value === null && 'off' in what) || (typeof value === 'number' && Number.isInteger(value) && value >= what.min && value <= what.max);
  if ('list_id' in what) return value === null || (typeof value === 'string' && value.trim() === value && value.length > 0);
  if (what.list === 'tabs') return distinct(value) && value.every(tab => (MOVABLE_TABS as readonly string[]).includes(tab));
  return distinct(value) && value.length <= what.max && value.every(item => item.trim() === item && item.length > 0 && item.length <= 40);
}

export type SettingProblem = { name: SettingName; reason: 'value' | 'same_swipe' | 'hidden_start' | 'window' };

/**
 * The account fields that differ after `changes`, as plain values without a revision, or what is wrong. Follows the
 * settings screens: hiding the tab the app opens on makes it open on 할 일, and tabs left out of an order follow as they were.
 */
export function editSettings(fields: Fields, changes: Partial<Record<SettingName, unknown>>): { fields: Fields } | { problem: SettingProblem } {
  const names = Object.keys(changes) as SettingName[];
  const wrong = names.find(name => !acceptsSetting(name, changes[name]));
  if (wrong) return { problem: { name: wrong, reason: 'value' } };
  const now = readSettings(fields);
  const next = { ...now, ...changes } as Settings;

  const order = [...(next.tab_order as MovableTab[]), ...(now.tab_order as MovableTab[]).filter(tab => !(next.tab_order as MovableTab[]).includes(tab))];
  const hidden = order.filter(tab => (next.hidden_tabs as string[]).includes(tab));
  if (hidden.includes(next.startup_tab as MovableTab) && ('startup_tab' in changes || 'hidden_tabs' in changes)) {
    if ('startup_tab' in changes) return { problem: { name: 'startup_tab', reason: 'hidden_start' } };
    next.startup_tab = 'index';
  }
  if (next.swipe_right_primary === next.swipe_right_secondary && next.swipe_right_primary !== 'none'
    && ('swipe_right_primary' in changes || 'swipe_right_secondary' in changes)) {
    return { problem: { name: 'swipe_right_secondary' in changes ? 'swipe_right_secondary' : 'swipe_right_primary', reason: 'same_swipe' } };
  }
  const start = next.plan_day_start_minutes as number, end = next.plan_day_end_minutes as number;
  const windowEdit = windowNames.find(name => name in changes);
  if (windowEdit && end - start < MIN_PLAN_WINDOW) return { problem: { name: windowEdit, reason: 'window' } };

  const changed = (name: string) => JSON.stringify(next[name as SettingName]) !== JSON.stringify(now[name as SettingName]);
  const patch: Fields = {};
  const put = (key: string, values: Record<string, unknown>) => {
    if (Object.keys(values).length) Object.assign(patch, splitPreference(key, JSON.stringify(values)));
  };
  const group = (key: string, entries: Record<string, readonly [string, Takes]>) => put(key, Object.fromEntries(
    Object.entries(entries).filter(([name]) => changed(name)).map(([name, [field]]) => [field, next[name as SettingName]])));
  for (const [name, [key]] of Object.entries(PLAIN_SETTINGS)) {
    if (changed(name)) Object.assign(patch, splitPreference(key, next[name as SettingName] as string));
  }
  if (changed('haptics_enabled')) Object.assign(patch, splitPreference(keys.haptics, next.haptics_enabled ? '1' : '0'));
  group(keys.personal, personal);
  group(keys.focus, focus);
  group(keys.reminders, reminders);
  // Both ends together: each phone checks them as a pair.
  if (windowNames.some(changed)) put(keys.window, { dayStart: start, dayEnd: end });
  put(keys.tabs, tabBarPatch(parseStoredBar(joinPreference(keys.tabs, fields)), { order, hidden }));
  return { fields: patch };
}
