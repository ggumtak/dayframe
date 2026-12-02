import { logicalToday, deviceTimeZone } from '@/lib/dates';
import { createLocalStore } from '@/lib/localStore';

import { type DayKind, dayKindOn, isDayKind, parseWeek, type WeekPattern, withDayKind } from './model';

export interface DayTypeState {
  /** The days the owner set by hand, by ISO date (past, today or ahead). Other days follow `week`. */
  kinds: Record<string, DayKind>;
  /** Frozen habit logs written for days a habit sits out ("habitId|date"), so only those are ever taken back. */
  auto: string[];
  /** The owner's usual week (ISO weekday → kind); weekdays left out are 월–금 출근, 토·일 쉬는 날. */
  week: Partial<Record<number, DayKind>>;
}

const KEEP = 60;

export const dayTypes = createLocalStore<DayTypeState>({
  key: 'dayframe-day-type-v1', initial: { kinds: {}, auto: [], week: {} }, accountScoped: true,
  // Older builds stored only `kinds` and `auto`; a build that does not know `week` keeps reading those two.
  parse: raw => {
    const value = JSON.parse(raw) as Partial<DayTypeState> | null;
    const kinds: Record<string, DayKind> = {};
    for (const [date, kind] of Object.entries(value?.kinds ?? {})) if (isDayKind(kind)) kinds[date] = kind;
    return {
      kinds,
      auto: Array.isArray(value?.auto) ? value.auto.filter((key): key is string => typeof key === 'string') : [],
      week: parseWeek(value?.week),
    };
  },
});

/** Only recent days matter; older entries are dropped as new ones are written. */
const recent = <T extends string>(keys: T[], dateOf: (key: T) => string): T[] =>
  [...keys].sort((a, b) => dateOf(a).localeCompare(dateOf(b))).slice(-KEEP * 8);

const todayIso = () => logicalToday(deviceTimeZone()).toString();

/** Sets one date's kind (null: back to the usual week for that weekday). */
export function setDayKind(isoDate: string, kind: DayKind | null): void {
  dayTypes.set((previous) => ({ ...previous, kinds: withDayKind(previous.kinds, isoDate, kind, previous.week, todayIso()) }));
}

/** Sets the usual kind of one weekday (1 = 월 … 7 = 일). Dates set by hand keep what was set. */
export function setWeekdayKind(weekday: number, kind: DayKind): void {
  dayTypes.set((previous) => ({ ...previous, week: { ...previous.week, [weekday]: kind } }));
}

export function recordAutoFreezes(added: string[], removed: string[]): void {
  const current = new Set(dayTypes.get().auto);
  if (added.every((key) => current.has(key)) && !removed.some((key) => current.has(key))) return;
  dayTypes.set((previous) => {
    const gone = new Set(removed);
    const next = new Set([...previous.auto.filter((key) => !gone.has(key)), ...added]);
    return { ...previous, auto: recent([...next], (key) => key.slice(key.indexOf('|') + 1)) };
  });
}

/** The kind of a date by the one rule (`dayKindOn`) and the stored state. */
export const kindOfDate = (state: Pick<DayTypeState, 'kinds' | 'week'>) => (isoDate: string): DayKind =>
  dayKindOn(isoDate, state.kinds, state.week);

export const getDayKind = (isoDate: string): DayKind => kindOfDate(dayTypes.get())(isoDate);

export function useDayKind(isoDate: string): DayKind {
  const state = dayTypes.useValue();
  return dayKindOn(isoDate, state.kinds, state.week);
}

export type { WeekPattern };
