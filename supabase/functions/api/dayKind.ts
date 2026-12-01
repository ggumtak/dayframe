// The kinds of day a habit belongs to. Shared with the mobile app (features/dayType), which stores these fields
// in the account record "dayframe-habit-meta-v1" and the days themselves in "dayframe-day-type-v1".

/** A 주간 근무 day, a 24시간 근무 day, or a day off. Routines differ between the three. */
export type DayKind = 'work' | 'duty' | 'rest';
export const DAY_KINDS: readonly DayKind[] = ['work', 'duty', 'rest'];
export const DAY_KIND_LABEL: Record<DayKind, string> = { work: '주간 근무', duty: '24시간 근무', rest: '쉬는 날' };

/**
 * What a habit stores about the days it belongs to. `kinds` is the exact set. `days` is what versions from before
 * 24시간 근무 read ("work" meant any day at work), kept as the nearest answer so they still show a sensible list.
 * Neither present means every day.
 */
export interface HabitDayFields { days?: 'work' | 'rest'; kinds?: readonly DayKind[] }

const isDayKind = (value: unknown): value is DayKind => value === 'work' || value === 'duty' || value === 'rest';

/** The kinds of day a habit belongs to, or undefined for every day. */
export function habitKinds(fields: HabitDayFields | undefined): DayKind[] | undefined {
  const stored = Array.isArray(fields?.kinds) ? DAY_KINDS.filter((kind) => fields.kinds!.includes(kind)) : [];
  if (stored.length) return stored.length === DAY_KINDS.length ? undefined : stored;
  if (fields?.days === 'work') return ['work', 'duty'];
  if (fields?.days === 'rest') return ['rest'];
  return undefined;
}

/** The fields to store for a set of kinds; undefined values take a field away. */
export function dayFields(kinds: readonly unknown[] | undefined): { days: 'work' | 'rest' | undefined; kinds: DayKind[] | undefined } {
  const set = DAY_KINDS.filter((kind) => kinds?.some((given) => given === kind && isDayKind(given)));
  if (!set.length || set.length === DAY_KINDS.length) return { days: undefined, kinds: undefined };
  const rest = set.includes('rest');
  if (!rest && set.length === 2) return { days: 'work', kinds: undefined };
  if (rest && set.length === 1) return { days: 'rest', kinds: undefined };
  return { days: rest ? undefined : 'work', kinds: set };
}

/** "주간 근무 · 쉬는 날", or "매일" for a habit of every day. */
export function habitDaysLabel(fields: HabitDayFields | undefined): string {
  const kinds = habitKinds(fields);
  if (!kinds) return '매일';
  return kinds.length === 2 && !kinds.includes('rest') ? '출근하는 날' : kinds.map((kind) => DAY_KIND_LABEL[kind]).join(' · ');
}

const previousDay = (isoDate: string): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
};

/**
 * What a day is until the owner says otherwise: the day after a 24시간 근무 is a day off, and otherwise Monday to
 * Friday are 주간 근무 days.
 */
export function defaultDayKind(isoDate: string, chosen: Readonly<Record<string, DayKind | undefined>> = {}): DayKind {
  if (chosen[previousDay(isoDate)] === 'duty') return 'rest';
  const [year, month, day] = isoDate.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 || weekday === 6 ? 'rest' : 'work';
}

export function dayKindOn(isoDate: string, chosen: Readonly<Record<string, DayKind | undefined>>): DayKind {
  const kind = chosen[isoDate];
  return isDayKind(kind) ? kind : defaultDayKind(isoDate, chosen);
}

/** The kind the chip on 오늘 moves to when tapped: 주간 근무, 24시간 근무, 쉬는 날, and round again. */
export const nextDayKind = (kind: DayKind): DayKind => DAY_KINDS[(DAY_KINDS.indexOf(kind) + 1) % DAY_KINDS.length];

export function habitApplies(fields: HabitDayFields | undefined, kind: DayKind): boolean {
  return habitKinds(fields)?.includes(kind) ?? true;
}
