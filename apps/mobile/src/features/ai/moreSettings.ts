import { DEFAULT_PLAN_WINDOW, MIN_PLAN_WINDOW, PLAIN_SETTINGS } from '../../../../../packages/shared/accountSettings.ts';
import { MAX_QUICK_ADD_PRESETS } from '../settings/prefs.ts';

/** The view choices 에일리 can change: each is one stored word, listed with the rest in accountSettings.ts. */
export const VIEW_SETTING_KEYS = [
  'today_view', 'today_sort', 'today_group', 'today_done', 'list_sort', 'list_done_window', 'upcoming_view', 'matrix_scope',
] as const satisfies readonly (keyof typeof PLAIN_SETTINGS)[];
export type ViewSettingKey = typeof VIEW_SETTING_KEYS[number];
export const isViewSetting = (key: string): key is ViewSettingKey => (VIEW_SETTING_KEYS as readonly string[]).includes(key);

export function parseViewSetting(key: ViewSettingKey, value: unknown): string | null {
  const word = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return (PLAIN_SETTINGS[key][1] as readonly string[]).includes(word) ? word : null;
}

/** What each view shows now, given how one stored preference is read. */
export function viewSettings(read: (key: string) => string | null): Record<ViewSettingKey, string> {
  return Object.fromEntries(VIEW_SETTING_KEYS.map((name) => {
    const [key, , initial] = PLAIN_SETTINGS[name];
    return [name, parseViewSetting(name, read(key)) ?? initial];
  })) as Record<ViewSettingKey, string>;
}

/** 빠른 입력 버튼 travel as one text with `|` between them: a button may hold a comma. No buttons is an empty text. */
export const presetsText = (presets: readonly string[]) => presets.join(' | ');
export const presetsOf = (text: string) => (text ? text.split(' | ') : []);
export function parsePresets(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (value.trim().toLowerCase() === 'clear') return '';
  const items = [...new Set(value.split('|').map((item) => item.trim()).filter(Boolean))];
  return items.length > 0 && items.length <= MAX_QUICK_ADD_PRESETS && items.every((item) => item.length <= 40) ? presetsText(items) : null;
}

/** 하루 계획's hours as `HH:MM-HH:MM`, 24:00 being the end of the day. */
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const windowText = ({ dayStart, dayEnd }: typeof DEFAULT_PLAN_WINDOW) => `${clock(dayStart)}-${clock(dayEnd)}`;
export function windowOf(value: unknown): typeof DEFAULT_PLAN_WINDOW | null {
  const match = typeof value === 'string' ? /^(\d{1,2}):([0-5]\d)\s*[-~]\s*(\d{1,2}):([0-5]\d)$/.exec(value.trim()) : null;
  if (!match) return null;
  const dayStart = Number(match[1]) * 60 + Number(match[2]);
  const dayEnd = Number(match[3]) * 60 + Number(match[4]);
  return dayEnd <= 24 * 60 && dayEnd - dayStart >= MIN_PLAN_WINDOW ? { dayStart, dayEnd } : null;
}
