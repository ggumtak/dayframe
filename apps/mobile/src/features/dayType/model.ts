/**
 * A day the owner goes to work, or a day off. Routines differ between the two. Stored as these ids (never as a
 * boolean), so another kind (24시간 근무, PR #53) can join without changing what is already stored.
 */
export const DAY_KINDS = ['work', 'rest'] as const;
export type DayKind = typeof DAY_KINDS[number];
export const isDayKind = (value: unknown): value is DayKind => (DAY_KINDS as readonly unknown[]).includes(value);
export const DAY_KIND_LABEL: Record<DayKind, string> = { work: '출근하는 날', rest: '쉬는 날' };
/** The other kind, for a chip that flips one day. */
export const otherDayKind = (kind: DayKind): DayKind => (kind === 'work' ? 'rest' : 'work');

/** The owner's usual week: the kind of each ISO weekday (1 = 월 … 7 = 일). A weekday left out follows `defaultDayKind`. */
export type WeekPattern = Readonly<Partial<Record<number, DayKind>>>;
/** Which days a habit belongs to; absent means every day. */
export type HabitDays = DayKind | undefined;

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
export function defaultDayKind(isoDate: string): DayKind {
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
export function weekdayKind(weekday: number, week?: WeekPattern): DayKind {
  return week?.[weekday] ?? (weekday >= 6 ? 'rest' : 'work');
}

/**
 * What `isoDate` (a logical day, the day-start hour already applied) is: what the owner set for that date, else their
 * usual week, else Monday to Friday at work. The one rule every surface uses (habits, alerts, routines, widget, 할 일).
 */
export function dayKindOn(isoDate: string, chosen: Readonly<Record<string, DayKind | undefined>>, week?: WeekPattern): DayKind {
  return chosen[isoDate] ?? weekdayKind(isoWeekday(isoDate), week);
}

/** Reads a stored week, keeping only weekdays 1–7 with a known kind. */
export function parseWeek(value: unknown): Partial<Record<number, DayKind>> {
  const week: Partial<Record<number, DayKind>> = {};
  if (!value || typeof value !== 'object') return week;
  for (const [day, kind] of Object.entries(value)) {
    const weekday = Number(day);
    if (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 && isDayKind(kind)) week[weekday] = kind;
  }
  return week;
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
  const builtInDefault: DayKind = weekday >= 6 ? 'rest' : 'work';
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
 * Days a daily habit sits out (a work-day habit on a day off, and the other way round, or a weekday it is not set
 * for) are marked frozen, so its streak carries over them instead of breaking: a streak counts its scheduled days. Returns the marks to add for `dates`, and the marks made
 * earlier to take back because the day turned out to be one the habit belongs to after all.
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
