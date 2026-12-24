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

export const isDayKind = (
  value: unknown,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): value is DayKind => {
  if (typeof value !== 'string' || !value) return false;
  if (isBuiltinDayKind(value)) return !hiddenBuiltins?.includes(value);
  return Boolean(custom?.some((item) => item.id === value));
};

export const DAY_KIND_LABEL: Record<BuiltinDayKind, string> = { work: '출근하는 날', rest: '쉬는 날' };

const BUILTIN_OPTIONS: readonly DayKindOption[] = [
  { id: 'work', label: '출근하는 날', shortLabel: '출근', icon: 'briefcase', builtin: true },
  { id: 'rest', label: '쉬는 날', shortLabel: '쉬는 날', icon: 'coffee', builtin: true },
];

const BUILTIN_LABEL_MAP: Record<string, BuiltinDayKind> = {
  출근: 'work',
  '출근하는 날': 'work',
  '쉬는 날': 'rest',
};

/** The other built-in kind, for a two-state chip that flips one day. */
export const otherDayKind = (kind: DayKind): BuiltinDayKind => (kind === 'work' ? 'rest' : 'work');

/** Parses stored hidden built-in day kind ids safely. */
export function parseHiddenBuiltins(value: unknown): BuiltinDayKind[] {
  if (!Array.isArray(value)) return [];
  const out: BuiltinDayKind[] = [];
  for (const item of value) {
    if (isBuiltinDayKind(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

/** Parses stored custom day kinds safely, rejecting reserved ids, duplicates, and blanks. */
export function parseCustomDayKinds(value: unknown, hiddenBuiltins?: readonly BuiltinDayKind[]): CustomDayKind[] {
  if (!Array.isArray(value)) return [];
  const out: CustomDayKind[] = [];
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();
  if (!hiddenBuiltins?.includes('work')) {
    seenLabels.add('출근');
    seenLabels.add('출근하는 날');
  }
  if (!hiddenBuiltins?.includes('rest')) {
    seenLabels.add('쉬는 날');
  }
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
    // Two devices can each add one at the limit. Reading keeps them all: a type cut here would take its dates along.
    out.push(icon ? { id, label, icon } : { id, label });
  }
  return out;
}

/**
 * After two copies are joined, two types can carry the same name (each device renamed or added one), and
 * `parseCustomDayKinds` would drop the second with all its dates. The type with the smaller ID keeps the name and the
 * others get a number, so every device settles on the same names.
 */
export function withFreeLabels<T extends { id: string; label: string }>(custom: readonly T[], hiddenBuiltins: readonly BuiltinDayKind[] = []): T[] {
  const key = (label: string) => label.replace(/\s+/g, ' ').trim().slice(0, MAX_DAY_KIND_LABEL_CHARS).toLowerCase();
  const taken = new Set(Object.entries(BUILTIN_LABEL_MAP).filter(([, id]) => !hiddenBuiltins.includes(id)).map(([label]) => label));
  const all = new Set([...taken, ...custom.map((item) => key(item.label))]);
  const labels = new Map<string, string>();
  for (const { id, label } of [...custom].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    let free = label;
    for (let n = 2; taken.has(key(free)) || (free !== label && all.has(key(free))); n++) {
      const suffix = ' ' + n;
      free = label.replace(/\s+/g, ' ').trim().slice(0, MAX_DAY_KIND_LABEL_CHARS - suffix.length) + suffix;
    }
    taken.add(key(free));
    labels.set(id, free);
  }
  return custom.map((item) => (labels.get(item.id) === item.label ? item : { ...item, label: labels.get(item.id)! }));
}

/** Active built-in kinds (excluding any hidden by the owner) followed by all user-created custom kinds. */
export function allDayKinds(custom?: readonly CustomDayKind[], hiddenBuiltins?: readonly BuiltinDayKind[]): DayKindOption[] {
  const builtins = hiddenBuiltins?.length
    ? BUILTIN_OPTIONS.filter((opt) => !hiddenBuiltins.includes(opt.id as BuiltinDayKind))
    : [...BUILTIN_OPTIONS];
  if (!custom?.length) return builtins;
  return [
    ...builtins,
    ...custom.map((item) => ({
      id: item.id,
      label: item.label,
      shortLabel: item.label,
      icon: item.icon ?? 'tag',
      builtin: false,
    })),
  ];
}

const EMPTY_OPTION: DayKindOption = { id: '', label: '하루 유형 없음', shortLabel: '', icon: 'calendar', builtin: false };

export function dayKindOption(
  kind: DayKind,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): DayKindOption {
  const active = allDayKinds(custom, hiddenBuiltins);
  const found = active.find((opt) => opt.id === kind);
  if (found) return found;
  const builtin = BUILTIN_OPTIONS.find((opt) => opt.id === kind);
  if (builtin) return builtin;
  return active[0] ?? EMPTY_OPTION;
}

export const dayKindLabel = (kind: DayKind, custom?: readonly CustomDayKind[], hiddenBuiltins?: readonly BuiltinDayKind[]): string =>
  dayKindOption(kind, custom, hiddenBuiltins).label;

export const dayKindShortLabel = (kind: DayKind, custom?: readonly CustomDayKind[], hiddenBuiltins?: readonly BuiltinDayKind[]): string =>
  dayKindOption(kind, custom, hiddenBuiltins).shortLabel;

export const dayKindIcon = (kind: DayKind, custom?: readonly CustomDayKind[], hiddenBuiltins?: readonly BuiltinDayKind[]): DayKindIcon =>
  dayKindOption(kind, custom, hiddenBuiltins).icon;

/** Compact 1–2 char text badge for calendar cells on custom categories (built-ins keep their icons). */
export function dayKindCellBadge(kind: DayKind, custom?: readonly CustomDayKind[], hiddenBuiltins?: readonly BuiltinDayKind[]): string | null {
  const opt = dayKindOption(kind, custom, hiddenBuiltins);
  if (opt.builtin || !opt.shortLabel) return null;
  return opt.shortLabel.slice(0, 2);
}

/** Next kind in cycle across active built-in and custom kinds. */
export function nextDayKind(kind: DayKind, custom?: readonly CustomDayKind[], hiddenBuiltins?: readonly BuiltinDayKind[]): DayKind {
  const options = allDayKinds(custom, hiddenBuiltins);
  if (options.length === 0) return '';
  const idx = options.findIndex((opt) => opt.id === kind);
  return options[(idx + 1) % options.length].id;
}

/** Built-in option metadata for hidden built-ins so the owner can restore them later if desired. */
export function hiddenBuiltinOptions(hiddenBuiltins?: readonly BuiltinDayKind[]): DayKindOption[] {
  if (!hiddenBuiltins?.length) return [];
  return BUILTIN_OPTIONS.filter((opt) => hiddenBuiltins.includes(opt.id as BuiltinDayKind));
}

/** The owner's usual week: the kind of each ISO weekday (1 = 월 … 7 = 일). A weekday left out follows `defaultDayKind`. */
export type WeekPattern = Readonly<Partial<Record<number, DayKind>>>;
/** Which day kind(s) a habit belongs to: absent = every day, single id = one day kind, array = multiple day kinds. */
export type HabitDays = DayKind | readonly DayKind[] | undefined;

export interface DayTypeState {
  /** The days the owner set by hand, by ISO date (past, today or ahead). Other days follow `week`. */
  kinds: Record<string, DayKind>;
  /** Frozen habit logs written for days a habit sits out ("habitId|date"), so only those are ever taken back. */
  auto: string[];
  /** The owner's usual week (ISO weekday → kind); weekdays left out are 월–금 출근, 토·일 쉬는 날. */
  week: Partial<Record<number, DayKind>>;
  /** User-created custom day categories (e.g. 짱, 주간, 비번). */
  custom: CustomDayKind[];
  /** Built-in day kinds ('work' | 'rest') removed by the owner. */
  hiddenBuiltins?: BuiltinDayKind[];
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

/** Default kind for an ISO weekday given active built-in and custom categories. */
export function defaultKindForWeekday(
  weekday: number,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): DayKind {
  const workActive = !hiddenBuiltins?.includes('work');
  const restActive = !hiddenBuiltins?.includes('rest');
  if (workActive && restActive) return weekday >= 6 ? 'rest' : 'work';
  if (weekday >= 6 && restActive) return 'rest';
  if (weekday < 6 && workActive) return 'work';
  if (custom?.length) return custom[0].id;
  if (workActive) return 'work';
  if (restActive) return 'rest';
  return '';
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

/** The usual kind of a weekday: the owner's week, else default for active categories. */
export function weekdayKind(
  weekday: number,
  week?: WeekPattern,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): DayKind {
  const candidate = week?.[weekday];
  if (candidate && (custom === undefined && hiddenBuiltins === undefined ? true : isDayKind(candidate, custom, hiddenBuiltins))) {
    return candidate;
  }
  return defaultKindForWeekday(weekday, custom, hiddenBuiltins);
}

/**
 * What `isoDate` (a logical day, the day-start hour already applied) is: what the owner set for that date, else their
 * usual week, else default for active categories. The one rule every surface uses (habits, alerts, routines, widget, 할 일).
 */
export function dayKindOn(
  isoDate: string,
  chosen: Readonly<Record<string, DayKind | undefined>>,
  week?: WeekPattern,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): DayKind {
  const picked = chosen[isoDate];
  if (picked && (custom === undefined && hiddenBuiltins === undefined ? true : isDayKind(picked, custom, hiddenBuiltins))) {
    return picked;
  }
  return weekdayKind(isoWeekday(isoDate), week, custom, hiddenBuiltins);
}

/** Reads a stored week, keeping only weekdays 1–7 with a known active kind. */
export function parseWeek(
  value: unknown,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): Partial<Record<number, DayKind>> {
  const week: Partial<Record<number, DayKind>> = {};
  if (!value || typeof value !== 'object') return week;
  for (const [day, kind] of Object.entries(value)) {
    const weekday = Number(day);
    if (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 && isDayKind(kind, custom, hiddenBuiltins)) week[weekday] = kind;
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
  const hiddenBuiltins = parseHiddenBuiltins(value.hiddenBuiltins);
  const custom = parseCustomDayKinds(value.custom, hiddenBuiltins);
  const kinds: Record<string, DayKind> = {};
  if (value.kinds && typeof value.kinds === 'object') {
    for (const [date, kind] of Object.entries(value.kinds)) {
      if (isDayKind(kind, custom, hiddenBuiltins)) kinds[date] = kind;
    }
  }
  return {
    kinds,
    auto: Array.isArray(value.auto) ? value.auto.filter((key): key is string => typeof key === 'string') : [],
    week: parseWeek(value.week, custom, hiddenBuiltins),
    custom,
    ...(hiddenBuiltins.length > 0 ? { hiddenBuiltins } : {}),
  };
}

/**
 * Adds a custom day category (or restores a previously deleted built-in if the exact built-in name is typed again)
 * if its label is non-empty, unique among active kinds, and within the cap.
 */
export function withAddedCustomDayKind(
  state: DayTypeState,
  input: { id: string; label: string; icon?: DayKindIcon },
): { state: DayTypeState; created: CustomDayKind | null; restoredBuiltin?: BuiltinDayKind; reason?: 'empty' | 'duplicate' | 'limit' } {
  const label = input.label.replace(/\s+/g, ' ').trim().slice(0, MAX_DAY_KIND_LABEL_CHARS);
  if (!label) return { state, created: null, reason: 'empty' };
  const hidden = state.hiddenBuiltins ?? [];
  const lower = label.toLowerCase();

  // If the owner types the name of a built-in category they previously deleted, restore that built-in seamlessly.
  const matchedBuiltin = BUILTIN_LABEL_MAP[label];
  if (matchedBuiltin && hidden.includes(matchedBuiltin)) {
    const restored = withRestoredBuiltinDayKind(state, matchedBuiltin);
    const opt = BUILTIN_OPTIONS.find((item) => item.id === matchedBuiltin)!;
    return {
      state: restored,
      created: { id: opt.id, label: opt.label, icon: opt.icon },
      restoredBuiltin: matchedBuiltin,
    };
  }

  if (state.custom.length >= MAX_CUSTOM_DAY_KINDS) return { state, created: null, reason: 'limit' };
  const taken = new Set<string>(state.custom.map((item) => item.label.toLowerCase()));
  if (!hidden.includes('work')) {
    taken.add('출근');
    taken.add('출근하는 날');
  }
  if (!hidden.includes('rest')) {
    taken.add('쉬는 날');
  }
  if (taken.has(lower)) return { state, created: null, reason: 'duplicate' };
  const id = input.id.trim();
  if (!id || RESERVED_DAY_KIND_IDS.has(id) || state.custom.some((item) => item.id === id)) {
    return { state, created: null, reason: 'duplicate' };
  }
  const icon = input.icon && CUSTOM_ICON_SET.has(input.icon) ? input.icon : undefined;
  const created: CustomDayKind = icon ? { id, label, icon } : { id, label };
  return { state: { ...state, custom: [...state.custom, created] }, created };
}

/** Removes any day category (built-in `work`/`rest` or custom) and cleans every date override and weekday pattern pointing at it. */
export function withRemovedDayKind(state: DayTypeState, id: string): DayTypeState {
  const prevHidden = state.hiddenBuiltins ?? [];
  let custom = state.custom;
  let hiddenBuiltins = prevHidden;

  if (isBuiltinDayKind(id)) {
    if (prevHidden.includes(id)) return state;
    hiddenBuiltins = [...prevHidden, id];
  } else {
    if (RESERVED_DAY_KIND_IDS.has(id) || !state.custom.some((item) => item.id === id)) return state;
    custom = state.custom.filter((item) => item.id !== id);
  }

  const kinds: Record<string, DayKind> = {};
  for (const [date, kind] of Object.entries(state.kinds)) {
    if (kind !== id) kinds[date] = kind;
  }
  const week: Partial<Record<number, DayKind>> = {};
  for (const [day, kind] of Object.entries(state.week)) {
    const weekday = Number(day);
    if (kind && kind !== id) week[weekday] = kind;
  }
  const next: DayTypeState = { ...state, custom, kinds, week };
  if (hiddenBuiltins.length > 0) next.hiddenBuiltins = hiddenBuiltins;
  else delete next.hiddenBuiltins;
  return next;
}

/** Backward-compatible alias for `withRemovedDayKind`. */
export const withRemovedCustomDayKind = withRemovedDayKind;

/** Restores a previously hidden built-in day category (`work` or `rest`). */
export function withRestoredBuiltinDayKind(state: DayTypeState, id: BuiltinDayKind): DayTypeState {
  const prevHidden = state.hiddenBuiltins ?? [];
  if (!prevHidden.includes(id)) return state;
  const nextHidden = prevHidden.filter((item) => item !== id);
  const next: DayTypeState = { ...state };
  if (nextHidden.length > 0) next.hiddenBuiltins = nextHidden;
  else delete next.hiddenBuiltins;
  return next;
}

/** How many days back a set date is kept; future dates are always kept. */
export const KEEP_PAST_DAYS = 365;

/**
 * The set dates after setting `isoDate` to `kind` (null: back to the usual week). A date set to what its weekday
 * already is is not stored, so changing the usual week later moves it too. Dates more than `KEEP_PAST_DAYS` before
 * `todayIso` are dropped (and never stored only to disappear on a later edit).
 */
export function withDayKind(
  kinds: Readonly<Record<string, DayKind>>,
  isoDate: string,
  kind: DayKind | null,
  week: WeekPattern | undefined,
  todayIso: string,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): Record<string, DayKind> {
  const oldest = shiftDate(todayIso, -KEEP_PAST_DAYS);
  const next: Record<string, DayKind> = {};
  for (const [date, value] of Object.entries(kinds)) if (date !== isoDate && date >= oldest) next[date] = value;
  if (isoDate >= oldest && kind && kind !== weekdayKind(isoWeekday(isoDate), week, custom, hiddenBuiltins)) next[isoDate] = kind;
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
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): { week: Partial<Record<number, DayKind>>; kinds: Record<string, DayKind> } {
  const nextWeek: Partial<Record<number, DayKind>> = { ...week };
  const defaultKind = defaultKindForWeekday(weekday, custom, hiddenBuiltins);
  if (kind === defaultKind) delete nextWeek[weekday];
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

/** Extracts deduplicated non-empty day kind ids from a single or multi-select `HabitDays` value (empty = every day). */
export function habitDaysList(days: HabitDays): DayKind[] {
  if (!days) return [];
  if (typeof days === 'string') {
    const trimmed = days.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(days)) return [];
  const out: DayKind[] = [];
  for (const item of days) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Normalizes a single or multi-select `HabitDays` value:
 * - empty (or all active day kinds when 2+ exist) → `undefined` (모든 날)
 * - single day kind → bare string (backward-compatible with older builds)
 * - multiple day kinds → deduplicated `DayKind[]`
 */
export function normalizeHabitDays(days: unknown, activeIds?: readonly DayKind[]): HabitDays {
  const rawList = typeof days === 'string'
    ? habitDaysList(days)
    : Array.isArray(days)
      ? habitDaysList(days as readonly DayKind[])
      : [];
  const list = activeIds ? rawList.filter((id) => activeIds.includes(id)) : rawList;
  if (list.length === 0) return undefined;
  if (activeIds && activeIds.length >= 2 && activeIds.every((id) => list.includes(id))) return undefined;
  return list.length === 1 ? list[0] : list;
}

/** Toggles one day kind inside a habit's multi-select `HabitDays` set. */
export function toggleHabitDay(current: HabitDays, kind: DayKind, activeIds?: readonly DayKind[]): HabitDays {
  const list = habitDaysList(current);
  const next = list.includes(kind) ? list.filter((item) => item !== kind) : [...list, kind];
  return normalizeHabitDays(next, activeIds);
}

/** Removes a deleted day kind from a habit's `HabitDays`, preserving any other selected kinds. */
export function withoutHabitDay(days: HabitDays, removedId: string): HabitDays {
  const list = habitDaysList(days);
  if (!list.includes(removedId)) return days;
  const next = list.filter((item) => item !== removedId);
  return next.length === 0 ? undefined : next.length === 1 ? next[0] : next;
}

/** Human-readable label for a habit's day kind(s), e.g. '출근하는 날' or '짱 · 주간'. */
export function habitDaysLabel(
  days: HabitDays,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): string {
  const list = habitDaysList(days);
  if (list.length === 0) return '모든 날';
  if (list.length === 1) return dayKindLabel(list[0], custom, hiddenBuiltins);
  return list.map((id) => dayKindShortLabel(id, custom, hiddenBuiltins)).join(' · ');
}

/** Compact short label for a habit's day kind(s) (empty string when everyday). */
export function habitDaysShortLabel(
  days: HabitDays,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): string {
  const list = habitDaysList(days);
  if (list.length === 0) return '';
  return list.map((id) => dayKindShortLabel(id, custom, hiddenBuiltins)).join(' · ');
}

/** Representative icon for a habit's day kind(s). */
export function habitDaysIcon(
  days: HabitDays,
  custom?: readonly CustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): DayKindIcon {
  const list = habitDaysList(days);
  if (list.length === 1) return dayKindIcon(list[0], custom, hiddenBuiltins);
  return list.length === 0 ? 'calendar' : 'tag';
}

/**
 * Merges a persisted `DayTypeState` read from disk with any early writes that happened before initial hydration
 * finished (e.g. `recordAutoFreezes` on cold start), so persisted custom day categories, hidden built-ins, date
 * overrides, and weekly patterns are never overwritten by an empty pre-hydration state.
 */
export function mergeDayTypeStates(stored: DayTypeState, current: DayTypeState): DayTypeState {
  const customById = new Map<string, CustomDayKind>();
  for (const item of stored.custom) customById.set(item.id, item);
  for (const item of current.custom) customById.set(item.id, item);
  const hiddenSet = new Set<BuiltinDayKind>([...(stored.hiddenBuiltins ?? []), ...(current.hiddenBuiltins ?? [])]);
  const hiddenBuiltins = [...hiddenSet];
  const custom = withFreeLabels([...customById.values()], hiddenBuiltins);

  const kinds: Record<string, DayKind> = { ...stored.kinds, ...current.kinds };
  const week: Partial<Record<number, DayKind>> = { ...stored.week, ...current.week };
  const auto = [...new Set([...stored.auto, ...current.auto])];

  return {
    kinds,
    auto,
    week,
    custom,
    ...(hiddenBuiltins.length > 0 ? { hiddenBuiltins } : {}),
  };
}

/**
 * Whether a habit scheduled for `days` applies to `kind`.
 * When `activeIds` is provided and none of the habit's assigned `days` exist in `activeIds` (e.g. a custom day
 * category hasn't finished syncing to this device yet), falls back to `true` so habits never vanish from Today/Habits.
 */
export function habitApplies(days: HabitDays, kind: DayKind, activeIds?: readonly DayKind[]): boolean {
  const list = habitDaysList(days);
  if (list.length === 0 || !kind) return true;
  if (list.includes(kind)) return true;
  if (activeIds && activeIds.length > 0 && !list.some((id) => activeIds.includes(id))) {
    return true;
  }
  return false;
}

/** Which days a habit had before a change: in force on every date before `until` (and after the entry before it). */
export interface PastSchedule { until: string; days?: HabitDays; weekdays?: HabitWeekdays }

/** Reads stored earlier schedules, oldest first. Damaged entries are dropped. */
export function parsePastSchedules(value: unknown): PastSchedule[] {
  if (!Array.isArray(value)) return [];
  const list: PastSchedule[] = [];
  for (const item of value as (Partial<Record<keyof PastSchedule, unknown>> | null)[]) {
    if (!item || typeof item.until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.until)) continue;
    const days = normalizeHabitDays(item.days), weekdays = normalizeWeekdays(item.weekdays);
    list.push({ until: item.until, ...(days ? { days } : {}), ...(weekdays ? { weekdays } : {}) });
  }
  return list.sort((a, b) => a.until.localeCompare(b.until));
}

/**
 * The earlier schedules to keep once a habit's days change from `before` to `after` on `todayIso`, so the change counts
 * from today and the days it sat out stay excused. Changing it again the same day keeps what was in force that morning,
 * and setting it back leaves no trace. Undefined when there is nothing to keep.
 */
export function pastSchedulesAfter(
  stored: unknown, before: Omit<PastSchedule, 'until'>, after: Omit<PastSchedule, 'until'>, todayIso: string,
): PastSchedule[] | undefined {
  const same = (a: Omit<PastSchedule, 'until'>, b: Omit<PastSchedule, 'until'>) =>
    [...habitDaysList(a.days)].sort().join() === [...habitDaysList(b.days)].sort().join()
    && String(normalizeWeekdays(a.weekdays)) === String(normalizeWeekdays(b.weekdays));
  const oldest = shiftDate(todayIso, -KEEP_PAST_DAYS);
  const list = parsePastSchedules(stored).filter((entry) => entry.until > oldest);
  if (!same(before, after) && !list.some((entry) => entry.until >= todayIso)) {
    list.push(...parsePastSchedules([{ until: todayIso, ...before }]));
  }
  if (list.length && same(list[list.length - 1], after)) list.pop();
  return list.length ? list : undefined;
}

export interface FreezeHabit {
  id: string; cadence: 'daily' | 'weekly'; start_date: string; days: HabitDays; weekdays?: HabitWeekdays; pastSchedules?: unknown;
}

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
 * A new schedule counts from the day it was set: a day the habit sat out under the schedule of that time stays excused.
 * `logged(habitId, date)` is the status already recorded, if any; `auto` holds the marks this made before.
 */
export function freezePlan(
  habits: readonly FreezeHabit[], dates: readonly string[], kindOf: (date: string) => DayKind,
  logged: (habitId: string, date: string) => string | undefined, auto: ReadonlySet<string>,
  activeIds?: readonly DayKind[],
): { freeze: { habitId: string; date: string }[]; release: { habitId: string; date: string }[] } {
  const freeze: { habitId: string; date: string }[] = [];
  const release: { habitId: string; date: string }[] = [];
  for (const habit of habits) {
    if (habit.cadence !== 'daily') continue;
    const past = parsePastSchedules(habit.pastSchedules);
    for (const date of dates) {
      if (habit.start_date > date) continue;
      const status = logged(habit.id, date);
      const key = autoKey(habit.id, date);
      const kind = kindOf(date);
      const sitsOut = (schedule: Omit<PastSchedule, 'until'>) =>
        !habitApplies(schedule.days, kind, activeIds) || !onWeekday(schedule.weekdays, date);
      const then = past.find((entry) => date < entry.until);
      if (sitsOut(habit) || (then && sitsOut(then))) {
        // A mark already made is not made twice: it may still be on its way, or the owner took it off by hand.
        if (status === undefined && !auto.has(key)) freeze.push({ habitId: habit.id, date });
      } else if (status === 'frozen' && auto.has(key)) {
        // The day types it had then are gone (merged or deleted), so nobody can tell any more: the mark stays.
        const known = habitDaysList(then?.days);
        if (known.length && activeIds && !known.some((id) => activeIds.includes(id))) continue;
        release.push({ habitId: habit.id, date });
      }
    }
  }
  return { freeze, release };
}

export const autoKey = (habitId: string, date: string) => habitId + '|' + date;
