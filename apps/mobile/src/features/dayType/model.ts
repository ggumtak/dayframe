/**
 * Day kinds (하루 유형): built-in `work` (출근하는 날) and `rest` (쉬는 날), plus user-created custom categories
 * (e.g. military shift schedules like 짱 · 주간 · 비번). Stored as string ids so custom kinds join seamlessly
 * without changing existing stored records.
 */
export const BUILTIN_DAY_KINDS = ['work', 'rest'] as const;
export type BuiltinDayKind = typeof BUILTIN_DAY_KINDS[number];
export const DAY_KINDS = BUILTIN_DAY_KINDS;
export type DayKind = BuiltinDayKind | (string & {});

export type DayKindIcon =
  | 'briefcase'
  | 'coffee'
  | 'shield'
  | 'sun'
  | 'moon'
  | 'clock'
  | 'star'
  | 'zap'
  | 'home'
  | 'tag'
  | 'compass'
  | 'calendar'
  | 'activity';

export const CUSTOM_DAY_KIND_ICONS: readonly DayKindIcon[] = [
  'shield', 'sun', 'moon', 'clock', 'star', 'zap', 'home', 'tag', 'compass', 'calendar', 'activity',
];

export interface CustomDayKind {
  id: string;
  label: string;
  icon?: DayKindIcon;
}

export interface DayKindOption {
  id: DayKind;
  label: string;
  shortLabel: string;
  icon: DayKindIcon;
  builtin: boolean;
}

export const MAX_CUSTOM_DAY_KINDS = 12;
export const MAX_DAY_KIND_LABEL_CHARS = 16;

const RESERVED_DAY_KIND_IDS = new Set<string>(['work', 'rest', 'all', 'default']);
const CUSTOM_ICON_SET = new Set<string>(CUSTOM_DAY_KIND_ICONS);

export const isBuiltinDayKind = (value: unknown): value is BuiltinDayKind =>
  (BUILTIN_DAY_KINDS as readonly unknown[]).includes(value);

export const isDayKind = (value: unknown, custom?: readonly CustomDayKind[]): value is DayKind => {
  if (typeof value !== 'string' || !value) return false;
  if (isBuiltinDayKind(value)) return true;
  return Boolean(custom?.some((item) => item.id === value));
};

export const DAY_KIND_LABEL: Record<BuiltinDayKind, string> = { work: '출근하는 날', rest: '쉬는 날' };

const BUILTIN_OPTIONS: readonly DayKindOption[] = [
  { id: 'work', label: '출근하는 날', shortLabel: '출근', icon: 'briefcase', builtin: true },
  { id: 'rest', label: '쉬는 날', shortLabel: '쉬는 날', icon: 'coffee', builtin: true },
];

/** The other built-in kind, for a two-state chip that flips one day. */
export const otherDayKind = (kind: DayKind): BuiltinDayKind => (kind === 'work' ? 'rest' : 'work');

/** Parses stored custom day kinds safely, rejecting reserved ids, duplicates, and blanks. */
export function parseCustomDayKinds(value: unknown): CustomDayKind[] {
  if (!Array.isArray(value)) return [];
  const out: CustomDayKind[] = [];
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>(['출근', '출근하는 날', '쉬는 날']);
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const label = typeof raw.label === 'string' ? raw.label.replace(/\s+/g, ' ').trim().slice(0, MAX_DAY_KIND_LABEL_CHARS) : '';
    if (!id || RESERVED_DAY_KIND_IDS.has(id) || seenIds.has(id)) continue;
    if (!label || seenLabels.has(label.toLowerCase())) continue;
    const icon = typeof raw.icon === 'string' && CUSTOM_ICON_SET.has(raw.icon) ? (raw.icon as DayKindIcon) : undefined;
    seenIds.add(id);
    seenLabels.add(label.toLowerCase());
    out.push(icon ? { id, label, icon } : { id, label });
    if (out.length >= MAX_CUSTOM_DAY_KINDS) break;
  }
  return out;
}

/** Built-in kinds followed by all user-created custom kinds. */
export function allDayKinds(custom?: readonly CustomDayKind[]): DayKindOption[] {
  if (!custom?.length) return [...BUILTIN_OPTIONS];
  return [
    ...BUILTIN_OPTIONS,
    ...custom.map((item) => ({
      id: item.id,
      label: item.label,
      shortLabel: item.label,
      icon: item.icon ?? 'tag',
      builtin: false,
    })),
  ];
}

export function dayKindOption(kind: DayKind, custom?: readonly CustomDayKind[]): DayKindOption {
  const found = allDayKinds(custom).find((opt) => opt.id === kind);
  return found ?? BUILTIN_OPTIONS[0];
}

export const dayKindLabel = (kind: DayKind, custom?: readonly CustomDayKind[]): string =>
  dayKindOption(kind, custom).label;

export const dayKindShortLabel = (kind: DayKind, custom?: readonly CustomDayKind[]): string =>
  dayKindOption(kind, custom).shortLabel;

export const dayKindIcon = (kind: DayKind, custom?: readonly CustomDayKind[]): DayKindIcon =>
  dayKindOption(kind, custom).icon;

/** Compact 1–2 char text badge for calendar cells on custom categories (built-ins keep their icons). */
export function dayKindCellBadge(kind: DayKind, custom?: readonly CustomDayKind[]): string | null {
  const opt = dayKindOption(kind, custom);
  if (opt.builtin) return null;
  return opt.shortLabel.slice(0, 2);
}

/** Next kind in cycle across built-in and custom kinds. */
export function nextDayKind(kind: DayKind, custom?: readonly CustomDayKind[]): DayKind {
  const options = allDayKinds(custom);
  const idx = options.findIndex((opt) => opt.id === kind);
  return options[(idx + 1) % options.length].id;
}

/** The owner's usual week: the kind of each ISO weekday (1 = 월 … 7 = 일). A weekday left out follows `defaultDayKind`. */
export type WeekPattern = Readonly<Partial<Record<number, DayKind>>>;
/** Which days a habit belongs to; absent means every day. */
export type HabitDays = DayKind | undefined;

export interface DayTypeState {
  /** The days the owner set by hand, by ISO date (past, today or ahead). Other days follow `week`. */
  kinds: Record<string, DayKind>;
  /** Frozen habit logs written for days a habit sits out ("habitId|date"), so only those are ever taken back. */
  auto: string[];
  /** The owner's usual week (ISO weekday → kind); weekdays left out are 월–금 출근, 토·일 쉬는 날. */
  week: Partial<Record<number, DayKind>>;
  /** User-created custom day categories (e.g. 짱, 주간, 비번). */
  custom: CustomDayKind[];
}

export const EMPTY_DAY_TYPE_STATE: DayTypeState = { kinds: {}, auto: [], week: {}, custom: [] };

/**
 * The weekdays a habit belongs to (요일 지정), ISO numbers 1 (월) to 7 (일). Absent means every day; an empty or a full
 * set is stored as absent (normalizeWeekdays).
 */
export type HabitWeekdays = readonly number[] | undefined;

/** ISO weekday of a `YYYY-MM-DD` date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
}

/** What a day is until the owner says otherwise: Monday to Friday are work days. */
export function defaultDayKind(isoDate: string): BuiltinDayKind {
  return isoWeekday(isoDate) >= 6 ? 'rest' : 'work';
}

/** Sorted, distinct weekdays 1–7; undefined for none, all seven, or anything that is not a list (every day). */
export function normalizeWeekdays(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const days = [...new Set(value.filter((day): day is number => Number.isInteger(day) && day >= 1 && day <= 7))].sort((a, b) => a - b);
  return days.length === 0 || days.length === 7 ? undefined : days;
}

/** Whether `isoDate` falls on one of the habit's weekdays (always, when none are set). */
export function onWeekday(weekdays: HabitWeekdays, isoDate: string): boolean {
  const days = normalizeWeekdays(weekdays);
  return !days || days.includes(isoWeekday(isoDate));
}

/** The usual kind of a weekday: the owner's week, else Monday to Friday at work. */
export function weekdayKind(weekday: number, week?: WeekPattern, custom?: readonly CustomDayKind[]): DayKind {
  const candidate = week?.[weekday];
  if (candidate && (custom === undefined || isDayKind(candidate, custom))) return candidate;
  return weekday >= 6 ? 'rest' : 'work';
}

/**
 * What `isoDate` (a logical day, the day-start hour already applied) is: what the owner set for that date, else their
 * usual week, else Monday to Friday at work. The one rule every surface uses (habits, alerts, routines, widget, 할 일).
 */
export function dayKindOn(
  isoDate: string,
  chosen: Readonly<Record<string, DayKind | undefined>>,
  week?: WeekPattern,
  custom?: readonly CustomDayKind[],
): DayKind {
  const picked = chosen[isoDate];
  if (picked && (custom === undefined || isDayKind(picked, custom))) return picked;
  return weekdayKind(isoWeekday(isoDate), week, custom);
}

/** Reads a stored week, keeping only weekdays 1–7 with a known kind. */
export function parseWeek(value: unknown, custom?: readonly CustomDayKind[]): Partial<Record<number, DayKind>> {
  const week: Partial<Record<number, DayKind>> = {};
  if (!value || typeof value !== 'object') return week;
  for (const [day, kind] of Object.entries(value)) {
    const weekday = Number(day);
    if (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 && isDayKind(kind, custom)) week[weekday] = kind;
  }
  return week;
}

/** Parses serialized `dayframe-day-type-v1` JSON safely (shared by the store and Android widgets). */
export function parseDayTypeState(raw: string): DayTypeState {
  let value: Partial<DayTypeState> | null = null;
  try {
    value = JSON.parse(raw) as Partial<DayTypeState> | null;
  } catch {
    return EMPTY_DAY_TYPE_STATE;
  }
  if (!value || typeof value !== 'object') return EMPTY_DAY_TYPE_STATE;
  const custom = parseCustomDayKinds(value.custom);
  const kinds: Record<string, DayKind> = {};
  if (value.kinds && typeof value.kinds === 'object') {
    for (const [date, kind] of Object.entries(value.kinds)) {
      if (isDayKind(kind, custom)) kinds[date] = kind;
    }
  }
  return {
    kinds,
    auto: Array.isArray(value.auto) ? value.auto.filter((key): key is string => typeof key === 'string') : [],
    week: parseWeek(value.week, custom),
    custom,
  };
}

/** Adds a custom day category if its label is non-empty, unique, and within the cap. */
export function withAddedCustomDayKind(
  state: DayTypeState,
  input: { id: string; label: string; icon?: DayKindIcon },
): { state: DayTypeState; created: CustomDayKind | null; reason?: 'empty' | 'duplicate' | 'limit' } {
  const label = input.label.replace(/\s+/g, ' ').trim().slice(0, MAX_DAY_KIND_LABEL_CHARS);
  if (!label) return { state, created: null, reason: 'empty' };
  if (state.custom.length >= MAX_CUSTOM_DAY_KINDS) return { state, created: null, reason: 'limit' };
  const lower = label.toLowerCase();
  const taken = new Set([
    '출근', '출근하는 날', '쉬는 날',
    ...state.custom.map((item) => item.label.toLowerCase()),
  ]);
  if (taken.has(lower)) return { state, created: null, reason: 'duplicate' };
  const id = input.id.trim();
  if (!id || RESERVED_DAY_KIND_IDS.has(id) || state.custom.some((item) => item.id === id)) {
    return { state, created: null, reason: 'duplicate' };
  }
  const icon = input.icon && CUSTOM_ICON_SET.has(input.icon) ? input.icon : undefined;
  const created: CustomDayKind = icon ? { id, label, icon } : { id, label };
  return { state: { ...state, custom: [...state.custom, created] }, created };
}

/** Removes a custom day category and cleans every date override and weekday pattern pointing at it. */
export function withRemovedCustomDayKind(state: DayTypeState, id: string): DayTypeState {
  if (RESERVED_DAY_KIND_IDS.has(id) || !state.custom.some((item) => item.id === id)) return state;
  const custom = state.custom.filter((item) => item.id !== id);
  const kinds: Record<string, DayKind> = {};
  for (const [date, kind] of Object.entries(state.kinds)) {
    if (kind !== id) kinds[date] = kind;
  }
  const week: Partial<Record<number, DayKind>> = {};
  for (const [day, kind] of Object.entries(state.week)) {
    const weekday = Number(day);
    if (kind && kind !== id) week[weekday] = kind;
  }
  return { ...state, custom, kinds, week };
}

/** How many days back a set date is kept; future dates are always kept. */
export const KEEP_PAST_DAYS = 365;

/**
 * The set dates after setting `isoDate` to `kind` (null: back to the usual week). A date set to what its weekday
 * already is is not stored, so changing the usual week later moves it too. Dates more than `KEEP_PAST_DAYS` before
 * `todayIso` are dropped (and never stored only to disappear on a later edit).
 */
export function withDayKind(
  kinds: Readonly<Record<string, DayKind>>, isoDate: string, kind: DayKind | null, week: WeekPattern | undefined, todayIso: string,
): Record<string, DayKind> {
  const oldest = shiftDate(todayIso, -KEEP_PAST_DAYS);
  const next: Record<string, DayKind> = {};
  for (const [date, value] of Object.entries(kinds)) if (date !== isoDate && date >= oldest) next[date] = value;
  if (isoDate >= oldest && kind && kind !== weekdayKind(isoWeekday(isoDate), week)) next[isoDate] = kind;
  return next;
}

/**
 * Updates the usual kind of `weekday` (1 = 월 … 7 = 일) and prunes any per-date overrides on that weekday
 * whose kind now matches the new default, so stale redundant overrides never linger in `kinds`.
 */
export function withWeekdayKind(
  kinds: Readonly<Record<string, DayKind>>,
  week: WeekPattern | undefined,
  weekday: number,
  kind: DayKind,
): { week: Partial<Record<number, DayKind>>; kinds: Record<string, DayKind> } {
  const nextWeek: Partial<Record<number, DayKind>> = { ...week };
  const builtInDefault: BuiltinDayKind = weekday >= 6 ? 'rest' : 'work';
  if (kind === builtInDefault) delete nextWeek[weekday];
  else nextWeek[weekday] = kind;

  const nextKinds: Record<string, DayKind> = {};
  for (const [date, value] of Object.entries(kinds)) {
    if (isoWeekday(date) === weekday && value === kind) continue;
    nextKinds[date] = value;
  }
  return { week: nextWeek, kinds: nextKinds };
}

/** `isoDate` moved by `days` (calendar days, UTC arithmetic on a plain date). */
export function shiftDate(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function habitApplies(days: HabitDays, kind: DayKind): boolean {
  return !days || days === kind;
}

export interface FreezeHabit { id: string; cadence: 'daily' | 'weekly'; start_date: string; days: HabitDays; weekdays?: HabitWeekdays }

/**
 * Collects all dates eligible for releasing stale auto-freezes: `recentDates` plus any past date (<= `todayIso`)
 * recorded in `auto`, so changing an earlier past date back from an off-day always releases its auto-freeze.
 */
export function releaseDatesFromAuto(recentDates: readonly string[], auto: readonly string[], todayIso: string): string[] {
  const unique = new Set<string>(recentDates);
  for (const key of auto) {
    const sep = key.indexOf('|');
    if (sep < 0) continue;
    const date = key.slice(sep + 1);
    if (date && date <= todayIso) unique.add(date);
  }
  return [...unique];
}

/**
 * Days a daily habit sits out (a habit for another day kind, or a weekday it is not set for) are marked frozen,
 * so its streak carries over them instead of breaking: a streak counts its scheduled days. Returns the marks to add
 * for `dates`, and the marks made earlier to take back because the day turned out to be one the habit belongs to after all.
 * `logged(habitId, date)` is the status already recorded, if any; `auto` holds the marks this made before.
 */
export function freezePlan(
  habits: readonly FreezeHabit[], dates: readonly string[], kindOf: (date: string) => DayKind,
  logged: (habitId: string, date: string) => string | undefined, auto: ReadonlySet<string>,
): { freeze: { habitId: string; date: string }[]; release: { habitId: string; date: string }[] } {
  const freeze: { habitId: string; date: string }[] = [];
  const release: { habitId: string; date: string }[] = [];
  for (const habit of habits) {
    if (habit.cadence !== 'daily') continue;
    for (const date of dates) {
      if (habit.start_date > date) continue;
      const status = logged(habit.id, date);
      const key = autoKey(habit.id, date);
      if (!habitApplies(habit.days, kindOf(date)) || !onWeekday(habit.weekdays, date)) {
        // A mark already made is not made twice: it may still be on its way, or the owner took it off by hand.
        if (status === undefined && !auto.has(key)) freeze.push({ habitId: habit.id, date });
      } else if (status === 'frozen' && auto.has(key)) {
        release.push({ habitId: habit.id, date });
      }
    }
  }
  return { freeze, release };
}

export const autoKey = (habitId: string, date: string) => habitId + '|' + date;
